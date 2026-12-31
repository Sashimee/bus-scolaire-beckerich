/**
 * Le plafond de publication (429) vu de chaque éditeur (#131) : dire combien attendre,
 * garder la saisie, et laisser republier sans recharger.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { Edition } from './Edition'
import { FournisseurTraduction } from '../i18n'
import { FournisseurRechargement, useRechargement } from '../rechargement-contexte'
import { FournisseurUrgences } from '../urgences-contexte'
import { arrets } from '../lib/donnees'
import fr from '../i18n/fr.json'

vi.mock('../config', async (original) => ({
  ...(await original<typeof import('../config')>()),
  URL_API: 'https://api.test',
}))

const clics = vi.hoisted(() => ({
  marqueurs: [] as (() => void)[],
  carte: undefined as undefined | ((e: { latlng: { lat: number; lng: number } }) => void),
}))

// jsdom ne dessine pas la carte : seuls ses clics importent ici.
vi.mock('leaflet', () => {
  const couche = () => {
    const c = {
      addTo: () => c,
      bindTooltip: () => c,
      on: (_: string, geste: () => void) => {
        clics.marqueurs.push(geste)
        return c
      },
    }
    return c
  }
  return {
    map: () => ({
      on: (_: string, geste: typeof clics.carte) => {
        clics.carte = geste
      },
      fitBounds: () => {},
      invalidateSize: () => {},
      remove: () => {},
    }),
    tileLayer: couche,
    circleMarker: couche,
    latLngBounds: () => ({ pad: () => ({}) }),
  }
})

Object.defineProperty(navigator, 'languages', { value: ['fr'], configurable: true })

const capacites = ['perturbations', 'horaires', 'traductions', 'credits', 'arrets']

const urgences = {
  perturbations: [
    { id: 'p1', type: 'message', gravite: 'info', du: '2027-01-11', au: '2027-01-11', message: { fr: 'Route fermée.' } },
  ],
  correctionsArrets: [{ arret: arrets[0].id, coord: [49.73, 5.88] }],
}

const corps: Record<string, unknown> = {
  '/urgences': urgences,
  '/horaires': { version: 'embarque', plan: null },
  '/credits': { credits: { developpement: [], traductions: {}, remerciements: [] } },
}

/** Le refus opposé à toute publication tant qu'il n'est pas levé. */
let refus: { statut: number; corps: Record<string, unknown> } | null

const fetchSimule = vi.fn(async (url: string, options?: RequestInit) => {
  const chemin = new URL(url).pathname
  const ecriture = (options?.method ?? 'GET') !== 'GET'
  if (ecriture && refus) {
    return { ok: false, status: refus.statut, json: async () => refus!.corps }
  }
  const succes = ecriture ? { version: 'v2', credits: (corps['/credits'] as { credits: unknown }).credits, traductions: { langues: {} } } : corps[chemin]
  return { ok: true, status: 200, json: async () => succes ?? {} }
})

const ecritures = () => fetchSimule.mock.calls.filter(([, o]) => (o?.method ?? 'GET') !== 'GET').length

const plafond = (minutes?: unknown) => ({
  statut: 429,
  corps: { erreur: 'trop-de-publications', ...(minutes === undefined ? {} : { minutes }) },
})

const attendu = fr.commune.erreur.tropDePublications.replace('{minutes}', '15')

function Temoin() {
  return <span data-testid="bloque">{String(useRechargement().bloque)}</span>
}

const attendre = () => act(async () => {})

const monter = async (onglet: string) => {
  render(
    <MemoryRouter>
      <FournisseurTraduction>
        <FournisseurRechargement>
          <FournisseurUrgences>
            <Temoin />
            <Edition />
          </FournisseurUrgences>
        </FournisseurRechargement>
      </FournisseurTraduction>
    </MemoryRouter>,
  )
  await attendre()
  await act(async () => {
    screen.getByRole('tab', { name: onglet }).click()
  })
  await attendre()
}

const panneau = () => screen.getByRole('tabpanel')

const cliquer = async (nom: string) => {
  await act(async () => {
    within(panneau()).getAllByRole('button', { name: nom })[0].click()
  })
  await attendre()
}

const alerte = () => within(panneau()).getByRole('alert').textContent

beforeEach(() => {
  sessionStorage.setItem(
    'bus-beckerich.session-compte',
    JSON.stringify({ jeton: 'j', nom: 'Agent', capacites, expire: Math.floor(Date.now() / 1000) + 3600 }),
  )
  refus = plafond(15)
  clics.marqueurs.length = 0
  clics.carte = undefined
  vi.stubGlobal('fetch', fetchSimule)
  vi.stubGlobal('confirm', () => true)
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
  fetchSimule.mockClear()
})

afterEach(() => {
  cleanup()
  sessionStorage.clear()
  localStorage.clear()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

const onglet = fr.comptes.capacite

/** Refus, puis republication réussie sur le même écran. */
const refusePuisPasse = async (publier: string, saisie: () => void) => {
  await cliquer(publier)
  expect(alerte()).toContain(attendu)
  saisie()

  refus = null
  const avant = ecritures()
  await cliquer(publier)
  expect(ecritures()).toBe(avant + 1)
  expect(within(panneau()).queryByRole('alert')).toBeNull()
}

const redigerPerturbation = async (texte: string) => {
  await cliquer(fr.onboarding.suivant)
  await cliquer(fr.onboarding.suivant)
  await cliquer(fr.onboarding.suivant)
  fireEvent.change(within(panneau()).getByRole('textbox', { name: fr.commune.message }), {
    target: { value: texte },
  })
  await cliquer(fr.onboarding.suivant)
}

describe('plafond de publication', () => {
  it('perturbations : garde le message et laisse republier', async () => {
    await monter(onglet.perturbations)
    await redigerPerturbation('Bus en panne')

    await refusePuisPasse(fr.commune.publier, () => {
      expect(panneau().textContent).toContain('Bus en panne')
      // L'identifiant du serveur n'a rien à faire à l'écran.
      expect(panneau().textContent).not.toContain('trop-de-publications')
    })
  })

  it('perturbations : le dit aussi quand c’est un retrait qui est refusé', async () => {
    await monter(onglet.perturbations)
    await cliquer(fr.commune.retirer)

    expect(alerte()).toContain(attendu)
  })

  it('perturbations : un retrait refusé pour session expirée mène à la connexion', async () => {
    refus = { statut: 401, corps: { erreur: 'session-expiree' } }
    await monter(onglet.perturbations)
    await cliquer(fr.commune.retirer)

    expect(within(panneau()).getByRole('link', { name: fr.comptes.allerConnexion })).toBeDefined()
  })

  it('horaires : garde l’heure retouchée et laisse republier', async () => {
    await monter(onglet.horaires)
    const heure = () => panneau().querySelector('input[type="time"]') as HTMLInputElement
    fireEvent.change(heure(), { target: { value: '03:33' } })

    await refusePuisPasse(fr.commune.publierPlan, () => expect(heure().value).toBe('03:33'))
  })

  it('traductions : garde le brouillon, le dit une fois, et laisse republier', async () => {
    await monter(onglet.traductions)
    fireEvent.change(within(panneau()).getByLabelText(fr.traductions.recherche), {
      target: { value: 'assistant.terminer' },
    })
    const repli = panneau().querySelector('details')!
    act(() => {
      repli.open = true
      repli.dispatchEvent(new Event('toggle'))
    })
    const champ = () => document.getElementById('assistant.terminer') as HTMLTextAreaElement
    fireEvent.change(champ(), { target: { value: 'Erledigt' } })

    await refusePuisPasse(fr.traductions.publier, () => {
      expect(champ().value).toBe('Erledigt')
      expect(panneau().textContent).not.toContain(fr.traductions.brouillonConserve)
      expect(panneau().textContent).not.toContain('trop-de-publications')
    })
  })

  it('crédits : garde la saisie et laisse republier', async () => {
    await monter(onglet.credits)
    await cliquer(fr.credits.ajouter)
    const nom = () => within(panneau()).getByRole('textbox', { name: fr.credits.nom }) as HTMLInputElement
    fireEvent.change(nom(), { target: { value: 'Nouvelle' } })

    await cliquer(fr.credits.publier)
    expect(alerte()).toContain(attendu)
    expect(nom().value).toBe('Nouvelle')

    refus = null
    const avant = ecritures()
    await cliquer(fr.credits.publier)
    expect(ecritures()).toBe(avant + 1)
    expect(within(panneau()).queryByRole('alert')).toBeNull()
  })

  const deplacerUnArret = async () => {
    await vi.waitFor(() => expect(clics.carte).toBeDefined())
    await act(async () => clics.marqueurs[0]())
    act(() => clics.carte!({ latlng: { lat: 49.74123, lng: 5.89456 } }))
  }

  it('arrêts : garde la position choisie, retient le rechargement, et laisse republier', async () => {
    await monter(onglet.arrets)
    await deplacerUnArret()

    expect(screen.getByTestId('bloque').textContent).toBe('true')
    await refusePuisPasse(fr.adminArrets.temporaire, () =>
      expect(panneau().textContent).toContain('49.74123, 5.89456'),
    )
  })

  it('arrêts : le dit aussi quand c’est un retrait qui est refusé', async () => {
    await monter(onglet.arrets)
    await cliquer(fr.admin.retirer)

    expect(alerte()).toContain(attendu)
  })

  it.each([undefined, 'bientôt', -3, null])('reste une phrase correcte avec minutes = %s', async (minutes) => {
    refus = plafond(minutes)
    await monter(onglet.arrets)
    await cliquer(fr.admin.retirer)

    expect(alerte()).toBe(fr.commune.erreur.tropDePublicationsSansDuree)
  })

  const trouverTropGros = () => {
    expect(alerte()).toContain(fr.commune.erreur.corpsTropGros)
    expect(panneau().textContent).not.toContain('corps-trop-gros')
    expect(within(panneau()).getByRole('alert').querySelector('code')).toBeNull()
  }

  describe('envoi trop volumineux (413)', () => {
    beforeEach(() => {
      refus = { statut: 413, corps: { erreur: 'corps-trop-gros' } }
    })

    it('perturbations : publication', async () => {
      await monter(onglet.perturbations)
      await redigerPerturbation('Bus en panne')
      await cliquer(fr.commune.publier)
      trouverTropGros()
    })

    it('perturbations : retrait', async () => {
      await monter(onglet.perturbations)
      await cliquer(fr.commune.retirer)
      trouverTropGros()
    })

    it('horaires', async () => {
      await monter(onglet.horaires)
      fireEvent.change(panneau().querySelector('input[type="time"]')!, { target: { value: '03:33' } })
      await cliquer(fr.commune.publierPlan)
      trouverTropGros()
    })

    it('traductions', async () => {
      await monter(onglet.traductions)
      fireEvent.change(within(panneau()).getByLabelText(fr.traductions.recherche), {
        target: { value: 'assistant.terminer' },
      })
      const repli = panneau().querySelector('details')!
      act(() => {
        repli.open = true
        repli.dispatchEvent(new Event('toggle'))
      })
      fireEvent.change(document.getElementById('assistant.terminer')!, {
        target: { value: 'Erledigt' },
      })
      await cliquer(fr.traductions.publier)
      trouverTropGros()
    })

    it('crédits', async () => {
      await monter(onglet.credits)
      await cliquer(fr.credits.ajouter)
      fireEvent.change(within(panneau()).getByRole('textbox', { name: fr.credits.nom }), {
        target: { value: 'Nouvelle' },
      })
      await cliquer(fr.credits.publier)
      trouverTropGros()
    })

    it('arrêts : publication, même sans corps lisible', async () => {
      await monter(onglet.arrets)
      await deplacerUnArret()
      refus = { statut: 413, corps: {} }
      await cliquer(fr.adminArrets.temporaire)
      trouverTropGros()
    })
  })

  it.each([
    ['charge-invalide', 400, fr.commune.erreur.inconnu],
    ['arret-invalide', 400, fr.commune.erreur.inconnu],
    ['', 500, fr.commune.erreur.inconnu],
    ['session-expiree', 401, fr.commune.erreur.sessionExpiree],
    ['capacite-refusee', 403, fr.commune.erreur.capaciteRefusee],
    ['comptes-non-configures', 503, fr.commune.erreur.nonActivee],
  ])('arrêts : le refus « %s » ne montre aucun identifiant', async (erreur, statut, phrase) => {
    await monter(onglet.arrets)
    await deplacerUnArret()
    refus = { statut, corps: { erreur } }
    await cliquer(fr.adminArrets.temporaire)

    expect(alerte()).toBe(phrase)
  })
})
