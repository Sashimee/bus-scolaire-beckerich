import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  CACHE_SW,
  CLE_RETARDS_ACTIF,
  CLE_RETARDS_CHOIX,
  CLE_RETARDS_ENVOI,
  CLE_RETARDS_PERDU,
  busPourAbonnement,
  consentir,
  desactiverAbonnement,
  eteindreRetards,
  etatRetrait,
  inscrire,
  retardsActifs,
  signalerRetard,
  synchroniserRetards,
} from './retards-appareil'
import { toutEffacer } from './stockage'
import { CLE_RETRAIT, resilier } from './notifications'
import { ETATS_FOYER } from './fixtures-etat/foyers'
import { FOYERS_ARRETS_RETIRES } from './fixtures-etat/arrets-retires'
import { arret } from './donnees'
import { chargerFoyer, enfantVierge } from './stockage'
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

const ANCIEN = 'https://push.exemple/abc'
const NOUVEAU = 'https://push.exemple/neuf'

/** Ce qu'un navigateur rend à une réactivation. */
const reactiver = (endpoint: string) =>
  inscrire(
    {
      pushManager: {
        getSubscription: async () => null,
        subscribe: async () => ({
          endpoint,
          unsubscribe: desabonnement,
          toJSON: () => ({ endpoint }),
        }),
      },
    } as unknown as ServiceWorkerRegistration,
    new Uint8Array([1]),
    'urgences',
    foyer,
  )

/** Ce que le navigateur détient après coup : un abonnement résilié n'y est plus. */
const navigateurAbonne = (endpoint: string | null) =>
  vi.stubGlobal('navigator', {
    onLine: true,
    serviceWorker: {
      getRegistration: async () => ({
        pushManager: {
          getSubscription: async () => endpoint && { endpoint, unsubscribe: desabonnement },
        },
      }),
    },
  })

const etatsAnciens = [
  ...ETATS_FOYER.map((e) => ({ nom: e.forme, foyer: JSON.stringify(e.stocke) })),
  ...FOYERS_ARRETS_RETIRES.map((f) => ({ nom: f.lien, foyer: JSON.stringify(f.foyer) })),
]

describe('consentement', () => {
  it.each(etatsAnciens)('n’envoie rien depuis un état ancien : $nom', async (etat) => {
    for (const { cle, stockage, formes } of CLES_STOCKAGE) {
      if (stockage === 'local' && !cle.includes('retards')) memoire.set(cle, formes[0].brut)
    }
    memoire.set('bus-beckerich.foyer', etat.foyer)
    const lu = chargerFoyer()
    await synchroniserRetards(lu, 'fr', rentree)
    expect(await signalerRetard('aller-1-matin', 10)).toBe('echec')
    expect(busPourAbonnement(lu, rentree)).toBeUndefined()
    expect(fetchSimule).not.toHaveBeenCalled()
    expect(cachePose).not.toHaveBeenCalled()
    expect(memoire.has(CLE_RETRAIT)).toBe(false)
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

  it('« Tout effacer » en ligne supprime la ligne et l’abonnement, sans rien laisser', async () => {
    await consenti()
    fetchSimule.mockClear()
    await toutEffacer()
    expect(envois()).toEqual([{ chemin: '/desabonner', corps: { endpoint: ANCIEN } }])
    expect(desabonnement).toHaveBeenCalled()
    expect(cacheSupprime).toHaveBeenCalledWith(CACHE_SW)
    expect([...memoire.keys()]).toEqual([])
  })

  it('« Tout effacer » hors ligne résilie tout de suite et ne garde que l’endpoint', async () => {
    await consenti()
    horsLigne()
    await toutEffacer()
    expect(desabonnement).toHaveBeenCalledTimes(1)
    expect([...memoire.entries()]).toEqual([[CLE_RETRAIT, JSON.stringify([ANCIEN])]])

    fetchSimule.mockReset().mockImplementation(serveurDocile)
    desabonnement.mockClear()
    navigateurAbonne(null)
    await synchroniserRetards({ adresse: null, enfants: [] }, 'fr', rentree)
    expect(envois()).toEqual([{ chemin: '/desabonner', corps: { endpoint: ANCIEN } }])
    expect(desabonnement).not.toHaveBeenCalled()
    expect([...memoire.keys()]).toEqual([])
  })

  it('rejoue jusqu’au succès, sans rien perdre sur un refus du serveur', async () => {
    memoire.set(CLE_RETRAIT, JSON.stringify([ANCIEN]))
    fetchSimule.mockResolvedValue(reponse({}, 503))
    expect(await synchroniserRetards(foyer, 'fr', rentree)).toBe(false)
    expect(memoire.get(CLE_RETRAIT)).toBe(JSON.stringify([ANCIEN]))
  })

  it('après un effacement hors ligne, la réactivation garde ses urgences', async () => {
    horsLigne()
    await toutEffacer()

    fetchSimule.mockReset().mockImplementation(async (url: string, o: { body: string }) =>
      // Le désabonnement échoue encore à la réactivation et à la première ouverture.
      url.endsWith('/desabonner') ? reponse({}, 503) : serveurDocile(url, o),
    )
    desabonnement.mockClear()
    await reactiver(NOUVEAU)
    navigateurAbonne(NOUVEAU)
    await synchroniserRetards(foyer, 'fr', rentree)
    fetchSimule.mockImplementation(serveurDocile)
    await synchroniserRetards(foyer, 'fr', new Date('2027-01-05T07:00:00'))

    const retires = envois().filter((e) => e.chemin === '/desabonner')
    expect(retires.map((e) => e.corps.endpoint)).toEqual([ANCIEN, ANCIEN])
    expect(desabonnement).not.toHaveBeenCalled()
    expect(memoire.has(CLE_RETRAIT)).toBe(false)
  })

  it('une réactivation qui rend le même endpoint annule son retrait', async () => {
    horsLigne()
    await toutEffacer()
    fetchSimule.mockReset().mockImplementation(serveurDocile)
    await reactiver(ANCIEN)
    await synchroniserRetards(foyer, 'fr', rentree)
    await synchroniserRetards(foyer, 'fr', new Date('2027-01-05T07:00:00'))
    expect(envois().map((e) => e.chemin)).toEqual(['/abonner'])
    expect(memoire.has(CLE_RETRAIT)).toBe(false)
  })

  it.each([
    ['rend false', () => desabonnement.mockResolvedValueOnce(false)],
    ['rejette', () => desabonnement.mockRejectedValueOnce(new Error('navigateur'))],
  ])('retente `unsubscribe()` au rejeu quand il %s, serveur confirmé', async (_, echec) => {
    await consenti()
    fetchSimule.mockClear()
    echec()
    await toutEffacer()
    expect(envois().map((e) => e.chemin)).toEqual(['/desabonner'])
    expect(memoire.get(CLE_RETRAIT)).toBe(JSON.stringify([ANCIEN]))
    await synchroniserRetards(foyer, 'fr', rentree)
    expect(desabonnement).toHaveBeenCalledTimes(2)
    expect(memoire.has(CLE_RETRAIT)).toBe(false)
  })

  it('garde le retrait quand la réactivation au même endpoint échoue', async () => {
    memoire.set(CLE_RETRAIT, JSON.stringify([ANCIEN]))
    fetchSimule.mockResolvedValue(reponse({}, 503))
    expect(await reactiver(ANCIEN)).toBe(false)
    expect(memoire.get(CLE_RETRAIT)).toBe(JSON.stringify([ANCIEN]))
    fetchSimule.mockImplementation(serveurDocile)
    navigateurAbonne(null)
    await synchroniserRetards(foyer, 'fr', rentree)
    expect(desabonnement).toHaveBeenCalledTimes(1)
    expect(memoire.has(CLE_RETRAIT)).toBe(false)
  })

  it('une réponse tardive de `/abonner` n’annule pas le retrait noté par un effacement', async () => {
    let repondre = () => {}
    fetchSimule.mockImplementation((url: string) =>
      url.endsWith('/abonner')
        ? new Promise((resoudre) => {
            repondre = () => resoudre(reponse({ ok: true, bus: [] }))
          })
        : Promise.resolve(reponse({}, 503)),
    )
    const activation = reactiver(ANCIEN)
    await vi.waitFor(() => expect(fetchSimule).toHaveBeenCalled())
    const effacement = toutEffacer()
    await vi.waitFor(() => expect(memoire.has(CLE_RETRAIT)).toBe(true))
    repondre()
    await Promise.all([activation, effacement])
    expect(memoire.get(CLE_RETRAIT)).toBe(JSON.stringify([ANCIEN]))
  })

  it('garde chaque endpoint quand les échecs se suivent', async () => {
    memoire.set(CLE_RETRAIT, JSON.stringify([NOUVEAU]))
    horsLigne()
    await toutEffacer()
    fetchSimule.mockReset().mockImplementation(serveurDocile)
    await synchroniserRetards(foyer, 'fr', rentree)
    expect(envois().map((e) => e.corps.endpoint)).toEqual([NOUVEAU, ANCIEN])
    expect(memoire.has(CLE_RETRAIT)).toBe(false)
  })

  it.each(['true', '{', '"texte"', '[1,null]'])('efface la valeur illisible %s', async (brut) => {
    memoire.set(CLE_RETRAIT, brut)
    await synchroniserRetards(foyer, 'fr', rentree)
    expect(fetchSimule).not.toHaveBeenCalled()
    expect(memoire.has(CLE_RETRAIT)).toBe(false)
  })

  it('« Désactiver » hors ligne résilie tout de suite et rejoue ensuite', async () => {
    await consenti()
    horsLigne()
    const sw = (await navigator.serviceWorker.getRegistration())!
    await desactiverAbonnement(sw)
    expect(desabonnement).toHaveBeenCalledTimes(1)
    expect([...memoire.keys()].filter((c) => c.includes('retards')).sort()).toEqual([
      CLE_RETARDS_CHOIX,
      CLE_RETRAIT,
    ])
  })

  it('un envoi en route ne recrée ni la ligne ni la trace locale après un effacement', async () => {
    await consenti()
    memoire.delete(CLE_RETARDS_ENVOI)
    fetchSimule.mockClear()
    let repondre = () => {}
    fetchSimule.mockImplementationOnce(
      (url: string, o: { body: string }) =>
        new Promise((resoudre) => {
          repondre = () => resoudre(serveurDocile(url, o))
        }),
    )
    const ouverture = synchroniserRetards(foyer, 'de', rentree)
    await vi.waitFor(() => expect(fetchSimule).toHaveBeenCalled())
    const effacement = toutEffacer()
    await vi.waitFor(() => expect(desabonnement).toHaveBeenCalled())
    // La suppression attend son tour : elle arrive après l'envoi, et non avant.
    expect(envois().map((e) => e.chemin)).toEqual(['/abonner'])
    repondre()
    await Promise.all([ouverture, effacement])
    expect(envois().map((e) => e.chemin)).toEqual(['/abonner', '/desabonner'])
    expect([...memoire.keys()]).toEqual([])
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

describe('messages de retrait', () => {
  const abonnementCourant = () =>
    navigator.serviceWorker
      .getRegistration()
      .then((sw) => sw!.pushManager.getSubscription()) as Promise<PushSubscription>

  const registrationSansAbonnement = {
    pushManager: { getSubscription: async () => null },
  } as unknown as ServiceWorkerRegistration

  it('dit encore la liste perdue quand le stockage est plein', async () => {
    await consenti()
    const taille = () => [...memoire].reduce((n, [c, v]) => n + c.length + v.length, 0)
    const quota = taille()
    vi.spyOn(localStorage, 'setItem').mockImplementation((c, v) => {
      const avant = memoire.has(c) ? c.length + memoire.get(c)!.length : 0
      if (taille() - avant + c.length + v.length > quota) throw new Error('QuotaExceededError')
      memoire.set(c, v)
    })
    navigateurAbonne(null)
    await eteindreRetards(rentree)
    expect(etatRetrait()).toBe('impossible')
  })

  it('ne dit rien de perdu quand le serveur a confirmé la suppression de la ligne', async () => {
    await consenti()
    await resilier(await abonnementCourant())
    navigateurAbonne(null)
    expect(etatRetrait()).toBeNull()
    await eteindreRetards(rentree)
    expect(etatRetrait()).toBeNull()
  })

  it('l’oublie aussi quand la suppression n’aboutit qu’au retour du réseau', async () => {
    await consenti()
    const abonnement = await abonnementCourant()
    horsLigne()
    await resilier(abonnement)
    navigateurAbonne(null)
    fetchSimule.mockImplementation(serveurDocile)
    await synchroniserRetards(foyer, 'de', rentree)
    await eteindreRetards(rentree)
    expect(etatRetrait()).toBeNull()
  })

  it('retire l’attente quand la ligne qui portait la liste est supprimée', async () => {
    await consenti()
    const abonnement = await abonnementCourant()
    horsLigne()
    await eteindreRetards(rentree)
    expect(etatRetrait()).toBe('liste')
    fetchSimule.mockImplementation(serveurDocile)
    await resilier(abonnement)
    expect(etatRetrait()).toBeNull()
  })

  it('garde la liste du nouvel abonnement quand l’ancien est supprimé', async () => {
    await consenti()
    await resilier({ endpoint: NOUVEAU, unsubscribe: desabonnement } as never)
    expect(memoire.has(CLE_RETARDS_ENVOI)).toBe(true)
  })

  it('distingue un ancien abonnement en attente quand les notifications sont actives', () => {
    memoire.set(CLE_RETRAIT, JSON.stringify(['https://push.exemple/ancien']))
    expect(etatRetrait(rentree, true)).toBe('ancien-abonnement')
    expect(etatRetrait(rentree, false)).toBe('abonnement')
  })

  it('« Désactiver » note la liste perdue même si l’envoi est illisible', async () => {
    memoire.set(CLE_RETARDS_ACTIF, 'true')
    memoire.set(CLE_RETARDS_ENVOI, '{abîmé')
    await desactiverAbonnement(registrationSansAbonnement)
    expect(etatRetrait()).toBe('impossible')
  })

  it('ignore une perte datée du futur', () => {
    memoire.set(CLE_RETARDS_PERDU, JSON.stringify('2027-03-01'))
    expect(etatRetrait(rentree)).toBeNull()
  })

  it('sans service worker, ne conclut pas que l’abonnement est perdu', async () => {
    await consenti()
    vi.stubGlobal('navigator', { onLine: true })
    expect(await eteindreRetards(rentree)).toBe(false)
    expect(etatRetrait()).toBe('liste')
  })
})

describe('abonnement remplacé par le navigateur', () => {
  /** Le navigateur ne rend plus que le nouvel abonnement. */
  const navigateurRemplace = () =>
    vi.stubGlobal('navigator', {
      onLine: true,
      serviceWorker: {
        getRegistration: async () => ({
          pushManager: {
            getSubscription: async () => ({
              endpoint: NOUVEAU,
              unsubscribe: desabonnement,
              toJSON: () => ({ endpoint: NOUVEAU }),
            }),
          },
        }),
      },
    })

  const eteintHorsLigne = async () => {
    await consenti()
    horsLigne()
    await eteindreRetards(rentree)
    fetchSimule.mockImplementation(serveurDocile)
  }

  it('garde en vue la liste de l’ancienne ligne quand le retrait part sur la nouvelle', async () => {
    await eteintHorsLigne()
    navigateurRemplace()
    await synchroniserRetards(foyer, 'de', rentree)
    expect(etatRetrait()).toBe('impossible')
  })

  it('la garde aussi quand la liste repart sur un nouvel abonnement', async () => {
    await consenti()
    await reactiver(NOUVEAU)
    navigateurRemplace()
    await eteindreRetards(rentree)
    expect(etatRetrait()).toBe('impossible')
  })

  it('la garde quand « Désactiver » ne supprime que la nouvelle ligne', async () => {
    await consenti()
    await desactiverAbonnement({
      pushManager: {
        getSubscription: async () => ({ endpoint: NOUVEAU, unsubscribe: desabonnement }),
      },
    } as unknown as ServiceWorkerRegistration)
    expect(etatRetrait()).toBe('impossible')
  })

  it('après une suppression confirmée, un renvoi sans réponse compte comme parti', async () => {
    await consenti()
    await resilier({ endpoint: ANCIEN, unsubscribe: desabonnement } as never)
    navigateurRemplace()
    horsLigne()
    await synchroniserRetards(foyer, 'de', rentree)
    navigateurAbonne(null)
    await eteindreRetards(rentree)
    expect(etatRetrait()).toBe('impossible')
  })

  it('n’annonce rien de perdu quand l’ancienne ligne attend déjà sa suppression', async () => {
    await consenti()
    horsLigne()
    await resilier({ endpoint: ANCIEN, unsubscribe: desabonnement } as never)
    fetchSimule.mockImplementation(serveurDocile)
    await reactiver(NOUVEAU)
    navigateurRemplace()
    await synchroniserRetards(foyer, 'de', rentree)
    await eteindreRetards(rentree)
    expect(etatRetrait()).toBeNull()
  })
})
