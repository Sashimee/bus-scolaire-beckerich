/**
 * La notification d'une perturbation reste due tant qu'elle n'est pas partie (#133),
 * contre la vraie application Hono et une vraie base. L'horloge est injectée.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import postgres from 'postgres'

const SCHEMA = 'essai_dues'

/** La charge part chiffrée : on la relève avant. */
const charges = vi.hoisted(() => [] as string[])
vi.mock('./push.js', async (importOriginal) => {
  const reel = await importOriginal<typeof import('./push.js')>()
  return {
    ...reel,
    genererRequetePush: (o: { charge: string }) => {
      charges.push(o.charge)
      return reel.genererRequetePush(o as never)
    },
  }
})
const avecBase = Boolean(process.env.DATABASE_URL_TEST)

let app: { request: (...a: any[]) => Promise<Response> }
let db: postgres.Sql
let stock: typeof import('./stockage/abonnements.ts')
let dues: typeof import('./notifications-dues.ts')
let vapid: string
let jeton: string

const a = (heure: string, jour = '2027-01-11') => new Date(`${jour}T${heure}:00+01:00`)
let maintenant = a('07:00')

beforeAll(async () => {
  if (!avecBase) return
  const brut = postgres(process.env.DATABASE_URL_TEST!, { onnotice: () => {} })
  await brut.unsafe(`drop schema if exists ${SCHEMA} cascade`)
  await brut.unsafe(`create schema ${SCHEMA}`)
  await brut.end({ timeout: 5 })

  const url = new URL(process.env.DATABASE_URL_TEST!)
  url.searchParams.set('options', `-c search_path=${SCHEMA}`)
  process.env.DATABASE_URL = url.href
  process.env.SECRET_SESSION = 'secret-de-test-assez-long-pour-hmac'
  const paire = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, [
    'sign',
    'verify',
  ])
  vapid = JSON.stringify(await crypto.subtle.exportKey('jwk', paire.privateKey))
  process.env.CONTACT_VAPID = 'mailto:essai@example.org'
  process.env.BASE_API = '/api'

  const client = await import('./stockage/client.ts')
  await client.migrer()
  db = client.base()
  stock = await import('./stockage/abonnements.ts')
  dues = await import('./notifications-dues.ts')
  app = (await import('./index.ts')).creerApplication(() => maintenant) as never

  const { creerUtilisateur } = await import('./stockage/utilisateurs.ts')
  const { hacherMotDePasse } = await import('./comptes/argon.ts')
  await creerUtilisateur({
    courriel: 'agent@ville.lu',
    motDePasseHash: await hacherMotDePasse('motdepasse-solide'),
    nom: 'Agent Test',
    capacites: ['perturbations', 'horaires'],
    courrielVerifie: true,
  })
  const rep = await requete('POST', '/comptes/connexion', {
    courriel: 'agent@ville.lu',
    motDePasse: 'motdepasse-solide',
  })
  jeton = ((await rep.json()) as { jeton: string }).jeton
}, 30_000)

afterAll(async () => {
  if (!avecBase || !db) return
  await db.unsafe(`drop schema if exists ${SCHEMA} cascade`)
  await (await import('./stockage/client.ts')).fermerBase()
})

beforeEach(async () => {
  if (!avecBase) return
  vi.restoreAllMocks()
  vi.spyOn(console, 'log').mockImplementation(() => {})
  maintenant = a('07:00')
  charges.length = 0
  process.env.VAPID_JWK = vapid
  await db`truncate debit, journal, document, perturbation, abonnement, ephemere`
})

function requete(methode: string, chemin: string, corps?: unknown) {
  return app.request(`/api${chemin}`, {
    method: methode,
    headers: {
      'Content-Type': 'application/json',
      ...(jeton ? { Authorization: `Bearer ${jeton}` } : {}),
    },
    body: corps === undefined ? undefined : JSON.stringify(corps),
  })
}

const perturbation = {
  id: 'p1',
  type: 'annulation',
  gravite: 'alerte',
  du: '2027-01-11',
  au: '2027-01-11',
  message: { fr: 'Le bus de 07:25 ne circule pas.' },
}

const publier = async () => {
  const rep = await requete('POST', '/edition/perturbations', { perturbation })
  expect(rep.status).toBe(200)
  return (await rep.json()) as { notifiee: boolean }
}

async function abonner(nombre = 1) {
  const paire = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, [
    'deriveBits',
  ])
  const b64 = (o: ArrayBuffer | Uint8Array) => Buffer.from(o as Uint8Array).toString('base64url')
  const cles = {
    p256dh: b64(await crypto.subtle.exportKey('raw', paire.publicKey)),
    auth: b64(crypto.getRandomValues(new Uint8Array(16))),
  }
  for (let i = 0; i < nombre; i++) {
    await stock.enregistrer(`https://push.example/${i}`, cles, 'tout')
  }
}

function espionnerPush() {
  const appels: string[] = []
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (entree) => {
    appels.push(String(entree))
    return new Response('', { status: 201 })
  })
  return appels
}

/** La base se dérobe entre la validation de la publication et l'envoi. */
async function publierSansPouvoirEnvoyer() {
  await db`alter table abonnement rename to abonnement_coupe`
  try {
    await publier()
  } finally {
    await db`alter table abonnement_coupe rename to abonnement`
  }
}

describe.skipIf(!avecBase)('notification due', () => {
  it('part à la republication si la première tentative a échoué, et une seule fois', async () => {
    await abonner()
    const push = espionnerPush()
    await publierSansPouvoirEnvoyer()
    expect(push).toEqual([])

    expect((await publier()).notifiee).toBe(true)
    expect((await publier()).notifiee).toBe(false)
    expect(push).toHaveLength(1)
  })

  it('part à la reprise, et une seule fois', async () => {
    await abonner()
    const push = espionnerPush()
    await publierSansPouvoirEnvoyer()

    await dues.reprendreNotifications(maintenant)
    await dues.reprendreNotifications(maintenant)
    expect((await publier()).notifiee).toBe(false)
    expect(push).toHaveLength(1)
  })

  it('ne redit rien après un envoi réussi', async () => {
    await abonner()
    const push = espionnerPush()
    await publier()
    await dues.reprendreNotifications(maintenant)
    expect(push).toHaveLength(1)
  })

  it('n’annonce pas ce qui était en base avant la mise à jour', async () => {
    await abonner()
    const push = espionnerPush()
    await db`insert into perturbation (id, donnees) values ('p1', ${db.json(perturbation)})`

    await dues.reprendreNotifications(maintenant)
    expect((await publier()).notifiee).toBe(false)
    expect(push).toEqual([])
  })

  it.each([
    ['retirée', () => requete('DELETE', '/edition/perturbations/p1'), a('07:00')],
    // Un serveur revenu en arrière retire la perturbation sans connaître la ligne « due ».
    ['retirée par l’ancien serveur', () => db`delete from perturbation`, a('07:00')],
    ['terminée la veille', async () => {}, a('07:00', '2027-01-12')],
  ])('n’annonce rien pour une perturbation %s', async (_, avant, instant) => {
    await abonner()
    const push = espionnerPush()
    await publierSansPouvoirEnvoyer()
    await avant()

    await dues.reprendreNotifications(instant)
    await dues.reprendreNotifications(maintenant)
    expect(push).toEqual([])
  })

  it('n’annonce rien une fois la journée du bus finie, ni à la publication ni après', async () => {
    await abonner()
    const push = espionnerPush()
    maintenant = a('21:00')

    expect((await publier()).notifiee).toBe(false)
    await dues.reprendreNotifications(a('07:00', '2027-01-12'))
    expect(push).toEqual([])
  })

  it('l’arrêt attend une reprise entière, d’une perturbation à la suivante', async () => {
    await abonner()
    const push = espionnerPush()
    await publierSansPouvoirEnvoyer()
    await db`insert into perturbation (id, donnees) values ('p2', ${db.json({ ...perturbation, id: 'p2' })})`
    await db.begin((tx) => dues.marquerDue('p2', tx as never))

    const reprise = dues.reprendreNotifications(maintenant)
    await dues.attendreNotifications()
    expect(push).toHaveLength(2)
    await reprise
  })

  it('deux envois simultanés ne servent jamais deux fois le même appareil', async () => {
    await abonner(45)
    const push = espionnerPush()
    await publierSansPouvoirEnvoyer()

    // Les deux sont retenus sur les abonnements, chacun ayant vu la marque : sans ce
    // verrou, le premier a souvent fini avant que le second ne commence.
    let ensemble!: Promise<unknown>
    await db.begin(async (tx) => {
      await tx`lock table abonnement in access exclusive mode`
      ensemble = Promise.all([
        dues.reprendreNotifications(maintenant),
        dues.reprendreNotifications(maintenant),
      ])
      await vi.waitFor(async () => {
        const [{ n }] = await db`
          select count(*)::int as n from pg_locks
          where not granted and relation = 'abonnement'::regclass
        `
        expect(n).toBe(2)
      })
    })
    await ensemble
    expect(push).toHaveLength(45)
    expect(new Set(push).size).toBe(45)
  })

  it('une clé VAPID absente ne consomme aucun destinataire', async () => {
    await abonner(45)
    const push = espionnerPush()
    delete process.env.VAPID_JWK
    await publier()
    await dues.reprendreNotifications(maintenant).catch(() => {})
    process.env.VAPID_JWK = vapid

    await dues.reprendreNotifications(maintenant)
    expect(new Set(push).size).toBe(45)
  })
})

describe.skipIf(!avecBase)('reprise au démarrage', () => {
  it('envoie ce qui était dû sans attendre le premier tour de minuterie', async () => {
    const { demarrerPlanificateur } = await import('./planificateur.ts')
    await abonner()
    const push = espionnerPush()
    await publierSansPouvoirEnvoyer()

    const arreter = demarrerPlanificateur(() => maintenant)
    try {
      await vi.waitFor(() => expect(push).toHaveLength(1))
      await dues.attendreNotifications()
    } finally {
      arreter()
    }
  })

  it('attend le matin plutôt que de réveiller quelqu’un', async () => {
    await abonner()
    const push = espionnerPush()
    await publierSansPouvoirEnvoyer()

    await dues.reprendreNotifications(a('03:00'))
    expect(push).toEqual([])
    await dues.reprendreNotifications(a('06:00'))
    expect(push).toHaveLength(1)
  })
})

const marques = () => db`select cle from ephemere where cle like 'envoi-du:%'`

async function attendreVerrou(table: string, nombre = 1) {
  await vi.waitFor(async () => {
    const [{ n }] = await db`
      select count(*)::int as n from pg_locks
      where not granted and relation = ${table}::regclass
    `
    expect(n).toBe(nombre)
  })
}

describe.skipIf(!avecBase)('après l’audit', () => {
  it('une correction publiée pendant une reprise part avec le nouveau texte', async () => {
    await abonner()
    espionnerPush()
    await publierSansPouvoirEnvoyer()
    const corrigee = { ...perturbation, message: { fr: 'Correction : le bus circule.' } }

    let reprise!: Promise<void>
    await db.begin(async (tx) => {
      await tx`lock table abonnement in access exclusive mode`
      reprise = dues.reprendreNotifications(maintenant)
      await attendreVerrou('abonnement')
      await db`update perturbation set donnees = ${db.json(corrigee)} where id = 'p1'`
    })
    await reprise

    expect(charges.map((c) => JSON.parse(c).corps)).toEqual(['Correction : le bus circule.'])
  })

  it('une relecture en échec après la prise rend la marque', async () => {
    await abonner()
    const push = espionnerPush()
    await publierSansPouvoirEnvoyer()

    await db`alter table perturbation rename to perturbation_coupee`
    try {
      await dues.reprendreNotifications(maintenant)
    } finally {
      await db`alter table perturbation_coupee rename to perturbation`
    }
    expect(await marques()).toHaveLength(1)
    await dues.reprendreNotifications(maintenant)
    expect(push).toHaveLength(1)
  })

  it('écrit le bilan de l’envoi, sans adresse d’appareil', async () => {
    await abonner(2)
    espionnerPush()
    await publierSansPouvoirEnvoyer()
    const lignes = vi.mocked(console.log)
    lignes.mockClear()

    await dues.reprendreNotifications(maintenant)

    expect(lignes.mock.calls).toEqual([
      ['notification perturbation p1 : 2 envoyée(s), 0 échec(s), 0 purgée(s), sur 2'],
    ])
  })

  it('sans DATABASE_URL, la reprise ne tente rien', async () => {
    await abonner()
    const push = espionnerPush()
    await publierSansPouvoirEnvoyer()

    vi.stubEnv('DATABASE_URL', '')
    try {
      await dues.reprendreNotifications(maintenant)
    } finally {
      vi.unstubAllEnvs()
    }
    expect(push).toEqual([])
  })

  it('une clé illisible est signalée une fois, sans rien de sa valeur', async () => {
    await abonner()
    await publierSansPouvoirEnvoyer()
    await db`insert into perturbation (id, donnees) values ('p2', ${db.json({ ...perturbation, id: 'p2' })})`
    await db.begin((tx) => dues.marquerDue('p2', tx as never))
    process.env.VAPID_JWK = 'SECRETSECRETSECRET'
    const lignes = vi.mocked(console.log)
    lignes.mockClear()

    await dues.reprendreNotifications(maintenant)
    await dues.reprendreNotifications(maintenant)

    expect(lignes.mock.calls).toHaveLength(1)
    expect(String(lignes.mock.calls)).toContain('VAPID_JWK illisible')
    expect(String(lignes.mock.calls)).not.toContain('SECRET')
    const rep = await requete('POST', '/edition/perturbations', {
      perturbation: { ...perturbation, id: 'p3' },
    })
    expect(await rep.text()).not.toContain('SECRET')
    expect(await marques()).toHaveLength(3)
  })

  it('la reprise s’arrête à 21 h, même pour une perturbation encore à venir', async () => {
    await abonner()
    const push = espionnerPush()
    const longue = { ...perturbation, au: '2027-01-12' }
    await db`alter table abonnement rename to abonnement_coupe`
    await requete('POST', '/edition/perturbations', { perturbation: longue })
    await db`alter table abonnement_coupe rename to abonnement`

    await dues.reprendreNotifications(a('21:00'))
    expect(push).toEqual([])
    await dues.reprendreNotifications(a('20:59'))
    expect(push).toHaveLength(1)
  })

  it('la minuterie reprend ce qui devient dû après le démarrage', async () => {
    const { demarrerPlanificateur } = await import('./planificateur.ts')
    await abonner()
    const push = espionnerPush()
    // Dix heures : aucun créneau de rappel dans la minute qu'on fait passer.
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'], now: a('10:00') })
    const arreter = demarrerPlanificateur(() => maintenant)
    try {
      await dues.attendreNotifications()
      await db.begin(async (tx) => {
        // Pas une alerte : les rappels, que la même minuterie lance, l'enverraient aussi.
        const info = { ...perturbation, gravite: 'attention' }
        await tx`insert into perturbation (id, donnees) values ('p1', ${db.json(info)})`
        await dues.marquerDue('p1', tx as never)
      })
      expect(push).toEqual([])

      vi.advanceTimersByTime(60_000)
      await dues.attendreNotifications()
      expect(push).toHaveLength(1)
    } finally {
      arreter()
      vi.useRealTimers()
    }
  })

  it.each(['journal', 'ephemere'])(
    'la marque et la publication tombent ensemble quand « %s » est en panne',
    async (table) => {
      await db`alter table ${db(table)} rename to en_panne`
      try {
        const rep = await requete('POST', '/edition/perturbations', { perturbation })
        expect(rep.status).toBe(500)
      } finally {
        await db`alter table en_panne rename to ${db(table)}`
      }
      expect(await db`select 1 from perturbation`).toHaveLength(0)
      expect(await marques()).toHaveLength(0)
    },
  )
})
