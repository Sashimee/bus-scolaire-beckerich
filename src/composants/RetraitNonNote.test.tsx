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
      if (plein && c === CLE_RETRAIT) throw new DOMException('plein', 'QuotaExceededError')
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
