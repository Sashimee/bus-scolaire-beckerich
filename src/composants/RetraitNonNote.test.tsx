/**
 * La demande de suppression ne peut ni partir ni être gardée (#122) : l'écran le dit,
 * propose de réessayer, et ne le retire qu'une fois le serveur d'accord.
 */
import type { ReactElement } from 'react'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MemoryRouter } from 'react-router-dom'
import { FournisseurTraduction } from '../i18n'
import { FournisseurFoyer } from '../etat'
import { FournisseurUrgences } from '../urgences-contexte'
import { FournisseurRechargement, useRechargement } from '../rechargement-contexte'
import { Notifications } from './Notifications'
import { SynchroRetards } from './SynchroRetards'
import { BarriereErreur } from './BarriereErreur'
import { Reglages } from '../pages/Reglages'
import { FournisseurInstallation } from '../installation-contexte'
import { reessayerRetraitsNonNotes, retraitsNonNotes } from '../lib/notifications'
import { effacerPuisInsister } from '../lib/effacement'
import fr from '../i18n/fr.json'

vi.mock('../config', async (original) => ({
  ...(await original<typeof import('../config')>()),
  URL_API: 'https://api.exemple',
  notificationsConfigurees: () => true,
}))

const ENDPOINT = 'https://push.exemple/abc'
const CLE_RETRAIT = 'bus-beckerich.retards-retrait'

const memoire = new Map<string, string>()
let plein = true
let traceRefusee = false
let reseau = false

const fetchSimule = vi.fn(async (url: string, _?: RequestInit) => {
  if (String(url).endsWith('/sante')) {
    return { ok: true, json: async () => ({ clePubliqueVapid: 'AQE' }) }
  }
  if (!reseau) throw new TypeError('hors ligne')
  return { ok: true, json: async () => ({}) }
})

const suppressions = () =>
  fetchSimule.mock.calls
    .filter(([url]) => String(url).endsWith('/desabonner'))
    .map(([, o]) => JSON.parse(String(o!.body)))

let abonnement: unknown

beforeEach(() => {
  memoire.clear()
  plein = true
  traceRefusee = false
  reseau = false
  abonnement = {
    endpoint: ENDPOINT,
    options: { applicationServerKey: new Uint8Array([1, 1]).buffer },
    unsubscribe: async () => {
      abonnement = null
      return true
    },
    toJSON: () => ({}),
  }
  const pushManager = { getSubscription: async () => abonnement }
  vi.stubGlobal('localStorage', {
    getItem: (c: string) => memoire.get(c) ?? null,
    setItem: (c: string, v: string) => {
      if ((plein && c === CLE_RETRAIT) || (traceRefusee && c.endsWith('-inscrit'))) throw new DOMException('plein', 'QuotaExceededError')
      memoire.set(c, v)
    },
    removeItem: (c: string) => void memoire.delete(c),
  })
  vi.stubGlobal('navigator', {
    onLine: true,
    language: 'fr',
    languages: ['fr'],
    userAgent: 'test',
    serviceWorker: {
      ready: Promise.resolve({ pushManager }),
      getRegistration: async () => ({ pushManager }),
    },
  })
  vi.stubGlobal('PushManager', class {})
  vi.stubGlobal('Notification', { permission: 'granted' })
  vi.stubGlobal('matchMedia', () => ({
    matches: false,
    addEventListener: () => {},
    removeEventListener: () => {},
  }))
  vi.stubGlobal('fetch', fetchSimule)
  vi.spyOn(console, 'error').mockImplementation(() => {})
  fetchSimule.mockClear()
})

afterEach(async () => {
  cleanup()
  reseau = true
  await reessayerRetraitsNonNotes()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

function Temoin() {
  return <span data-testid="bloque">{String(useRechargement().bloque)}</span>
}

const avecFournisseurs = (contenu: ReactElement) => (
  <MemoryRouter>
    <FournisseurTraduction>
      <FournisseurRechargement>
        <FournisseurUrgences>
          <FournisseurFoyer>
            <Temoin />
            <SynchroRetards />
            {contenu}
          </FournisseurFoyer>
        </FournisseurUrgences>
      </FournisseurRechargement>
    </FournisseurTraduction>
  </MemoryRouter>
)

const message = () => screen.queryByText(fr.notifications.retraitNonNote)
const reessayer = () => screen.getByRole('button', { name: fr.notifications.reessayerRetrait })

async function desactiver() {
  const rendu = render(avecFournisseurs(<Notifications />))
  const bouton = await screen.findByRole('button', { name: fr.notifications.desactiver })
  await act(async () => bouton.click())
  await screen.findByRole('button', { name: fr.notifications.activer })
  return rendu
}

describe('désactiver hors ligne, sans pouvoir garder la demande', () => {
  it('le dit, et le dit encore quand l’écran est rendu à nouveau', async () => {
    const { unmount } = await desactiver()

    expect(message()).toBeTruthy()
    expect(screen.getByTestId('bloque').textContent).toBe('true')
    unmount()
    render(avecFournisseurs(<Notifications />))
    expect(message()).toBeTruthy()
  })

  it('réessaie avec le seul identifiant, et se tait une fois la suppression confirmée', async () => {
    await desactiver()

    await act(async () => fireEvent.click(reessayer()))
    expect(message()).toBeTruthy()

    reseau = true
    fetchSimule.mockClear()
    await act(async () => fireEvent.click(reessayer()))

    await waitFor(() => expect(message()).toBeNull())
    expect(suppressions()).toEqual([{ endpoint: ENDPOINT }])
    expect(screen.getByTestId('bloque').textContent).toBe('false')
  })

  it('ne dit rien quand la demande a pu être gardée', async () => {
    plein = false
    await desactiver()

    expect(message()).toBeNull()
    expect(memoire.get(CLE_RETRAIT)).toContain(ENDPOINT)
  })

  it('ne dit rien quand le serveur a confirmé, stockage plein ou non', async () => {
    reseau = true
    await desactiver()

    expect(message()).toBeNull()
  })
})

/** Une instance neuve des modules : un autre onglet, avec sa propre mémoire. */
async function onglet() {
  vi.resetModules()
  return {
    n: await import('../lib/notifications'),
    r: await import('../lib/retards-appareil'),
  }
}

const sw = () => navigator.serviceWorker.ready
const appels = (route: string) =>
  fetchSimule.mock.calls.filter(([url]) => String(url).endsWith(route))
const foyer = { enfants: [] } as unknown as Parameters<
  typeof import('../lib/retards-appareil').synchroniserRetards
>[0]

describe('une réactivation dans un autre onglet', () => {
  it.each([
    ['« Réessayer »', false],
    ['« Réessayer »', true],
    ['la synchronisation', false],
    ['la synchronisation', true],
  ])('l’emporte sur %s (trace refusée : %s)', async (chemin, refusee) => {
    const y = await onglet()
    const x = await onglet()
    const actif = abonnement
    await y.r.desactiverAbonnement(await sw())
    expect(y.n.retraitsNonNotes()).toBe(true)

    reseau = true
    traceRefusee = refusee
    const pushManager = {
      getSubscription: async () => abonnement,
      subscribe: async () => (abonnement = actif),
    }
    await x.r.inscrire(
      { pushManager } as unknown as ServiceWorkerRegistration,
      new Uint8Array(new ArrayBuffer(2)),
      'tout',
      foyer,
    )
    fetchSimule.mockClear()
    if (chemin === '« Réessayer »') await y.n.reessayerRetraitsNonNotes()
    else await y.r.synchroniserRetards(foyer, 'fr')

    expect(abonnement).toBe(actif)
    expect(suppressions()).toEqual([])
    expect(y.n.retraitsNonNotes()).toBe(false)
  })
})

describe('sans geste du parent', () => {
  it('la synchronisation rejoue la demande restée en mémoire', async () => {
    const o = await onglet()
    await o.r.desactiverAbonnement(await sw())

    reseau = true
    fetchSimule.mockClear()
    await o.r.synchroniserRetards(foyer, 'fr')

    expect(suppressions()).toEqual([{ endpoint: ENDPOINT }])
    expect(o.n.retraitsNonNotes()).toBe(false)
  })

  it('le retour du réseau la rejoue', async () => {
    await desactiver()
    reseau = true

    await act(async () => void window.dispatchEvent(new Event('online')))

    await waitFor(() => expect(message()).toBeNull())
    expect(screen.getByTestId('bloque').textContent).toBe('false')
  })

  it('le retour au premier plan la rejoue, un quart d’heure plus tard', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    await desactiver()
    reseau = true
    fetchSimule.mockClear()
    const revenir = () =>
      act(async () => void document.dispatchEvent(new Event('visibilitychange')))

    await revenir()
    expect(suppressions()).toEqual([])
    vi.setSystemTime(Date.now() + 15 * 60_000)
    await revenir()

    await waitFor(() => expect(message()).toBeNull())
    vi.useRealTimers()
  })

  it('cesse de retenir le rechargement après une heure de refus', async () => {
    const o = await onglet()
    vi.useFakeTimers()
    await o.r.desactiverAbonnement(await sw())

    await vi.advanceTimersByTimeAsync(59 * 60_000)
    expect(o.n.retraitRetientRechargement()).toBe(true)
    await vi.advanceTimersByTimeAsync(60_000)
    expect(o.n.retraitRetientRechargement()).toBe(false)
    expect(o.n.retraitsNonNotes()).toBe(true)
    vi.useRealTimers()
  })

  it('ne prend pas une trace restée sans abonnement pour une réactivation', async () => {
    const o = await onglet()
    await o.r.desactiverAbonnement(await sw())
    o.n.noterEndpointInscrit(ENDPOINT, '2026-12-31')

    reseau = true
    fetchSimule.mockClear()
    await o.n.reessayerRetraitsNonNotes()

    expect(suppressions()).toEqual([{ endpoint: ENDPOINT }])
  })
})

describe('le navigateur garde l’abonnement et la demande n’est pas rangée', () => {
  const garder = () => {
    ;(abonnement as { unsubscribe: () => Promise<boolean> }).unsubscribe = async () => false
  }

  it.each([false, true])(
    'la synchronisation ne réinscrit pas l’appareil (serveur joint : %s)',
    async (joint) => {
      garder()
      const o = await onglet()
      reseau = joint
      await o.r.desactiverAbonnement(await sw())

      reseau = true
      fetchSimule.mockClear()
      await o.r.synchroniserRetards(foyer, 'fr')

      expect(appels('/abonner')).toEqual([])
      expect(await o.r.abonnementAbsent()).toBe(true)
    },
  )

  it('l’écran ne le dit pas actif', async () => {
    garder()
    const o = await onglet()
    await o.r.desactiverAbonnement(await sw())
    const { Notifications: Ecran } = await import('./Notifications')
    const { FournisseurTraduction: Traduction } = await import('../i18n')
    const { FournisseurFoyer: Foyer } = await import('../etat')
    const { FournisseurUrgences: Urgences } = await import('../urgences-contexte')
    const { FournisseurRechargement: Rechargement } = await import('../rechargement-contexte')

    render(
      <MemoryRouter>
        <Traduction>
          <Rechargement>
            <Urgences>
              <Foyer>
                <Ecran />
              </Foyer>
            </Urgences>
          </Rechargement>
        </Traduction>
      </MemoryRouter>,
    )

    expect(await screen.findByRole('button', { name: fr.notifications.activer })).toBeTruthy()
    expect(screen.queryByRole('button', { name: fr.notifications.desactiver })).toBeNull()
  })
})

describe('pendant que la demande part', () => {
  let repondre: (() => void)[] = []
  const retenir = () => {
    repondre = []
    fetchSimule.mockImplementation(async (url: string) => {
      if (String(url).endsWith('/sante')) {
        return { ok: true, json: async () => ({ clePubliqueVapid: 'AQE' }) }
      }
      if (String(url).endsWith('/desabonner')) {
        await new Promise<void>((suite) => repondre.push(suite))
      }
      throw new TypeError('hors ligne')
    })
  }
  const origine = fetchSimule.getMockImplementation()!
  afterEach(() => {
    repondre.forEach((r) => r())
    vi.useRealTimers()
    fetchSimule.mockImplementation(origine)
  })

  it('ne dit rien avant l’échec de l’envoi, mais retient déjà le rechargement', async () => {
    retenir()
    render(avecFournisseurs(<Notifications />))
    const bouton = await screen.findByRole('button', { name: fr.notifications.desactiver })
    await act(async () => bouton.click())

    expect(message()).toBeNull()
    expect(retraitsNonNotes()).toBe(true)

    await act(async () => repondre.forEach((r) => r()))
    await waitFor(() => expect(message()).toBeTruthy())
  })

  it('le dit quand même si la requête ne répond jamais', async () => {
    retenir()
    const o = await onglet()
    vi.useFakeTimers()
    const fin = o.n.resilier(abonnement as PushSubscription)

    await vi.advanceTimersByTimeAsync(0)
    expect(o.n.retraitASignaler()).toBe(false)
    await vi.advanceTimersByTimeAsync(o.n.DELAI_RESILIATION_TOTAL_MS)
    expect(o.n.retraitASignaler()).toBe(true)

    repondre.forEach((r) => r())
    await fin
  })
})

describe('après avoir quitté les réglages', () => {
  it('le rechargement reste retenu tant que la demande n’est qu’en mémoire', async () => {
    const arbre = (reglages: boolean) =>
      avecFournisseurs(<>{reglages && <Notifications />}</>)
    const { rerender } = render(arbre(true))
    const bouton = await screen.findByRole('button', { name: fr.notifications.desactiver })
    await act(async () => bouton.click())

    rerender(arbre(false))

    expect(screen.getByTestId('bloque').textContent).toBe('true')
  })
})

describe('« Réessayer » une fois la place revenue', () => {
  it('garde d’abord la demande, même si l’envoi échoue encore', async () => {
    await desactiver()
    plein = false

    await act(async () => fireEvent.click(reessayer()))

    await waitFor(() => expect(message()).toBeNull())
    expect(memoire.get(CLE_RETRAIT)).toContain(ENDPOINT)
  })

  it('ne laisse pas l’écran dire le retrait impossible après un essai réussi', async () => {
    memoire.set(
      'bus-beckerich.retards-envoi',
      JSON.stringify({ jour: '2026-12-01', plan: 'p', bus: ['1'], endpoint: ENDPOINT }),
    )
    abonnement = null
    const o = await onglet()
    await o.r.desactiverAbonnement(await sw())
    expect(o.r.etatRetrait()).toBe('impossible')

    reseau = true
    await o.n.reessayerRetraitsNonNotes()

    expect(o.r.etatRetrait()).toBeNull()
  })
})

describe('« Tout effacer » sans pouvoir garder la demande', () => {
  it('pose la question tant que rien n’est confirmé, et s’arrête au refus', async () => {
    const demander = vi.fn().mockReturnValueOnce(true).mockReturnValueOnce(false)

    await effacerPuisInsister(demander)

    expect(demander).toHaveBeenCalledTimes(2)
    expect(retraitsNonNotes()).toBe(true)
  })

  it('cesse de demander une fois le serveur d’accord', async () => {
    const demander = vi.fn(() => {
      reseau = true
      return true
    })

    await effacerPuisInsister(demander)

    expect(demander).toHaveBeenCalledTimes(1)
    expect(retraitsNonNotes()).toBe(false)
  })

  it('ne demande rien quand la demande est gardée', async () => {
    plein = false
    const demander = vi.fn(() => true)

    await effacerPuisInsister(demander)

    expect(demander).not.toHaveBeenCalled()
  })

  it('depuis les réglages, prévient avant de quitter la page', async () => {
    const lieu = { href: '/reglages' }
    vi.stubGlobal('location', lieu)
    const confirmer = vi.fn((question: string) => question === fr.reglages.effacerConfirmation)
    vi.stubGlobal('confirm', confirmer)
    render(
      avecFournisseurs(
        <FournisseurInstallation>
          <Reglages />
        </FournisseurInstallation>,
      ),
    )

    fireEvent.click(screen.getByRole('button', { name: fr.reglages.effacer }))

    await waitFor(() => expect(lieu.href).not.toBe('/reglages'))
    expect(confirmer).toHaveBeenLastCalledWith(fr.notifications.effacementNonConfirme)
  })

  it('depuis la barrière d’erreur, prévient avant de recharger', async () => {
    const recharger = vi.fn()
    vi.stubGlobal('location', { ...window.location, reload: recharger })
    const confirmer = vi.fn(() => false)
    vi.stubGlobal('confirm', confirmer)
    const Casse = (): never => {
      throw new Error('panne')
    }
    render(
      <BarriereErreur page>
        <Casse />
      </BarriereErreur>,
    )

    fireEvent.click(screen.getByRole('button', { name: fr.panne.effacerConfirmer }))

    await waitFor(() => expect(recharger).toHaveBeenCalled())
    expect(confirmer).toHaveBeenCalledWith(fr.notifications.effacementNonConfirme)
  })
})
