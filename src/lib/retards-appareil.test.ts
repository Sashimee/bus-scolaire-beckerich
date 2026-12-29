import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  CACHE_SW,
  CLE_RETARDS_ACTIF,
  CLE_RETARDS_CHOIX,
  CLE_RETARDS_ENVOI,
  CLE_RETARDS_RETRAIT,
  busPourAbonnement,
  consentir,
  eteindreRetards,
  noterEnvoiAccepte,
  retardsActifs,
  signalerRetard,
  synchroniserRetards,
} from './retards-appareil'
import { toutEffacer } from './stockage'
import { arret } from './donnees'
import { enfantVierge } from './stockage'
import { foyerDepuisUrl, lienPartage } from './partage'
import { CLES_STOCKAGE } from './fixtures-etat/reglages'
import type { Foyer } from './types'

vi.mock('../config', async (original) => ({
  ...(await original<typeof import('../config')>()),
  URL_API: 'https://api.exemple',
}))

const foyer: Foyer = {
  adresse: { libelle: 'Huttange', localite: 'Huttange', coord: arret('huttange').coord },
  enfants: [enfantVierge('e', 'Prénom', 'c3')],
}
const vacances = new Date('2026-12-29T10:00:00')
const rentree = new Date('2027-01-04T07:00:00')

const memoire = new Map<string, string>()
const fetchSimule = vi.fn()
const desabonnement = vi.fn()
const cacheSupprime = vi.fn()
const cachePose = vi.fn()

/** Le serveur retient ce qu'on lui envoie, sauf consigne contraire du test. */
const reponse = (corps: unknown, status = 200) => ({
  ok: status < 300,
  status,
  json: async () => corps,
})
const serveurDocile = async (url: string, options: { body: string }) =>
  url.endsWith('/abonner')
    ? reponse({ ok: true, bus: JSON.parse(options.body).bus })
    : reponse({ ok: true })
const envois = () =>
  fetchSimule.mock.calls.map(([url, o]) => ({
    chemin: String(url).replace('https://api.exemple', ''),
    corps: JSON.parse(o.body),
  }))

beforeEach(() => {
  memoire.clear()
  vi.stubGlobal('localStorage', {
    getItem: (c: string) => memoire.get(c) ?? null,
    setItem: (c: string, v: string) => void memoire.set(c, v),
    removeItem: (c: string) => void memoire.delete(c),
  })
  const abonnement = {
    endpoint: 'https://push.exemple/abc',
    unsubscribe: desabonnement,
    toJSON: () => ({ endpoint: 'https://push.exemple/abc', keys: { p256dh: 'p', auth: 'a' } }),
  }
  vi.stubGlobal('navigator', {
    onLine: true,
    serviceWorker: {
      getRegistration: async () => ({ pushManager: { getSubscription: async () => abonnement } }),
    },
  })
  vi.stubGlobal('caches', { open: async () => ({ put: cachePose }), delete: cacheSupprime })
  fetchSimule.mockReset().mockImplementation(serveurDocile)
  desabonnement.mockReset().mockResolvedValue(true)
  cacheSupprime.mockReset()
  cachePose.mockReset()
  vi.stubGlobal('fetch', fetchSimule)
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

const consenti = () => consentir(['bus-1', 'bus-2'], { coches: [], decoches: [] }, 'de', rentree)
const horsLigne = () => fetchSimule.mockRejectedValue(new TypeError('réseau coupé'))

describe('consentement', () => {
  it('n’envoie rien depuis un état ancien, sans les clés des retards', async () => {
    for (const { cle, stockage, formes } of CLES_STOCKAGE) {
      if (stockage === 'local' && !cle.includes('retards')) memoire.set(cle, formes[0].brut)
    }
    await synchroniserRetards(foyer, 'fr', rentree)
    expect(await signalerRetard('aller-1-matin', 10)).toBe('echec')
    expect(busPourAbonnement(foyer, rentree)).toBeUndefined()
    expect(fetchSimule).not.toHaveBeenCalled()
    expect(cachePose).not.toHaveBeenCalled()
  })

  it('n’envoie que la liste, avec l’abonnement, et n’allume qu’une fois acceptée', async () => {
    expect(await consenti()).toBe('envoye')
    expect(envois()).toEqual([
      {
        chemin: '/abonner',
        corps: {
          endpoint: 'https://push.exemple/abc',
          keys: { p256dh: 'p', auth: 'a' },
          preference: 'urgences-rappels',
          bus: ['bus-1', 'bus-2'],
        },
      },
    ])
    expect(retardsActifs()).toBe(true)
    expect(cachePose).toHaveBeenCalled()
    expect(CACHE_SW).toBe('bus-beckerich.sw')
  })

  it('reste éteint si la réponse ne porte pas de tableau `bus`', async () => {
    fetchSimule.mockResolvedValue(reponse({ ok: true }))
    expect(await consenti()).toBe('refuse')
    expect(retardsActifs()).toBe(false)
  })

  it('n’ajoute rien au lien de partage', async () => {
    await consenti()
    const lien = lienPartage(foyer, 'https://app.exemple/')
    expect(foyerDepuisUrl(lien.slice(lien.indexOf('#')))).not.toHaveProperty('retards')
    expect(atob(lien.split('=').pop()!.replace(/-/g, '+').replace(/_/g, '/'))).not.toMatch(/bus-\d/)
  })
})

describe('renvoi de la liste', () => {
  it('ne renvoie rien tant que rien n’a changé', async () => {
    await consenti()
    fetchSimule.mockClear()
    await synchroniserRetards(foyer, 'de', new Date('2027-01-05T07:00:00'))
    expect(fetchSimule).not.toHaveBeenCalled()
  })

  it('renvoie à la première ouverture sous un nouveau plan, sans attendre sept jours', async () => {
    await consenti()
    memoire.set(
      CLE_RETARDS_ENVOI,
      JSON.stringify({ jour: '2027-01-03', plan: '2025-09-15', bus: ['bus-1', 'bus-2'] }),
    )
    fetchSimule.mockClear()
    await synchroniserRetards(foyer, 'de', rentree)
    expect(envois().map((e) => e.corps.bus)).toEqual([['bus-1', 'bus-2']])
  })

  it('ne renvoie qu’une fois une liste que le serveur dit différente', async () => {
    await consenti()
    memoire.delete(CLE_RETARDS_ENVOI)
    fetchSimule.mockClear()
    fetchSimule.mockResolvedValue(reponse({ ok: true, bus: [] }))
    await synchroniserRetards(foyer, 'de', rentree)
    expect(fetchSimule).toHaveBeenCalledTimes(2)
  })

  it('joint la liste à une réinscription, interrupteur allumé seulement', async () => {
    expect(busPourAbonnement(foyer, rentree)).toBeUndefined()
    await consenti()
    expect(busPourAbonnement(foyer, rentree)).toEqual(['bus-1', 'bus-2'])
    memoire.set(CLE_RETARDS_CHOIX, JSON.stringify({ coches: ['bus-3'], decoches: ['bus-1'] }))
    expect(busPourAbonnement(foyer, vacances)).toEqual(['bus-2', 'bus-3'])
  })
})

describe('retrait', () => {
  it('envoie `bus: []` en éteignant, et oublie la liste', async () => {
    await consenti()
    fetchSimule.mockClear()
    expect(await eteindreRetards(rentree)).toBe(true)
    expect(envois().map((e) => e.corps.bus)).toEqual([[]])
    expect(memoire.has(CLE_RETARDS_ENVOI)).toBe(false)
    expect(memoire.has(CLE_RETARDS_ACTIF)).toBe(false)
  })

  it('reprend hors ligne un retrait à l’ouverture suivante', async () => {
    await consenti()
    horsLigne()
    expect(await eteindreRetards(rentree)).toBe(false)
    expect(retardsActifs()).toBe(false)
    fetchSimule.mockReset().mockImplementation(serveurDocile)
    await synchroniserRetards(foyer, 'de', rentree)
    expect(envois().map((e) => e.corps.bus)).toEqual([[]])
    expect(memoire.has(CLE_RETARDS_ENVOI)).toBe(false)
  })

  it('« Tout effacer » en ligne retire la liste puis supprime l’abonnement', async () => {
    await consenti()
    fetchSimule.mockClear()
    await toutEffacer()
    expect(envois().map((e) => e.chemin)).toEqual(['/abonner', '/desabonner'])
    expect(envois()[0].corps.bus).toEqual([])
    expect(desabonnement).toHaveBeenCalled()
    expect(cacheSupprime).toHaveBeenCalledWith(CACHE_SW)
    expect([...memoire.keys()]).toEqual([])
  })

  it('« Tout effacer » hors ligne laisse la seule consigne de retrait, honorée ensuite', async () => {
    await consenti()
    horsLigne()
    await toutEffacer()
    expect([...memoire.entries()]).toEqual([[CLE_RETARDS_RETRAIT, 'true']])
    expect(desabonnement).not.toHaveBeenCalled()

    fetchSimule.mockReset().mockImplementation(serveurDocile)
    await synchroniserRetards({ adresse: null, enfants: [] }, 'fr', rentree)
    expect(envois()[0].corps.bus).toEqual([])
    expect(desabonnement).toHaveBeenCalled()
    expect([...memoire.keys()]).toEqual([])
  })

  it('un envoi parti avant l’effacement ne fait pas oublier le retrait', () => {
    memoire.set(CLE_RETARDS_RETRAIT, 'true')
    noterEnvoiAccepte(['bus-1'], rentree)
    expect([...memoire.keys()]).toEqual([CLE_RETARDS_RETRAIT])
  })
})

describe('signalement', () => {
  it.each([
    [202, 'recu'],
    [429, 'trop'],
    [503, 'indisponible'],
    [400, 'echec'],
  ])('traduit la réponse %i en « %s »', async (status, issue) => {
    await consenti()
    fetchSimule.mockClear().mockResolvedValue(reponse({}, status))
    expect(await signalerRetard('aller-1-matin', 10)).toBe(issue)
    expect(envois()).toEqual([
      {
        chemin: '/retards',
        corps: { endpoint: 'https://push.exemple/abc', service: 'aller-1-matin', minutes: 10 },
      },
    ])
  })

  it('dit « hors ligne » et ne garde rien pour plus tard', async () => {
    await consenti()
    horsLigne()
    const avant = [...memoire.entries()]
    expect(await signalerRetard('aller-1-matin', 10)).toBe('hors-ligne')
    expect([...memoire.entries()]).toEqual(avant)
  })
})
