import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { CLE_PREFERENCE } from './notifications'
import { toutEffacer } from './stockage'

const memoire = new Map<string, string>()
const fetchSimule = vi.fn()
const desabonnement = vi.fn()

function navigateurAvecAbonnement(abonnement: unknown) {
  vi.stubGlobal('navigator', {
    serviceWorker: {
      getRegistration: async () => ({ pushManager: { getSubscription: async () => abonnement } }),
    },
  })
}

beforeEach(() => {
  memoire.clear()
  memoire.set(CLE_PREFERENCE, 'tout')
  memoire.set('bus-beckerich.foyer', '{}')
  vi.stubGlobal('localStorage', {
    getItem: (c: string) => memoire.get(c) ?? null,
    setItem: (c: string, v: string) => void memoire.set(c, v),
    removeItem: (c: string) => void memoire.delete(c),
  })
  fetchSimule.mockReset().mockResolvedValue({ ok: true })
  desabonnement.mockReset().mockResolvedValue(true)
  vi.stubGlobal('fetch', fetchSimule)
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('toutEffacer et les notifications', () => {
  it('efface la préférence de notifications', async () => {
    navigateurAvecAbonnement(null)
    await toutEffacer()
    expect(memoire.has(CLE_PREFERENCE)).toBe(false)
    expect(memoire.has('bus-beckerich.foyer')).toBe(false)
  })

  it("appelle /desabonner avec le endpoint puis résilie l'abonnement du navigateur", async () => {
    navigateurAvecAbonnement({ endpoint: 'https://push.exemple/abc', unsubscribe: desabonnement })
    await toutEffacer()
    expect(fetchSimule).toHaveBeenCalledTimes(1)
    const [url, options] = fetchSimule.mock.calls[0]
    expect(String(url)).toMatch(/\/desabonner$/)
    expect(options.method).toBe('POST')
    expect(JSON.parse(options.body)).toEqual({ endpoint: 'https://push.exemple/abc' })
    expect(desabonnement).toHaveBeenCalledTimes(1)
  })

  it("n'appelle rien sans abonnement", async () => {
    navigateurAvecAbonnement(null)
    await toutEffacer()
    expect(fetchSimule).not.toHaveBeenCalled()
  })

  it("n'appelle rien sans service worker", async () => {
    vi.stubGlobal('navigator', {})
    await toutEffacer()
    expect(fetchSimule).not.toHaveBeenCalled()
  })

  it("efface les données locales et résilie côté navigateur même si le réseau échoue", async () => {
    const erreur = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    fetchSimule.mockRejectedValue(new TypeError('réseau coupé'))
    navigateurAvecAbonnement({ endpoint: 'https://push.exemple/abc', unsubscribe: desabonnement })
    await expect(toutEffacer()).resolves.toBeUndefined()
    expect(memoire.has(CLE_PREFERENCE)).toBe(false)
    expect(desabonnement).toHaveBeenCalledTimes(1)
    expect(erreur).toHaveBeenCalled()
  })
})
