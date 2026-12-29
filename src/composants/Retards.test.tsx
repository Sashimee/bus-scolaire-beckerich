import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { FournisseurTraduction } from '../i18n'
import { FournisseurFoyer } from '../etat'
import { FournisseurUrgences } from '../urgences-contexte'
import { FournisseurRechargement } from '../rechargement-contexte'
import { RetardsConsentement } from './RetardsConsentement'
import { Notifications } from './Notifications'
import { SynchroRetards } from './SynchroRetards'
import { useSignalements } from '../retards-lecture'
import fr from '../i18n/fr.json'

vi.mock('../config', async (original) => ({
  ...(await original<typeof import('../config')>()),
  URL_API: 'https://api.exemple',
  notificationsConfigurees: () => true,
}))

const plan = vi.hoisted(() => ({ sansBus: false }))

vi.mock('../lib/retards', async (original) => {
  const reel = await original<typeof import('../lib/retards')>()
  return {
    ...reel,
    busProposes: (p: Parameters<typeof reel.busProposes>[0]) =>
      plan.sansBus ? [] : reel.busProposes(p),
  }
})

const fetchSimule = vi.fn()

const ABONNEMENT = { endpoint: 'https://push.exemple/abc', toJSON: () => ({}) }

const navigateur = (abonnement: unknown) =>
  vi.stubGlobal('navigator', {
    onLine: true,
    language: 'fr',
    userAgent: 'test',
    serviceWorker: {
      ready: Promise.resolve({ pushManager: { getSubscription: async () => abonnement } }),
      getRegistration: async () => ({ pushManager: { getSubscription: async () => abonnement } }),
    },
  })

const listesEnvoyees = () =>
  fetchSimule.mock.calls
    .filter(([url]) => String(url).endsWith('/abonner'))
    .map(([, o]) => JSON.parse(o.body).bus)

beforeEach(() => {
  plan.sansBus = false
  localStorage.clear()
  fetchSimule.mockReset().mockResolvedValue({ ok: false })
  vi.stubGlobal('fetch', fetchSimule)
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

const rendre = (contenu = <RetardsConsentement abonne />) =>
  render(
    <FournisseurTraduction>
      <FournisseurRechargement>
      <FournisseurUrgences>
        <FournisseurFoyer>
          {contenu}
        </FournisseurFoyer>
      </FournisseurUrgences>
      </FournisseurRechargement>
    </FournisseurTraduction>,
  )

describe('consentement aux retards à l’écran', () => {
  it('montre ce qui part et la liste sans rien envoyer', () => {
    rendre()
    fetchSimule.mockClear()
    const interrupteur = screen.getAllByRole('checkbox')[0] as HTMLInputElement
    expect(interrupteur.checked).toBe(false)
    fireEvent.click(interrupteur)
    expect(screen.getByText(/60 jours/)).toBeTruthy()
    expect(screen.getByText(/Ce qui ne part pas/)).toBeTruthy()
    expect(screen.getAllByRole('checkbox')).toHaveLength(4)
    expect(fetchSimule).not.toHaveBeenCalled()
    expect(Object.keys(localStorage).filter((c) => c.includes('retards'))).toEqual([])
  })
})

async function envoyerLaListe() {
  rendre()
  fireEvent.click(screen.getAllByRole('checkbox')[0])
  fireEvent.click(screen.getAllByRole('checkbox')[1])
  fireEvent.click(screen.getByRole('button', { name: 'Envoyer cette liste' }))
}

describe('envoi refusé', () => {
  it('garde le panneau et la sélection, et le dit', async () => {
    navigateur(ABONNEMENT)
    fetchSimule.mockResolvedValue({ ok: false })
    await envoyerLaListe()
    await waitFor(() =>
      expect(screen.getByText(fr.retards.envoiEchec).getAttribute('role')).toBe('status'),
    )
    const bus = screen.getAllByRole('checkbox')[1] as HTMLInputElement
    expect(bus.checked).toBe(true)
    expect(screen.getByRole('button', { name: fr.retards.envoyer })).toBeTruthy()
  })

  it('sans abonnement, demande de réactiver les notifications', async () => {
    navigateur(null)
    await envoyerLaListe()
    await waitFor(() => expect(screen.getByText(fr.retards.envoiSansAbonnement)).toBeTruthy())
    expect(screen.getByRole('button', { name: fr.retards.envoyer })).toBeTruthy()
  })
})

describe('interrupteur toujours accessible', () => {
  const allume = () => {
    localStorage.setItem('bus-beckerich.retards-actif', 'true')
    navigateur(ABONNEMENT)
    fetchSimule.mockImplementation(async (url: string, o?: { body: string }) => {
      if (url.endsWith('/sante')) throw new TypeError('hors ligne')
      return { ok: true, json: async () => ({ bus: o ? JSON.parse(o.body).bus : [] }) }
    })
  }
  const interrupteur = () => screen.getByRole('checkbox') as HTMLInputElement

  it('s’éteint quand le plan publié ne nomme aucun bus', async () => {
    allume()
    plan.sansBus = true
    rendre()
    fireEvent.click(interrupteur())
    await waitFor(() => expect(listesEnvoyees()).toEqual([[]]))
  })

  it('reste rendu et s’éteint quand /sante échoue', async () => {
    allume()
    window.matchMedia = () => ({ matches: false }) as MediaQueryList
    vi.stubGlobal('PushManager', class {})
    vi.stubGlobal('Notification', { permission: 'granted' })
    rendre(<Notifications />)
    await waitFor(() => expect(fetchSimule).toHaveBeenCalled())
    await act(async () => {})
    fireEvent.click(screen.getAllByRole('checkbox')[0])
    await waitFor(() => expect(listesEnvoyees()).toEqual([[]]))
    expect(localStorage.getItem('bus-beckerich.retards-actif')).toBeNull()
  })
})

describe('retour du réseau', () => {
  const retrait = () =>
    fetchSimule.mock.calls.filter(([url]) => String(url).endsWith('/desabonner')).length

  it('retente une fois après un échec d’ouverture, puis plus', async () => {
    localStorage.setItem('bus-beckerich.retards-retrait', '["https://push.exemple/ancien"]')
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    fetchSimule.mockRejectedValue(new TypeError('hors ligne'))
    rendre(<SynchroRetards />)
    await waitFor(() => expect(retrait()).toBe(1))
    await act(async () => {})
    fetchSimule.mockResolvedValue({ ok: true })
    await act(async () => void window.dispatchEvent(new Event('online')))
    await waitFor(() => expect(retrait()).toBe(2))
    await act(async () => void window.dispatchEvent(new Event('online')))
    expect(retrait()).toBe(2)
  })
})

function Lecteur() {
  const { indisponible } = useSignalements()
  return <p>{indisponible ? 'indisponible' : 'lu'}</p>
}

describe('lecture des retards', () => {
  it('appelle GET /retards sans paramètre ni condition, et dit quand il échoue', async () => {
    fetchSimule.mockResolvedValue({ ok: false })
    render(<Lecteur />)
    await waitFor(() => expect(screen.getByText('indisponible')).toBeTruthy())
    expect(fetchSimule.mock.calls).toEqual([
      ['https://api.exemple/retards', { cache: 'no-store' }],
    ])
  })
})

describe('rotation de la clé du serveur', () => {
  it('joint la liste à la réinscription, interrupteur allumé', async () => {
    localStorage.setItem('bus-beckerich.retards-actif', 'true')
    localStorage.setItem(
      'bus-beckerich.retards-choix',
      JSON.stringify({ coches: ['bus-2'], decoches: [] }),
    )
    const toJSON = () => ({ endpoint: 'https://push.exemple/abc' })
    const ancien = {
      endpoint: 'https://push.exemple/abc',
      options: { applicationServerKey: new Uint8Array([1]).buffer },
      unsubscribe: vi.fn(),
      toJSON,
    }
    const registration = {
      pushManager: {
        getSubscription: async () => ancien,
        subscribe: async () => ({ toJSON }),
      },
    }
    vi.stubGlobal('navigator', {
      userAgent: 'test',
      language: 'fr',
      serviceWorker: { ready: Promise.resolve(registration) },
    })
    window.matchMedia = () => ({ matches: false }) as MediaQueryList
    vi.stubGlobal('PushManager', class {})
    vi.stubGlobal('Notification', { permission: 'granted' })
    fetchSimule.mockImplementation(async (url: string) => ({
      ok: true,
      json: async () => (url.endsWith('/sante') ? { clePubliqueVapid: 'AgI' } : { bus: ['bus-2'] }),
    }))
    rendre(<Notifications />)
    await waitFor(() => {
      const inscription = fetchSimule.mock.calls.find(([url]) => String(url).endsWith('/abonner'))
      expect(JSON.parse(inscription![1].body).bus).toEqual(['bus-2'])
    })
  })
})
