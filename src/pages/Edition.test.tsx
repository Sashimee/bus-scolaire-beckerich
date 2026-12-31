/**
 * Changer d'onglet dans `/edition` ne doit plus jeter une saisie (#120).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { Edition } from './Edition'
import { FournisseurTraduction } from '../i18n'
import { FournisseurRechargement, useRechargement } from '../rechargement-contexte'
import { FournisseurUrgences } from '../urgences-contexte'
import fr from '../i18n/fr.json'

vi.mock('../config', async (original) => ({
  ...(await original<typeof import('../config')>()),
  URL_API: 'https://api.test',
}))

Object.defineProperty(navigator, 'languages', { value: ['fr'], configurable: true })

const capacites = ['perturbations', 'horaires', 'traductions', 'credits', 'arrets']

const corps: Record<string, unknown> = {
  '/horaires': { version: 'embarque', plan: null },
  '/credits': { credits: { developpement: [], traductions: {}, remerciements: [] } },
  '/edition/journal': { entrees: [] },
  '/edition/retards': { retards: [] },
}

const fetchSimule = vi.fn(async (url: string) => ({
  ok: true,
  status: 200,
  json: async () => corps[new URL(url, 'https://api.test').pathname] ?? {},
}))

const lectures = (chemin: string) =>
  fetchSimule.mock.calls.filter(([url]) => String(url).endsWith(chemin)).length

function Temoin() {
  return <span data-testid="bloque">{String(useRechargement().bloque)}</span>
}

const attendre = () => act(async () => {})

const monter = async () => {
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
}

const ouvrir = async (nom: string) => {
  await act(async () => {
    screen.getByRole('tab', { name: nom }).click()
  })
}

const panneau = () => screen.getByRole('tabpanel')

beforeEach(() => {
  sessionStorage.setItem(
    'bus-beckerich.session-compte',
    JSON.stringify({ jeton: 'j', nom: 'Agent', capacites, expire: Math.floor(Date.now() / 1000) + 3600 }),
  )
  vi.stubGlobal('fetch', fetchSimule)
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
  // La carte des arrêts charge Leaflet, que jsdom ne sait pas dessiner.
  vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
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

describe('onglets de l’édition', () => {
  it('garde une heure retouchée, et la version lue, quand on revient à l’onglet', async () => {
    await monter()
    await ouvrir(onglet.horaires)
    const heure = () => panneau().querySelector('input[type="time"]') as HTMLInputElement
    fireEvent.change(heure(), { target: { value: '03:33' } })

    await ouvrir(fr.commune.journal)
    expect(screen.getByTestId('bloque').textContent).toBe('true')
    await ouvrir(onglet.horaires)

    expect(heure().value).toBe('03:33')
    // Une relecture changerait la version de base sous la saisie, et le serveur ne
    // verrait plus qu'elle a été faite sur des horaires dépassés.
    expect(lectures('/horaires')).toBe(1)
  })

  it('garde un message de perturbation commencé', async () => {
    await monter()
    const ligne = () => within(panneau()).getByRole('combobox', { name: fr.commune.ligne }) as HTMLSelectElement
    await act(async () => {
      within(panneau()).getByRole('button', { name: fr.onboarding.suivant }).click()
    })
    const choisie = ligne().options[1].value
    fireEvent.change(ligne(), { target: { value: choisie } })

    await ouvrir(fr.commune.journal)
    await ouvrir(onglet.perturbations)

    expect(ligne().value).toBe(choisie)
  })

  it('ne donne jamais le même identifiant à deux champs des panneaux gardés', async () => {
    await monter()
    await act(async () => {
      within(panneau()).getByRole('button', { name: fr.onboarding.suivant }).click()
    })
    for (const nom of [onglet.horaires, onglet.traductions, onglet.credits, onglet.arrets]) {
      await ouvrir(nom)
    }

    const ids = [...document.querySelectorAll('[id]')].map((e) => e.id)
    expect(ids.filter((id, i) => ids.indexOf(id) !== i)).toEqual([])
  })

  it('relit un onglet de consultation à chaque retour', async () => {
    await monter()
    await ouvrir(fr.commune.journal)
    await ouvrir(onglet.horaires)
    await ouvrir(fr.commune.journal)

    expect(lectures('/edition/journal')).toBe(2)
  })

  // La publication des crédits écrase sans contrôle de version : une liste intacte
  // gardée en mémoire effacerait, à la publication suivante, ce qu'un autre a publié.
  it('relit les crédits au retour tant que rien n’y a été saisi, et garde la saisie sinon', async () => {
    await monter()
    await ouvrir(onglet.credits)
    await ouvrir(fr.commune.journal)
    await ouvrir(onglet.credits)
    expect(lectures('/credits')).toBe(2)

    await act(async () => {
      within(panneau()).getAllByRole('button', { name: fr.credits.ajouter })[0].click()
    })
    await ouvrir(fr.commune.journal)
    await ouvrir(onglet.credits)

    expect(lectures('/credits')).toBe(2)
    expect(within(panneau()).getByRole('textbox', { name: fr.credits.nom })).toBeDefined()
  })
})
