/**
 * La publication et son journal (#118), puis le plafond par compte (#119), contre la
 * vraie application Hono et une vraie base.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import postgres from 'postgres'
import { VERSION_PLAN_EMBARQUE } from './publiques.ts'
import planCampus from '../../../src/data/plan-2026-2027-campus.json'

const SCHEMA = 'essai_edition'
const avecBase = Boolean(process.env.DATABASE_URL_TEST)

let app: { request: (...a: any[]) => Promise<Response> }
let db: postgres.Sql
let stock: typeof import('../stockage/abonnements.ts')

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
  process.env.VAPID_JWK = JSON.stringify(await crypto.subtle.exportKey('jwk', paire.privateKey))
  process.env.CONTACT_VAPID = 'mailto:essai@example.org'
  process.env.BASE_API = '/api'

  const client = await import('../stockage/client.ts')
  await client.migrer()
  db = client.base()
  await db.unsafe(`
    create function refuser_journal() returns trigger language plpgsql as
    $$ begin raise exception 'journal en panne'; end $$
  `)
  stock = await import('../stockage/abonnements.ts')
  app = (await import('../index.ts')).creerApplication(() => new Date('2027-01-11T06:00:00Z')) as never
}, 30_000)

afterAll(async () => {
  if (!avecBase || !db) return
  await db.unsafe(`drop schema if exists ${SCHEMA} cascade`)
  await (await import('../stockage/client.ts')).fermerBase()
})

beforeEach(async () => {
  if (!avecBase) return
  vi.restoreAllMocks()
  await db`drop trigger if exists panne on journal`
  await db`truncate utilisateur, debit, journal, document, correction_arret, perturbation, abonnement`
})

const journalEnPanne = () =>
  db`create trigger panne before insert on journal for each row execute function refuser_journal()`

const requete = (methode: string, chemin: string, corps?: unknown, jeton?: string) =>
  app.request(`/api${chemin}`, {
    method: methode,
    headers: {
      'Content-Type': 'application/json',
      ...(jeton ? { Authorization: `Bearer ${jeton}` } : {}),
    },
    body: corps === undefined ? undefined : JSON.stringify(corps),
  })

async function agent(courriel = 'agent@ville.lu') {
  const { creerUtilisateur } = await import('../stockage/utilisateurs.ts')
  const { hacherMotDePasse } = await import('../comptes/argon.ts')
  await creerUtilisateur({
    courriel,
    motDePasseHash: await hacherMotDePasse('motdepasse-solide'),
    nom: 'Agent Test',
    capacites: ['credits', 'arrets', 'perturbations', 'horaires', 'traductions'],
    courrielVerifie: true,
  })
  const rep = await requete('POST', '/comptes/connexion', {
    courriel,
    motDePasse: 'motdepasse-solide',
  })
  return ((await rep.json()) as { jeton: string }).jeton
}

async function abonner() {
  const paire = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, [
    'deriveBits',
  ])
  const b64 = (o: ArrayBuffer | Uint8Array) => Buffer.from(o as Uint8Array).toString('base64url')
  await stock.enregistrer(
    'https://push.example/a',
    {
      p256dh: b64(await crypto.subtle.exportKey('raw', paire.publicKey)),
      auth: b64(crypto.getRandomValues(new Uint8Array(16))),
    },
    'tout',
  )
}

const espionnerPush = () =>
  vi.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response('', { status: 201 }))

const perturbation = (id: string) => ({
  perturbation: {
    id,
    type: 'message',
    gravite: 'alerte',
    du: '2027-01-11',
    au: '2027-01-11',
    message: { fr: 'Route fermée.' },
  },
})

interface Publication {
  nom: string
  methode: string
  chemin: string
  corps?: unknown
}

const PUBLICATIONS: Publication[] = [
  {
    nom: 'crédits',
    methode: 'POST',
    chemin: '/edition/credits',
    corps: { credits: { developpement: [{ nom: 'Nouvelle' }], remerciements: [] } },
  },
  {
    nom: 'correction d’arrêt',
    methode: 'POST',
    chemin: '/edition/corrections',
    corps: { correction: { arret: 'nouvel-arret', coord: [49.73, 5.88] } },
  },
  { nom: 'retrait de correction', methode: 'DELETE', chemin: '/edition/corrections/ancien-arret' },
  {
    nom: 'perturbation',
    methode: 'POST',
    chemin: '/edition/perturbations',
    corps: perturbation('nouvelle'),
  },
  { nom: 'retrait de perturbation', methode: 'DELETE', chemin: '/edition/perturbations/ancienne' },
  {
    nom: 'horaires',
    methode: 'POST',
    chemin: '/edition/horaires',
    corps: { plan: planCampus, versionBase: 'embarque' },
  },
  {
    nom: 'traductions',
    methode: 'POST',
    chemin: '/edition/traductions',
    corps: { langue: 'de', modifications: { 'commun.chargement': 'Lädt…' } },
  },
]

async function semer() {
  const { enregistrerCorrection, enregistrerPerturbation } = await import(
    '../stockage/publications.ts'
  )
  await enregistrerCorrection('ancien-arret', { arret: 'ancien-arret' })
  await enregistrerPerturbation('ancienne', { id: 'ancienne' })
}

const publie = async () => ({
  documents: await db`select nom, contenu, version from document order by nom`,
  corrections: await db`select arret, donnees from correction_arret order by arret`,
  perturbations: await db`select id, donnees from perturbation order by id`,
})

const executer = (p: Publication, jeton: string) => requete(p.methode, p.chemin, p.corps, jeton)

describe.skipIf(!avecBase)('publication et journal', () => {
  it.each(PUBLICATIONS)('$nom : sans journal, rien n’est publié ni envoyé', async (p) => {
    const jeton = await agent()
    await semer()
    await abonner()
    const push = espionnerPush()
    vi.spyOn(console, 'log').mockImplementation(() => {})
    const avant = await publie()
    await journalEnPanne()

    const rep = await executer(p, jeton)

    expect(rep.status).toBe(500)
    expect(await publie()).toEqual(avant)
    expect(push).not.toHaveBeenCalled()
  })

  it.each(PUBLICATIONS)('$nom : publiée, avec sa ligne de journal', async (p) => {
    const jeton = await agent()
    await semer()
    espionnerPush()
    const avant = await publie()

    const rep = await executer(p, jeton)

    expect(rep.status).toBe(200)
    expect(await publie()).not.toEqual(avant)
    expect(await db`select qui from journal`).toEqual([{ qui: 'Agent Test' }])
  })

  it('la perturbation journalisée est notifiée', async () => {
    const jeton = await agent()
    await abonner()
    const push = espionnerPush()
    const rep = await requete('POST', '/edition/perturbations', perturbation('p1'), jeton)
    expect(await rep.json()).toMatchObject({ ok: true, total: 1, notifiee: true })
    expect(push).toHaveBeenCalledTimes(1)
  })
})

describe.skipIf(!avecBase)('plafond de publication par compte', () => {
  const PLAFOND = 300
  const credits = PUBLICATIONS[0]

  it('refuse au-delà, sur toutes les routes, sans rien publier ni envoyer', async () => {
    const jeton = await agent()
    await semer()
    await abonner()
    const push = espionnerPush()
    for (let i = 0; i < PLAFOND; i++) {
      expect((await executer(credits, jeton)).status).toBe(200)
    }
    const avant = await publie()

    for (const p of PUBLICATIONS) {
      const rep = await executer(p, jeton)
      expect(rep.status, p.nom).toBe(429)
      expect(await rep.json()).toEqual({ erreur: 'trop-de-publications', minutes: 15 })
    }
    expect(await publie()).toEqual(avant)
    expect(push).not.toHaveBeenCalled()
    expect((await requete('GET', '/edition/journal', undefined, jeton)).status).toBe(200)
  }, 60_000)

  it('compte par compte, et la fenêtre passée rouvre', async () => {
    const premier = await agent()
    const second = await agent('autre@ville.lu')
    for (let i = 0; i <= PLAFOND; i++) await executer(credits, premier)

    expect((await executer(credits, premier)).status).toBe(429)
    expect((await executer(credits, second)).status).toBe(200)

    await db`update debit set fenetre_fin = now() - interval '1 second'`
    expect((await executer(credits, premier)).status).toBe(200)
  }, 60_000)
})

describe.skipIf(!avecBase)('résumé d’une publication d’horaires', () => {
  it.each([
    ['portant un caractère nul', 'a\u0000b'],
    ['qui n’est pas un texte', { a: 1 }],
  ])('refuse en 400 un résumé %s, sans rien publier', async (_, resume) => {
    const corps = { plan: planCampus, versionBase: VERSION_PLAN_EMBARQUE, resume }
    const rep = await requete('POST', '/edition/horaires', corps, await agent())
    expect(rep.status).toBe(400)
    expect(await rep.json()).toEqual({ erreur: 'charge-invalide', motifs: ['resume'] })
    expect(await db`select 1 from document`).toHaveLength(0)
  })
})

describe.skipIf(!avecBase)('retrait d’un identifiant contenant « % »', () => {
  it.each([
    ['perturbations', 'perturbation'],
    ['corrections', 'correction_arret'],
  ])('%s : retiré, sans erreur', async (chemin, table) => {
    const { enregistrerCorrection, enregistrerPerturbation } = await import(
      '../stockage/publications.ts'
    )
    await enregistrerPerturbation('100%sur', { id: '100%sur' })
    await enregistrerCorrection('100%sur', { arret: '100%sur' })

    const rep = await requete(
      'DELETE',
      `/edition/${chemin}/${encodeURIComponent('100%sur')}`,
      undefined,
      await agent(),
    )

    expect(rep.status).toBe(200)
    expect(await db`select 1 from ${db(table)}`).toHaveLength(0)
  })
})

describe.skipIf(!avecBase)('corps trop gros ou illisible', () => {
  const ROUTES = [
    ['credits', 64],
    ['corrections', 64],
    ['perturbations', 64],
    ['horaires', 512],
    ['traductions', 64],
  ] as const
  const json = 'application/json'

  it.each(ROUTES)('%s : refusé en 413 ou 400, sans rien écrire', async (chemin, ko) => {
    const jeton = await agent()
    await semer()
    await db`insert into document (nom, contenu, version) values ('credits', '{}', 'avant')`
    const avant = await publie()
    const envoyer = async (corps: string, type: string) => {
      const rep = await app.request(`/api/edition/${chemin}`, {
        method: 'POST',
        headers: { 'Content-Type': type, Authorization: `Bearer ${jeton}` },
        body: corps,
      })
      return [rep.status, ((await rep.json()) as { erreur: string }).erreur]
    }

    const gros = JSON.stringify({ bourrage: 'x'.repeat(ko * 1024) })
    expect(await envoyer(gros, json)).toEqual([413, 'corps-trop-gros'])
    for (const [corps, type] of [
      ['{"a":', json],
      ['{}', 'text/plain'],
    ]) {
      const [statut] = await envoyer(corps, type)
      expect(statut).toBe(400)
    }
    expect(await publie()).toEqual(avant)
    expect(await db`select 1 from journal`).toHaveLength(0)
  })
})
