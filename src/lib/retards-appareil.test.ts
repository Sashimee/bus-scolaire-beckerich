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
import {
  CLE_INSCRIT,
  annulerRetrait,
  CLE_PREFERENCE,
  CLE_RETRAIT,
  endpointInscrit,
  oublierEndpointInscrit,
  resilier,
  traceDe,
  traceEcrivable,
} from './notifications'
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
  // L'accord que le stockage a refusé de noter vit dans le module.
  oublierEndpointInscrit()
  // De même pour le retrait qu'il a refusé de noter.
  annulerRetrait(ANCIEN)
  annulerRetrait(NOUVEAU)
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

/** Une trace acceptée ce jour-là ; par défaut, la veille de `rentree`. */
const accepte = (endpoint: string, jour = '2027-01-03') =>
  memoire.set(CLE_INSCRIT, traceDe(endpoint, jour))

/** Ce qu'un navigateur rend à une réactivation : rien avant `subscribe`, lui après. */
const reactiver = (endpoint: string) => {
  let courant: unknown = null
  return inscrire(
    {
      pushManager: {
        getSubscription: async () => courant,
        subscribe: async () =>
          (courant = { endpoint, unsubscribe: desabonnement, toJSON: () => ({ endpoint }) }),
      },
    } as unknown as ServiceWorkerRegistration,
    new Uint8Array([1]),
    'urgences',
    foyer,
    rentree,
  )
}

/** Ce que le navigateur détient après coup : un abonnement résilié n'y est plus. */
const navigateurAbonne = (endpoint: string | null) =>
  vi.stubGlobal('navigator', {
    onLine: true,
    serviceWorker: {
      getRegistration: async () => ({
        pushManager: {
          getSubscription: async () =>
            endpoint && { endpoint, unsubscribe: desabonnement, toJSON: () => ({ endpoint }) },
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
      // La trace d'inscription est postérieure à ces états : ils ne la portent pas.
      if (stockage === 'local' && !cle.includes('retards') && cle !== CLE_INSCRIT) {
        memoire.set(cle, formes[0].brut)
      }
    }
    memoire.set('bus-beckerich.foyer', etat.foyer)
    const lu = chargerFoyer()
    await synchroniserRetards(lu, 'fr', rentree)
    expect(await signalerRetard('aller-1-matin', 10)).toBe('echec')
    expect(busPourAbonnement(lu, rentree)).toBeUndefined()
    // Une seule requête, le rattrapage : la préférence de l'appareil et aucune liste.
    expect(envois()).toEqual([
      {
        chemin: '/abonner',
        corps: {
          endpoint: ANCIEN,
          keys: { p256dh: 'p', auth: 'a' },
          preference: memoire.get(CLE_PREFERENCE),
        },
      },
    ])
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
    accepte(ANCIEN)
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
    // L'envoi retire la ligne qu'il vient de recréer, puis l'effacement passe à son tour.
    expect(envois().map((e) => e.chemin)).toEqual(['/abonner', '/desabonner', '/desabonner'])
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

  const retires = () =>
    envois()
      .filter((e) => e.chemin === '/desabonner')
      .map((e) => e.corps.endpoint)

  it('retire l’ancienne ligne et elle seule quand le retrait part sur la nouvelle', async () => {
    await eteintHorsLigne()
    navigateurRemplace()
    fetchSimule.mockClear()
    await synchroniserRetards(foyer, 'de', rentree)
    expect(retires()).toEqual([ANCIEN])
    expect(desabonnement).not.toHaveBeenCalled()
    expect(etatRetrait()).toBeNull()
  })

  it('la retire aussi quand la liste repart sur un nouvel abonnement', async () => {
    await consenti()
    await reactiver(NOUVEAU)
    navigateurRemplace()
    fetchSimule.mockClear()
    await eteindreRetards(rentree)
    expect(retires()).toEqual([ANCIEN])
    expect(desabonnement).not.toHaveBeenCalled()
    expect(etatRetrait()).toBeNull()
  })

  it('la retire avec la nouvelle quand « Désactiver » passe avant l’ouverture', async () => {
    await consenti()
    navigateurRemplace()
    fetchSimule.mockClear()
    await desactiverAbonnement((await navigator.serviceWorker.getRegistration())!)
    expect(retires()).toEqual([NOUVEAU, ANCIEN])
    expect(etatRetrait()).toBeNull()
    expect(memoire.has(CLE_INSCRIT)).toBe(false)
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

describe('inscription rattrapée à l’ouverture', () => {
  const abonnementDe = (endpoint: string) => ({
    endpoint,
    unsubscribe: desabonnement,
    toJSON: () => ({ endpoint, keys: { p256dh: 'p', auth: 'a' } }),
  })
  const navigateurRend = (endpoint: string | null) =>
    vi.stubGlobal('navigator', {
      onLine: true,
      serviceWorker: {
        getRegistration: async () => ({
          pushManager: { getSubscription: async () => endpoint && abonnementDe(endpoint) },
        }),
      },
    })
  const ouvrir = () => synchroniserRetards(foyer, 'fr', rentree)
  const inscription = (endpoint: string, plus: object = {}) => ({
    chemin: '/abonner',
    corps: { endpoint, keys: { p256dh: 'p', auth: 'a' }, preference: 'urgences', ...plus },
  })

  beforeEach(() => memoire.set(CLE_PREFERENCE, 'urgences'))

  it('inscrit une fois un foyer sans trace, sans préférence changée ni retards', async () => {
    expect(await ouvrir()).toBe(true)
    await ouvrir()
    expect(envois()).toEqual([inscription(ANCIEN)])
    expect(endpointInscrit()).toBe(ANCIEN)
    expect(memoire.get(CLE_PREFERENCE)).toBe('urgences')
    expect(retardsActifs()).toBe(false)
  })

  it('ne demande rien quand l’abonnement est celui que le serveur connaît', async () => {
    accepte(ANCIEN)
    expect(await ouvrir()).toBe(true)
    expect(fetchSimule).not.toHaveBeenCalled()
  })

  it('après un remplacement, inscrit le nouveau et retire l’ancien, lui seul', async () => {
    memoire.set(CLE_INSCRIT, ANCIEN)
    navigateurRend(NOUVEAU)
    await ouvrir()
    expect(envois()).toEqual([
      inscription(NOUVEAU),
      { chemin: '/desabonner', corps: { endpoint: ANCIEN } },
    ])
    expect(desabonnement).not.toHaveBeenCalled()
    expect(endpointInscrit()).toBe(NOUVEAU)
    expect(memoire.has(CLE_RETRAIT)).toBe(false)
    expect(etatRetrait()).toBeNull()
  })

  it('joint la liste, retards activés, et retire l’ancienne ligne', async () => {
    await consenti()
    navigateurRend(NOUVEAU)
    fetchSimule.mockClear()
    await ouvrir()
    expect(envois()).toEqual([
      inscription(NOUVEAU, { bus: ['bus-1', 'bus-2'] }),
      { chemin: '/desabonner', corps: { endpoint: ANCIEN } },
    ])
    expect(etatRetrait()).toBeNull()
    fetchSimule.mockClear()
    await ouvrir()
    expect(fetchSimule).not.toHaveBeenCalled()
  })

  it.each([
    ['refusée', () => fetchSimule.mockResolvedValue(reponse({}, 503))],
    ['coupée', () => horsLigne()],
  ])('inscription %s : retentée, sans résilier l’abonnement', async (_, echec) => {
    echec()
    expect(await ouvrir()).toBe(false)
    expect(memoire.has(CLE_INSCRIT)).toBe(false)
    expect(memoire.has(CLE_RETRAIT)).toBe(false)
    expect(desabonnement).not.toHaveBeenCalled()
    fetchSimule.mockReset().mockImplementation(serveurDocile)
    expect(await ouvrir()).toBe(true)
    expect(envois()).toEqual([inscription(ANCIEN)])
  })

  it('ne tient pas la liste pour inscrite sans tableau `bus` dans la réponse', async () => {
    await consenti()
    navigateurRend(NOUVEAU)
    fetchSimule.mockResolvedValue(reponse({ ok: true }))
    expect(await ouvrir()).toBe(false)
    expect(memoire.get(CLE_INSCRIT)).toBeUndefined()
  })

  it('abonnement absent : ne désabonne ni n’inscrit rien', async () => {
    await consenti()
    navigateurRend(null)
    fetchSimule.mockClear()
    await ouvrir()
    expect(fetchSimule).not.toHaveBeenCalled()
    expect(memoire.has(CLE_RETRAIT)).toBe(false)
    expect(endpointInscrit()).toBe(ANCIEN)
  })

  it('n’inscrit pas un abonnement en attente de retrait', async () => {
    memoire.set(CLE_RETRAIT, JSON.stringify([ANCIEN]))
    await ouvrir()
    expect(envois().map((e) => e.chemin)).toEqual(['/desabonner'])
  })

  it('n’envoie rien quand le stockage ne se lit pas', async () => {
    vi.spyOn(localStorage, 'getItem').mockImplementation(() => {
      throw new Error('SecurityError')
    })
    await ouvrir()
    expect(fetchSimule).not.toHaveBeenCalled()
  })

  it('un effacement pendant l’inscription ne laisse ni ligne ni trace', async () => {
    let repondre = () => {}
    fetchSimule.mockImplementationOnce(
      (url: string, o: { body: string }) =>
        new Promise((resoudre) => {
          repondre = () => resoudre(serveurDocile(url, o))
        }),
    )
    const ouverture = ouvrir()
    await vi.waitFor(() => expect(fetchSimule).toHaveBeenCalled())
    const effacement = toutEffacer()
    await vi.waitFor(() => expect(desabonnement).toHaveBeenCalled())
    repondre()
    await Promise.all([ouverture, effacement])
    // Le rejeu de l'ouverture peut répéter la suppression ; rien ne doit réinscrire.
    expect(envois().map((e) => e.chemin)).toEqual(['/abonner', '/desabonner', '/desabonner'])
    expect([...memoire.keys()]).toEqual([])
  })

  it('un effacement demandé avant l’inscription l’empêche', async () => {
    const ouverture = ouvrir()
    const effacement = toutEffacer()
    await Promise.all([ouverture, effacement])
    expect(envois().map((e) => e.chemin)).not.toContain('/abonner')
    expect([...memoire.keys()]).toEqual([])
  })

  it('une réponse arrivée après un effacement sans abonnement ne laisse pas de trace', async () => {
    let repondre = () => {}
    fetchSimule.mockImplementationOnce(
      (url: string, o: { body: string }) =>
        new Promise((resoudre) => {
          repondre = () => resoudre(serveurDocile(url, o))
        }),
    )
    const ouverture = ouvrir()
    await vi.waitFor(() => expect(fetchSimule).toHaveBeenCalled())
    navigateurRend(null)
    await toutEffacer()
    repondre()
    await ouverture
    expect([...memoire.keys()]).toEqual([])
  })

  it('un effacement survenu pendant la lecture de l’abonnement empêche l’envoi', async () => {
    let effacement: Promise<void> | undefined
    vi.stubGlobal('navigator', {
      onLine: true,
      serviceWorker: {
        getRegistration: async () => ({
          pushManager: {
            // L'effacement n'en trouve plus : aucun retrait noté ne protège l'envoi.
            getSubscription: async () => {
              if (effacement) return null
              effacement = toutEffacer()
              return abonnementDe(ANCIEN)
            },
          },
        }),
      },
    })
    await ouvrir()
    await effacement
    expect(envois().map((e) => e.chemin)).not.toContain('/abonner')
    expect([...memoire.keys()]).toEqual([])
  })

  it('« Désactiver » efface la trace, même sans abonnement', async () => {
    memoire.set(CLE_INSCRIT, ANCIEN)
    await desactiverAbonnement({
      pushManager: { getSubscription: async () => null },
    } as unknown as ServiceWorkerRegistration)
    expect(memoire.has(CLE_INSCRIT)).toBe(false)
  })

  it('« Tout effacer » après un remplacement retire aussi l’ancien, même hors ligne', async () => {
    memoire.set(CLE_INSCRIT, ANCIEN)
    navigateurRend(NOUVEAU)
    horsLigne()
    await toutEffacer()
    expect(memoire.has(CLE_INSCRIT)).toBe(false)
    expect(JSON.parse(memoire.get(CLE_RETRAIT)!)).toEqual([ANCIEN, NOUVEAU])
  })

  it('« Tout effacer » connaît aussi la ligne notée par la seule liste', async () => {
    await consenti()
    memoire.delete(CLE_INSCRIT)
    navigateurRend(NOUVEAU)
    horsLigne()
    await toutEffacer()
    expect(JSON.parse(memoire.get(CLE_RETRAIT)!)).toEqual([ANCIEN, NOUVEAU])
  })

  it('une activation laisse la trace, et l’ouverture suivante ne demande rien', async () => {
    await reactiver(NOUVEAU)
    expect(endpointInscrit()).toBe(NOUVEAU)
    navigateurRend(NOUVEAU)
    fetchSimule.mockClear()
    await ouvrir()
    expect(fetchSimule).not.toHaveBeenCalled()
  })

  it.each([42, { a: 1 }, ''])('ignore un endpoint de liste illisible : %j', async (endpoint) => {
    memoire.set(
      CLE_RETARDS_ENVOI,
      JSON.stringify({ jour: '2027-01-04', plan: 'x', bus: ['bus-1'], endpoint }),
    )
    await ouvrir()
    expect(memoire.has(CLE_RETRAIT)).toBe(false)
    expect(envois().every((e) => e.chemin === '/abonner')).toBe(true)
    expect(envois().length).toBeGreaterThan(0)
  })

  describe('sur un stockage plein', () => {
    const suppressionRefusee = () =>
      fetchSimule.mockImplementation(async (url: string, o: { body: string }) =>
        url.endsWith('/desabonner') ? reponse({}, 503) : serveurDocile(url, o),
      )

    const remplir = () => {
      const taille = () => [...memoire].reduce((n, [c, v]) => n + c.length + v.length, 0)
      const quota = taille()
      vi.spyOn(localStorage, 'setItem').mockImplementation((c, v) => {
        const avant = memoire.has(c) ? c.length + memoire.get(c)!.length : 0
        if (taille() - avant + c.length + v.length > quota) throw new Error('QuotaExceededError')
        memoire.set(c, v)
      })
    }

    it.each([
      ['éteindre les retards', () => eteindreRetards(rentree)],
      [
        '« Désactiver »',
        async () => desactiverAbonnement((await navigator.serviceWorker.getRegistration())!),
      ],
    ])('%s après un remplacement : rien de perdu en silence', async (_, geste) => {
      await consenti()
      navigateurRend(NOUVEAU)
      remplir()
      suppressionRefusee()
      await geste()
      const note = JSON.parse(memoire.get(CLE_RETRAIT) ?? '[]') as string[]
      expect(note.includes(ANCIEN) || etatRetrait() === 'impossible').toBe(true)
    })

    it('dit la liste perdue quand le retrait ne se note pas, même la trace libérée', async () => {
      await consenti()
      navigateurRend(NOUVEAU)
      vi.spyOn(localStorage, 'setItem').mockImplementation((c, v) => {
        if (c === CLE_RETRAIT) throw new Error('QuotaExceededError')
        memoire.set(c, v)
      })
      suppressionRefusee()
      await eteindreRetards(rentree)
      expect(memoire.has(CLE_RETRAIT)).toBe(false)
      expect(etatRetrait()).toBe('impossible')
    })
  })

  it('n’écrit l’endpoint ni dans un journal ni dans le lien de partage', async () => {
    const journaux = (['log', 'info', 'warn', 'error', 'debug'] as const).map((m) =>
      vi.spyOn(console, m).mockImplementation(() => undefined),
    )
    await ouvrir()
    horsLigne()
    navigateurRend(NOUVEAU)
    await ouvrir()
    expect(JSON.stringify(journaux.flatMap((j) => j.mock.calls))).not.toContain('push.exemple')
    const lien = lienPartage(foyer, 'https://app.exemple/')
    expect(JSON.stringify(foyerDepuisUrl(lien.slice(lien.indexOf('#'))))).not.toContain(
      'push.exemple',
    )
  })
})

describe('réinscription après une semaine sans accord', () => {
  const ouvrir = (quand = rentree) => synchroniserRetards(foyer, 'fr', quand)
  const jour = (j: string) => new Date(`${j}T07:00:00`)
  const chemins = () => envois().map((e) => e.chemin)

  it('aucune requête jusqu’à sept jours, une au huitième, puis plus', async () => {
    accepte(ANCIEN, '2027-01-04')
    await ouvrir(jour('2027-01-11'))
    expect(fetchSimule).not.toHaveBeenCalled()
    await ouvrir(jour('2027-01-12'))
    await ouvrir(jour('2027-01-12'))
    expect(chemins()).toEqual(['/abonner'])
    expect(envois()[0].corps).not.toHaveProperty('bus')
    expect(memoire.get(CLE_INSCRIT)).toBe(traceDe(ANCIEN, '2027-01-12'))
    expect(retardsActifs()).toBe(false)
  })

  it('un autre téléphone a fait retirer la ligne : l’ancien la retrouve', async () => {
    const lignes = new Set<string>()
    fetchSimule.mockImplementation(async (url: string, o: { body: string }) => {
      const { endpoint } = JSON.parse(o.body)
      if (url.endsWith('/abonner')) lignes.add(endpoint)
      else lignes.delete(endpoint)
      return serveurDocile(url, o)
    })
    await ouvrir(jour('2027-01-04'))
    const ancien = new Map(memoire)

    navigateurAbonne(NOUVEAU)
    await ouvrir(jour('2027-01-05'))
    expect([...lignes]).toEqual([NOUVEAU])

    memoire.clear()
    ancien.forEach((v, c) => memoire.set(c, v))
    navigateurAbonne(ANCIEN)
    await ouvrir(jour('2027-06-01'))
    expect(lignes.has(ANCIEN)).toBe(true)
  })

  it('après une absence passagère de l’abonnement, le réinscrit', async () => {
    accepte(ANCIEN, '2027-01-04')
    navigateurAbonne(null)
    await ouvrir(jour('2027-01-20'))
    expect(fetchSimule).not.toHaveBeenCalled()
    navigateurAbonne(ANCIEN)
    await ouvrir(jour('2027-01-21'))
    expect(chemins()).toEqual(['/abonner'])
  })

  it.each([
    ['la première forme, sans jour', ANCIEN],
    ['un jour illisible', traceDe(ANCIEN, 'hier')],
    ['un jour absent', JSON.stringify({ endpoint: ANCIEN })],
    ['une horloge reculée', traceDe(ANCIEN, '2027-03-01')],
  ])('tient pour périmée %s : un seul envoi', async (_, brut) => {
    memoire.set(CLE_INSCRIT, brut)
    expect(endpointInscrit()).toBe(ANCIEN)
    await ouvrir()
    await ouvrir()
    expect(chemins()).toEqual(['/abonner'])
    expect(memoire.get(CLE_INSCRIT)).toBe(traceDe(ANCIEN, '2027-01-04'))
  })

  it.each(['{', '{}', '{"endpoint":7}', '{"endpoint":""}', 'null'])(
    'lit sans planter la trace %s',
    (brut) => {
      memoire.set(CLE_INSCRIT, brut)
      expect(endpointInscrit()).toBeUndefined()
    },
  )

  it('retards activés : la liste part dans le même envoi, sans second', async () => {
    await consenti()
    fetchSimule.mockClear()
    await ouvrir(jour('2027-01-12'))
    expect(chemins()).toEqual(['/abonner'])
    expect(envois()[0].corps.bus).toEqual(['bus-1', 'bus-2'])
  })

  it('un envoi en échec se retente, sans dater la trace', async () => {
    accepte(ANCIEN, '2026-12-01')
    fetchSimule.mockResolvedValueOnce(reponse({}, 503))
    expect(await ouvrir()).toBe(false)
    expect(memoire.get(CLE_INSCRIT)).toBe(traceDe(ANCIEN, '2026-12-01'))
    expect(await ouvrir()).toBe(true)
    expect(chemins()).toEqual(['/abonner', '/abonner'])
  })

  it('trace impossible à écrire : un envoi réussi par ouverture, repris après sept jours', async () => {
    memoire.set(CLE_PREFERENCE, 'tout')
    accepte(ANCIEN, '2026-12-01')
    const poser = localStorage.setItem.bind(localStorage)
    vi.spyOn(localStorage, 'setItem').mockImplementation((c, v) => {
      if (c === CLE_INSCRIT) throw new Error('QuotaExceededError')
      poser(c, v)
    })
    await ouvrir(jour('2027-01-04'))
    await ouvrir(jour('2027-01-05'))
    expect(chemins()).toEqual(['/abonner'])
    await ouvrir(jour('2027-01-12'))
    expect(chemins()).toEqual(['/abonner', '/abonner'])
  })

  it('choix jamais rangé et plus de place : une trace réécrivable ne suffit pas', async () => {
    accepte(ANCIEN, '2026-12-01')
    const poser = localStorage.setItem.bind(localStorage)
    vi.spyOn(localStorage, 'setItem').mockImplementation((c, v) => {
      if (c.startsWith(CLE_PREFERENCE)) throw new Error('QuotaExceededError')
      poser(c, v)
    })
    await ouvrir()
    expect(fetchSimule).not.toHaveBeenCalled()
  })

  it('un premier choix rangé par un autre onglet pendant l’essai d’écriture est gardé', async () => {
    accepte(ANCIEN, '2026-12-01')
    const poser = localStorage.setItem.bind(localStorage)
    vi.spyOn(localStorage, 'setItem').mockImplementation((c, v) => {
      poser(c, v)
      if (c.startsWith(CLE_PREFERENCE)) memoire.set(CLE_PREFERENCE, 'tout')
    })
    await ouvrir()
    expect(memoire.get(CLE_PREFERENCE)).toBe('tout')
    expect(envois()[0].corps.preference).toBe('tout')
    expect([...memoire.keys()].filter((c) => c.startsWith(CLE_PREFERENCE))).toEqual([
      CLE_PREFERENCE,
    ])
  })

  it('choix jamais rangé : renvoie celui par défaut, sans le ranger', async () => {
    accepte(ANCIEN, '2026-12-01')
    await ouvrir()
    expect(envois()[0].corps.preference).toBe('urgences-rappels')
    expect(memoire.has(CLE_PREFERENCE)).toBe(false)
  })

  it.each([
    [
      '« Désactiver »',
      async () =>
        desactiverAbonnement((await navigator.serviceWorker.getRegistration())!),
    ],
    ['« Tout effacer »', () => toutEffacer()],
  ])('après %s, rien ne repart', async (_, geste) => {
    await ouvrir(jour('2027-01-04'))
    // Un vrai navigateur ne rend plus un abonnement résilié.
    desabonnement.mockImplementation(async () => {
      navigateurAbonne(null)
      return true
    })
    await geste()
    fetchSimule.mockClear()
    await ouvrir(jour('2027-02-01'))
    expect(fetchSimule).not.toHaveBeenCalled()
  })
})

/**
 * Deux onglets : deux instances des modules, donc deux files et deux compteurs
 * d'effacement, sur le même navigateur et le même stockage.
 */
describe('un autre onglet pendant l’envoi', () => {
  type Abonnement = ReturnType<typeof abonnementDe> | null
  let courant: Abonnement
  const abonnementDe = (endpoint: string) => ({
    endpoint,
    unsubscribe: vi.fn(async () => {
      if (courant?.endpoint === endpoint) courant = null
      return true
    }),
    toJSON: () => ({ endpoint }),
  })
  const registration = {
    pushManager: {
      getSubscription: async () => courant,
      subscribe: async () => (courant ??= abonnementDe(NOUVEAU)),
    },
  } as unknown as ServiceWorkerRegistration

  const autreOnglet = async () => {
    vi.resetModules()
    return {
      ...(await import('./retards-appareil')),
      ...(await import('./stockage')),
    }
  }
  const activer = (onglet: { inscrire: typeof inscrire }) =>
    onglet.inscrire(registration, new Uint8Array([1]), 'urgences', foyer, rentree)

  /** Retient la réponse de la prochaine inscription ; le reste du réseau répond. */
  const retenir = () => {
    let liberer = () => {}
    fetchSimule.mockImplementationOnce(
      (url: string, o: { body: string }) =>
        new Promise((resoudre) => {
          liberer = () => resoudre(serveurDocile(url, o))
        }),
    )
    return () => liberer()
  }

  beforeEach(() => {
    courant = abonnementDe(ANCIEN)
    memoire.set(CLE_PREFERENCE, 'urgences')
    vi.stubGlobal('navigator', {
      onLine: true,
      serviceWorker: { getRegistration: async () => registration },
    })
  })

  const envoisDeY = {
    rattrapage: async () => synchroniserRetards(foyer, 'fr', rentree),
    activation: async () => activer({ inscrire }),
    'envoi de la liste': consenti,
    'renvoi de la liste': async () => {
      memoire.set(CLE_INSCRIT, ANCIEN)
      memoire.set(CLE_RETARDS_ACTIF, 'true')
      return synchroniserRetards(foyer, 'fr', rentree)
    },
  }
  const cas = Object.entries(envoisDeY)

  const partir = async (envoyer: () => Promise<unknown>) => {
    const liberer = retenir()
    const envoi = envoyer()
    await vi.waitFor(() => expect(fetchSimule).toHaveBeenCalled())
    return async () => {
      liberer()
      await envoi
    }
  }
  const apresLInscriptionRetenue = () => {
    const retenue = envois().findIndex((e) => e.corps.endpoint === ANCIEN)
    return envois().slice(retenue + 1)
  }

  it.each(cas)('%s : désactivé puis réactivé ailleurs, le nouveau survit', async (_, envoyer) => {
    const finir = await partir(envoyer)
    const x = await autreOnglet()
    await x.desactiverAbonnement(registration)
    await activer(x)
    const apresX = [...memoire]
    await finir()
    expect(courant?.endpoint).toBe(NOUVEAU)
    expect(courant!.unsubscribe).not.toHaveBeenCalled()
    expect([...memoire]).toEqual(apresX)
    expect(endpointInscrit()).toBe(NOUVEAU)
    expect(envois().filter((e) => e.chemin === '/desabonner')).not.toContainEqual({
      chemin: '/desabonner',
      corps: { endpoint: NOUVEAU },
    })
  })

  describe.each([
    ['« Tout effacer »', (x: Awaited<ReturnType<typeof autreOnglet>>) => x.toutEffacer()],
    [
      '« Désactiver »',
      (x: Awaited<ReturnType<typeof autreOnglet>>) => x.desactiverAbonnement(registration),
    ],
  ])('%s ailleurs', (_, geste) => {
    it.each(cas)('%s : rien ne revient, la ligne recréée est retirée', async (_, envoyer) => {
      const finir = await partir(envoyer)
      await geste(await autreOnglet())
      const apresX = [...memoire]
      const avant = envois().length
      await finir()
      expect([...memoire]).toEqual(apresX)
      expect(memoire.has(CLE_INSCRIT)).toBe(false)
      expect(memoire.has(CLE_RETARDS_ENVOI)).toBe(false)
      expect(envois().slice(avant)).toContainEqual({
        chemin: '/desabonner',
        corps: { endpoint: ANCIEN },
      })
    })
  })

  it('réponse perdue après un effacement ailleurs : la ligne est retirée quand même', async () => {
    let couper = () => {}
    fetchSimule.mockImplementationOnce(
      () =>
        new Promise((_, rejeter) => {
          couper = () => rejeter(new TypeError('réponse perdue'))
        }),
    )
    const ouverture = synchroniserRetards(foyer, 'fr', rentree)
    await vi.waitFor(() => expect(fetchSimule).toHaveBeenCalled())
    await (await autreOnglet()).toutEffacer()
    couper()
    await ouverture
    expect(apresLInscriptionRetenue().filter((e) => e.chemin === '/desabonner')).toHaveLength(2)
  })

  it('abonnement encore là mais son retrait demandé ailleurs : rien n’est noté', async () => {
    const finir = await partir(envoisDeY.rattrapage)
    memoire.set(CLE_RETRAIT, JSON.stringify([ANCIEN]))
    await finir()
    expect(memoire.has(CLE_INSCRIT)).toBe(false)
    expect(envois().at(-1)).toEqual({ chemin: '/desabonner', corps: { endpoint: ANCIEN } })
  })

  it('abonnement illisible au retour : rien n’est noté ni retiré', async () => {
    const finir = await partir(envoisDeY.rattrapage)
    vi.spyOn(registration.pushManager, 'getSubscription').mockRejectedValueOnce(new Error('x'))
    await finir()
    expect(memoire.has(CLE_INSCRIT)).toBe(false)
    expect(memoire.has(CLE_RETRAIT)).toBe(false)
    expect(envois().map((e) => e.chemin)).toEqual(['/abonner'])
  })
})

describe('préférence non lue et trace impossible à écrire', () => {
  const refuserLaTrace = () =>
    vi.spyOn(localStorage, 'setItem').mockImplementation((c, v) => {
      if (c === CLE_INSCRIT) throw new Error('QuotaExceededError')
      memoire.set(c, v)
    })
  const ouvrir = () => synchroniserRetards(foyer, 'fr', rentree)

  it('aucun rattrapage : la préférence du serveur reste', async () => {
    refuserLaTrace()
    expect(await ouvrir()).toBe(true)
    expect(fetchSimule).not.toHaveBeenCalled()
  })

  it('préférence rangée : rattrapé avec elle, une seule fois par ouverture', async () => {
    memoire.set(CLE_PREFERENCE, 'tout')
    refuserLaTrace()
    await ouvrir()
    await ouvrir()
    expect(envois().map((e) => e.corps.preference)).toEqual(['tout'])
  })

  it('préférence jamais rangée, stockage normal : rattrapé une fois', async () => {
    await ouvrir()
    await ouvrir()
    expect(envois().map((e) => e.corps.preference)).toEqual(['urgences-rappels'])
    expect(endpointInscrit()).toBe(ANCIEN)
  })

  it('l’essai d’écriture remet la trace qui était là', () => {
    memoire.set(CLE_INSCRIT, ANCIEN)
    expect(traceEcrivable(NOUVEAU.length)).toBe(true)
    expect(endpointInscrit()).toBe(ANCIEN)
  })

  it('un essai interrompu avant de remettre ne se lit pas comme une trace', () => {
    memoire.set(CLE_INSCRIT, '    ')
    expect(endpointInscrit()).toBeUndefined()
  })
})

describe('push inutilisable', () => {
  it.each([
    ['sans `pushManager`', {}],
    [
      'dont `getSubscription` rejette',
      { pushManager: { getSubscription: async () => Promise.reject(new Error('navigateur')) } },
    ],
  ])('navigateur %s : les retraits sont rejoués', async (_, sw) => {
    memoire.set(CLE_RETRAIT, JSON.stringify([NOUVEAU]))
    vi.stubGlobal('navigator', {
      onLine: true,
      serviceWorker: { getRegistration: async () => sw },
    })
    await expect(synchroniserRetards(foyer, 'fr', rentree)).resolves.toBe(false)
    expect(envois()).toEqual([{ chemin: '/desabonner', corps: { endpoint: NOUVEAU } }])
  })
})

it('sans `pushManager` et sans rien à défaire, l’ouverture n’a rien à retenter', async () => {
  vi.stubGlobal('navigator', {
    onLine: true,
    serviceWorker: { getRegistration: async () => ({}) },
  })
  expect(await synchroniserRetards(foyer, 'fr', rentree)).toBe(true)
  expect(fetchSimule).not.toHaveBeenCalled()
})

describe('geste explicite sans abonnement dans le navigateur', () => {
  const sansAbonnement = () => navigateurAbonne(null)
  const gestes = [
    ['« Tout effacer »', () => toutEffacer()],
    [
      '« Désactiver »',
      () =>
        desactiverAbonnement({
          pushManager: { getSubscription: async () => null },
        } as unknown as ServiceWorkerRegistration),
    ],
  ] as const

  it.each(gestes)('%s retire les lignes connues', async (_, geste) => {
    await consenti()
    memoire.set(CLE_INSCRIT, NOUVEAU)
    sansAbonnement()
    fetchSimule.mockClear()
    await geste()
    expect(envois().map((e) => [e.chemin, e.corps.endpoint]).sort()).toEqual([
      ['/desabonner', ANCIEN],
      ['/desabonner', NOUVEAU],
    ])
    expect(memoire.has(CLE_RETRAIT)).toBe(false)
    expect(memoire.has(CLE_RETARDS_PERDU)).toBe(false)
  })

  it.each(gestes)('%s hors ligne : le retrait reste noté, rien de « perdu »', async (_, geste) => {
    await consenti()
    sansAbonnement()
    horsLigne()
    await geste()
    expect(memoire.get(CLE_RETRAIT)).toBe(JSON.stringify([ANCIEN]))
    expect(memoire.has(CLE_RETARDS_PERDU)).toBe(false)
  })

  it('« Désactiver » : ligne de la liste inconnue, la perte reste dite', async () => {
    memoire.set(CLE_RETARDS_ACTIF, 'true')
    memoire.set(CLE_INSCRIT, ANCIEN)
    sansAbonnement()
    await gestes[1][1]()
    expect(memoire.has(CLE_RETARDS_PERDU)).toBe(true)
    expect(envois()).toEqual([{ chemin: '/desabonner', corps: { endpoint: ANCIEN } }])
  })

  it('« Désactiver » : retrait ni noté ni confirmé, la perte est dite', async () => {
    await consenti()
    sansAbonnement()
    horsLigne()
    vi.spyOn(localStorage, 'setItem').mockImplementation((c, v) => {
      if (c === CLE_RETRAIT) throw new Error('QuotaExceededError')
      memoire.set(c, v)
    })
    await gestes[1][1]()
    expect(memoire.has(CLE_RETARDS_PERDU)).toBe(true)
  })
})
