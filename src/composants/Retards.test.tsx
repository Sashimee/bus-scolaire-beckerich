import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { FournisseurTraduction } from '../i18n'
import { FournisseurFoyer } from '../etat'
import { FournisseurUrgences } from '../urgences-contexte'
import { FournisseurRechargement } from '../rechargement-contexte'
import { RetardsConsentement } from './RetardsConsentement'
import { Notifications } from './Notifications'
import { useSignalements } from '../retards-lecture'

vi.mock('../config', async (original) => ({
  ...(await original<typeof import('../config')>()),
  URL_API: 'https://api.exemple',
  notificationsConfigurees: () => true,
}))

const fetchSimule = vi.fn()

beforeEach(() => {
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
