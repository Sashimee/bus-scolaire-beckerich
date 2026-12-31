/**
 * La notification d'une perturbation reste due tant qu'elle n'est pas partie (#133),
 * contre la vraie application Hono et une vraie base. L'horloge est injectée.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import postgres from 'postgres'

const SCHEMA = 'essai_dues'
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
