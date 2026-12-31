import type { ReactElement } from 'react'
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
import { desactiverAbonnement } from '../lib/retards-appareil'
import { isoDate } from '../lib/calendrier'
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

const avecFournisseurs = (contenu: ReactElement) => (
  <FournisseurTraduction>
    <FournisseurRechargement>
      <FournisseurUrgences>
        <FournisseurFoyer>{contenu}</FournisseurFoyer>
      </FournisseurUrgences>
    </FournisseurRechargement>
  </FournisseurTraduction>
)

const rendre = (contenu = <RetardsConsentement abonne />) => render(avecFournisseurs(contenu))

const choisirUnBus = () =>
  localStorage.setItem(
    'bus-beckerich.retards-choix',
    JSON.stringify({ coches: ['bus-2'], decoches: [] }),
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

describe('après « Désactiver les notifications »', () => {
  const desactiver = (rerender: (contenu: ReactElement) => void) => {
    localStorage.removeItem('bus-beckerich.retards-actif')
    localStorage.removeItem('bus-beckerich.retards-envoi')
    rerender(avecFournisseurs(<RetardsConsentement abonne={false} />))
  }

  async function envoyerPuisDesactiver(attendu: string) {
    const { rerender } = rendre()
    fireEvent.click(screen.getAllByRole('checkbox')[0])
    fireEvent.click(screen.getByRole('button', { name: fr.retards.envoyer }))
    await waitFor(() => expect(screen.getByRole('status').textContent).toContain(attendu))
    desactiver(rerender)
  }

  it('n’annonce plus la liste enregistrée', async () => {
    navigateur(ABONNEMENT)
    fetchSimule.mockImplementation(async (_: string, o: { body: string }) => ({
      ok: true,
      json: async () => ({ bus: JSON.parse(o.body).bus }),
    }))
    choisirUnBus()
    await envoyerPuisDesactiver(fr.retards.envoye)
    expect(screen.getByRole('status').textContent).toBe('')
  })

  it('n’annonce plus le refus', async () => {
    navigateur(ABONNEMENT)
    choisirUnBus()
    await envoyerPuisDesactiver(fr.retards.envoiEchec)
    expect(screen.queryByText(fr.retards.envoiEchec)).toBeNull()
  })

  it('garde la demande de réactiver', async () => {
    navigateur(null)
    choisirUnBus()
    await envoyerPuisDesactiver(fr.retards.envoiSansAbonnement)
    expect(screen.getByRole('status').textContent).toBe(fr.retards.envoiSansAbonnement)
  })

  it('ne renvoie pas vers un bouton absent quand un retrait attend', () => {
    navigateur(ABONNEMENT)
    localStorage.setItem(
      'bus-beckerich.retards-envoi',
      JSON.stringify({ jour: '2027-01-04', plan: 'x', bus: ['bus-1'] }),
    )
    rendre(<RetardsConsentement abonne={false} />)
    expect(screen.queryByText(fr.retards.dabord)).toBeNull()
    expect(screen.getByRole('status').textContent).toBe(fr.retards.retraitEnAttente)
  })
})

describe('retrait rejoué au retour du réseau', () => {
  it('efface le message d’attente sans recharger la page', async () => {
    navigateur(ABONNEMENT)
    localStorage.setItem('bus-beckerich.retards-actif', 'true')
    localStorage.setItem(
      'bus-beckerich.retards-envoi',
      JSON.stringify({ jour: '2027-01-04', plan: 'x', bus: ['bus-2'] }),
    )
    fetchSimule.mockRejectedValue(new TypeError('hors ligne'))
    rendre(
      <>
        <SynchroRetards />
        <RetardsConsentement abonne />
      </>,
    )

    fireEvent.click(screen.getByRole('checkbox', { name: fr.retards.interrupteur }))
    await waitFor(() => expect(screen.getByText(fr.retards.retraitEnAttente)).toBeTruthy())

    fetchSimule.mockImplementation(async (_url: string, o?: { body: string }) => ({
      ok: true,
      json: async () => ({ bus: o ? JSON.parse(o.body).bus : [] }),
    }))
    act(() => void window.dispatchEvent(new Event('online')))

    await waitFor(() => expect(screen.queryByText(fr.retards.retraitEnAttente)).toBeNull())
    expect(listesEnvoyees().at(-1)).toEqual([])
  })

  it('reste affiché quand « Désactiver les notifications » attend aussi le réseau', async () => {
    const abonnement = { ...ABONNEMENT, unsubscribe: async () => true }
    navigateur(abonnement)
    localStorage.setItem(
      'bus-beckerich.retards-envoi',
      JSON.stringify({ jour: '2027-01-04', plan: 'x', bus: ['bus-2'] }),
    )
    fetchSimule.mockRejectedValue(new TypeError('hors ligne'))
    plan.sansBus = true
    rendre(
      <>
        <SynchroRetards />
        <RetardsConsentement abonne={false} />
      </>,
    )

    const sw = await navigator.serviceWorker.ready
    await act(() => desactiverAbonnement(sw))
    expect(screen.getByRole('status').textContent).toBe(fr.retards.desabonnementEnAttente)

    navigateur(null)
    fetchSimule.mockResolvedValue({ ok: true, json: async () => ({}) })
    act(() => void window.dispatchEvent(new Event('online')))

    await waitFor(() =>
      expect(screen.queryByText(fr.retards.desabonnementEnAttente)).toBeNull(),
    )
  })

  it('ne passe pas pour réussi quand le navigateur a perdu l’abonnement', async () => {
    navigateur(null)
    localStorage.setItem('bus-beckerich.retards-actif', 'true')
    localStorage.setItem(
      'bus-beckerich.retards-envoi',
      JSON.stringify({ jour: '2027-01-04', plan: 'x', bus: ['bus-2'] }),
    )
    rendre(<RetardsConsentement abonne={false} />)

    fireEvent.click(screen.getByRole('checkbox', { name: fr.retards.interrupteur }))

    await waitFor(() =>
      expect(screen.getByRole('status').textContent).toBe(fr.retards.retraitImpossible),
    )
    expect(listesEnvoyees()).toEqual([])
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

describe('abonnement en attente de retrait', () => {
  it('n’est pas présenté comme actif', async () => {
    localStorage.setItem('bus-beckerich.retards-retrait', JSON.stringify([ABONNEMENT.endpoint]))
    navigateur({ ...ABONNEMENT, options: { applicationServerKey: new Uint8Array([2, 2]).buffer } })
    window.matchMedia = () => ({ matches: false }) as MediaQueryList
    vi.stubGlobal('PushManager', class {})
    vi.stubGlobal('Notification', { permission: 'granted' })
    fetchSimule.mockResolvedValue({ ok: true, json: async () => ({ clePubliqueVapid: 'AgI' }) })
    rendre(<Notifications />)
    await waitFor(() => expect(fetchSimule).toHaveBeenCalled())
    await act(async () => void (await new Promise((r) => setTimeout(r))))
    expect(screen.queryByText(`✓ ${fr.notifications.activees}`)).toBeNull()
    expect(screen.getByRole('button', { name: fr.notifications.activer })).toBeTruthy()
  })
})

describe('inscription que le serveur n’a pas acceptée', () => {
  const ENDPOINT = 'https://push.exemple/neuf'
  let courant: unknown
  let cleConnue = 'AgI'
  let abonner: () => Promise<unknown>

  const abonnement = (octets: number[]) => ({
    endpoint: ENDPOINT,
    options: { applicationServerKey: new Uint8Array(octets).buffer },
    toJSON: () => ({ endpoint: ENDPOINT }),
    unsubscribe: async () => {
      courant = null
      return true
    },
  })
  const refus = async () => ({ ok: false, status: 503 })
  const coupure = async () => {
    throw new TypeError('réseau coupé')
  }
  const accord = async () => ({ ok: true, json: async () => ({ ok: true }) })
  const appels = (chemin: string) =>
    fetchSimule.mock.calls.filter(([url]) => String(url).endsWith(chemin)).length

  beforeEach(() => {
    courant = null
    cleConnue = 'AgI'
    abonner = accord
    const registration = {
      pushManager: {
        getSubscription: async () => courant,
        subscribe: async () => (courant ??= abonnement([2, 2])),
      },
    }
    vi.stubGlobal('navigator', {
      onLine: true,
      language: 'fr',
      userAgent: 'test',
      serviceWorker: {
        ready: Promise.resolve(registration),
        getRegistration: async () => registration,
      },
    })
    window.matchMedia = () => ({ matches: false }) as MediaQueryList
    vi.stubGlobal('PushManager', class {})
    vi.stubGlobal('Notification', {
      permission: 'granted',
      requestPermission: async () => 'granted',
    })
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    fetchSimule.mockImplementation(async (url: string) => {
      if (url.endsWith('/sante')) {
        return { ok: true, json: async () => ({ clePubliqueVapid: cleConnue }) }
      }
      return url.endsWith('/abonner') ? abonner() : { ok: true }
    })
  })

  const ouvrir = async () => {
    cleanup()
    fetchSimule.mockClear()
    rendre(<Notifications />)
    await waitFor(() => expect(appels('/sante')).toBe(1))
    await act(async () => void (await new Promise((r) => setTimeout(r))))
  }
  const activees = () => screen.queryByText(`✓ ${fr.notifications.activees}`)
  const boutonActiver = () => screen.queryByRole('button', { name: fr.notifications.activer })

  async function activer() {
    fireEvent.click(boutonActiver()!)
    await waitFor(() => expect(appels('/abonner')).toBe(1))
    await act(async () => void (await new Promise((r) => setTimeout(r))))
  }

  it.each([
    ['refusée', refus],
    ['coupée par le réseau', coupure],
  ])('activation %s : « Activer » à la réouverture, et la ligne se retire', async (_, echec) => {
    await ouvrir()
    abonner = echec
    await activer()
    expect(appels('/desabonner')).toBe(1)
    await ouvrir()
    expect(activees()).toBeNull()
    expect(boutonActiver()).toBeTruthy()
  })

  it('rotation de clé refusée : « Activer » à la réouverture', async () => {
    courant = abonnement([1])
    abonner = refus
    await ouvrir()
    expect(appels('/abonner')).toBe(1)
    await ouvrir()
    expect(activees()).toBeNull()
    expect(boutonActiver()).toBeTruthy()
  })

  const perdu = () => screen.queryByText(fr.notifications.abonnementPerdu)
  const dejaAccepte = () =>
    localStorage.setItem('bus-beckerich.notifications-inscrit', ENDPOINT)

  it('dit qu’un abonnement accepté a disparu, puis plus rien une fois réactivé', async () => {
    dejaAccepte()
    await ouvrir()
    expect(perdu()).toBeTruthy()
    fireEvent.click(boutonActiver()!)
    await waitFor(() => expect(activees()).toBeTruthy())
    expect(perdu()).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: fr.notifications.desactiver }))
    await waitFor(() => expect(boutonActiver()).toBeTruthy())
    expect(perdu()).toBeNull()
  })

  it('ne le dit pas sans trace d’une inscription acceptée', async () => {
    await ouvrir()
    expect(boutonActiver()).toBeTruthy()
    expect(perdu()).toBeNull()
  })

  it('ne le dit pas quand l’abonnement est là', async () => {
    dejaAccepte()
    courant = abonnement([2, 2])
    await ouvrir()
    expect(activees()).toBeTruthy()
    expect(perdu()).toBeNull()
  })

  it('retards allumés, le laisse dire à leur interrupteur seul', async () => {
    dejaAccepte()
    localStorage.setItem('bus-beckerich.retards-actif', 'true')
    await ouvrir()
    expect(await screen.findByText(fr.retards.abonnementPerdu)).toBeTruthy()
    expect(perdu()).toBeNull()
  })

  it('le dit à son tour dès que l’interrupteur des retards s’éteint', async () => {
    dejaAccepte()
    localStorage.setItem('bus-beckerich.retards-actif', 'true')
    await ouvrir()
    await screen.findByText(fr.retards.abonnementPerdu)
    fireEvent.click(screen.getByRole('checkbox'))
    await waitFor(() => expect(perdu()).toBeTruthy())
    expect(screen.queryByText(fr.retards.abonnementPerdu)).toBeNull()
  })

  it('un abonnement déjà connu reste actif après un échec passager', async () => {
    await ouvrir()
    courant = abonnement([2, 2])
    abonner = refus
    await activer()
    expect(appels('/desabonner')).toBe(0)
    await ouvrir()
    expect(activees()).toBeTruthy()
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

  const revenir = () =>
    act(async () => void document.dispatchEvent(new Event('visibilitychange')))
  const apres = (minutes: number) => vi.setSystemTime(Date.now() + minutes * 60_000)

  it('retente au retour au premier plan, un quart d’heure plus tard, une seule fois', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2027-01-05T08:00:00') })
    try {
      localStorage.setItem('bus-beckerich.retards-retrait', '["https://push.exemple/ancien"]')
      vi.spyOn(console, 'error').mockImplementation(() => undefined)
      fetchSimule.mockResolvedValue({ ok: false, status: 503 })
      rendre(<SynchroRetards />)
      await waitFor(() => expect(retrait()).toBe(1))
      await act(async () => {})
      apres(14)
      await revenir()
      expect(retrait()).toBe(1)
      apres(1)
      fetchSimule.mockResolvedValue({ ok: true })
      await revenir()
      await revenir()
      await waitFor(() => expect(retrait()).toBe(2))
      await act(async () => {})
      // Rien n'a échoué : une demande notée depuis n'est pas l'affaire de ce retour.
      localStorage.setItem('bus-beckerich.retards-retrait', '["https://push.exemple/autre"]')
      apres(60)
      await revenir()
      await act(async () => {})
      expect(retrait()).toBe(2)
    } finally {
      vi.useRealTimers()
    }
  })

  it('rejoue un désabonnement resté en attente depuis l’ouverture', async () => {
    rendre(<SynchroRetards />)
    await act(async () => {})
    localStorage.setItem('bus-beckerich.retards-retrait', '["https://push.exemple/ancien"]')
    fetchSimule.mockResolvedValue({ ok: true })
    await act(async () => void window.dispatchEvent(new Event('online')))
    await waitFor(() => expect(retrait()).toBe(1))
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
      unsubscribe: vi.fn().mockResolvedValue(true),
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

describe('message de retrait selon ce qui attend', () => {
  it('dit que les notifications restent actives quand seul un ancien abonnement attend', () => {
    navigateur(ABONNEMENT)
    localStorage.setItem('bus-beckerich.retards-retrait', '["https://push.exemple/ancien"]')
    rendre(<RetardsConsentement abonne />)
    expect(screen.getByRole('status').textContent).toBe(fr.retards.ancienAbonnementEnAttente)
  })

  it('rattache la liste perdue à un abonnement précédent', () => {
    navigateur(ABONNEMENT)
    localStorage.setItem('bus-beckerich.retards-perdu', JSON.stringify(isoDate(new Date())))
    rendre(<RetardsConsentement abonne />)
    const message = screen.getByRole('status').textContent
    expect(message).toBe(fr.retards.retraitImpossible)
    expect(message).toContain('abonnement précédent')
  })
})

describe('abonnement disparu, retards allumés', () => {
  const allume = () => localStorage.setItem('bus-beckerich.retards-actif', 'true')

  it('le dit, sans rien désabonner', async () => {
    allume()
    navigateur(null)
    rendre(<RetardsConsentement abonne={false} />)
    await waitFor(() =>
      expect(screen.getByRole('status').textContent).toBe(fr.retards.abonnementPerdu),
    )
    expect(fetchSimule.mock.calls.filter(([url]) => String(url).endsWith('abonner'))).toEqual([])
    expect((screen.getByRole('checkbox') as HTMLInputElement).disabled).toBe(false)
  })

  it('ne le dit pas quand l’abonnement est là et le serveur injoignable', async () => {
    allume()
    navigateur(ABONNEMENT)
    rendre(<RetardsConsentement abonne={false} />)
    await act(async () => void (await new Promise((r) => setTimeout(r))))
    expect(screen.queryByText(fr.retards.abonnementPerdu)).toBeNull()
  })

  it('cesse de le dire une fois les notifications réactivées', async () => {
    allume()
    navigateur(null)
    const { rerender } = rendre(<RetardsConsentement abonne={false} />)
    await waitFor(() => expect(screen.getByText(fr.retards.abonnementPerdu)).toBeTruthy())
    rerender(avecFournisseurs(<RetardsConsentement abonne />))
    expect(screen.queryByText(fr.retards.abonnementPerdu)).toBeNull()
  })
})
