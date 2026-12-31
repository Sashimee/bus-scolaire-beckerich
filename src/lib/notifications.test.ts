import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { CLE_PREFERENCE, DELAI_RESILIATION_TOTAL_MS } from './notifications'
import { toutEffacer } from './stockage'
import { CLES_STOCKAGE } from './fixtures-etat/reglages'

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

  it('ne laisse aucune clé marquée comme donnée de famille', async () => {
    const familiales = CLES_STOCKAGE.filter((c) => c.famille && c.stockage === 'local')
    for (const { cle, formes } of familiales) memoire.set(cle, formes[0].brut)
    navigateurAvecAbonnement(null)
    await toutEffacer()
    expect(familiales.map((c) => c.cle).filter((cle) => memoire.has(cle))).toEqual([])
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

  describe('quand le navigateur ne répond jamais', () => {
    const jamais = () => new Promise<never>(() => undefined)

    beforeEach(() => {
      vi.useFakeTimers()
      vi.spyOn(console, 'error').mockImplementation(() => undefined)
    })
    afterEach(() => vi.useRealTimers())

    async function finitApresLeDelai() {
      let fini = false
      const promesse = toutEffacer().then(() => {
        fini = true
      })
      await vi.advanceTimersByTimeAsync(DELAI_RESILIATION_TOTAL_MS + 1)
      await promesse
      expect(fini).toBe(true)
      expect(memoire.has(CLE_PREFERENCE)).toBe(false)
    }

    it('se règle si getRegistration ne se résout pas', async () => {
      vi.stubGlobal('navigator', { serviceWorker: { getRegistration: jamais } })
      await finitApresLeDelai()
    })

    it('se règle si getSubscription ne se résout pas', async () => {
      vi.stubGlobal('navigator', {
        serviceWorker: { getRegistration: async () => ({ pushManager: { getSubscription: jamais } }) },
      })
      await finitApresLeDelai()
    })

    it('se règle si la suppression du cache ne se résout pas', async () => {
      vi.stubGlobal('navigator', {})
      vi.stubGlobal('caches', { delete: jamais })
      await finitApresLeDelai()
    })

    it('se règle si unsubscribe ne se résout pas', async () => {
      navigateurAvecAbonnement({ endpoint: 'https://push.exemple/abc', unsubscribe: jamais })
      await finitApresLeDelai()
    })
  })
})
