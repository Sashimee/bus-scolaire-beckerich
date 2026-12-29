/**
 * Les retards signalés, contre la vraie application Hono et une vraie base, sur le plan
 * campus 2027. L'horloge est injectée : aucune fenêtre n'est attendue.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import postgres from 'postgres'
import planCampus from '../../../src/data/plan-2026-2027-campus.json'

const SCHEMA = 'essai_retards'
const SECRET = 'secret-de-test-assez-long-pour-hmac'
const avecBase = Boolean(process.env.DATABASE_URL_TEST)

let app: { request: (...a: any[]) => Promise<Response> }
let db: postgres.Sql
let stock: typeof import('../stockage/abonnements.ts')
let attendreEnvois: () => Promise<void>
let empreinte: (t: string) => Promise<string>

/** Le lundi 11 janvier 2027 à l'heure de Luxembourg (UTC+1). */
const lundi = (heure: string) => new Date(`2027-01-11T${heure}:00+01:00`)
let maintenant = lundi('07:41')

async function vapidJetable(): Promise<string> {
  const paire = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, [
    'sign',
    'verify',
  ])
  return JSON.stringify(await crypto.subtle.exportKey('jwk', paire.privateKey))
}

async function clesAbonne() {
  const paire = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, [
    'deriveBits',
  ])
  const brut = new Uint8Array(await crypto.subtle.exportKey('raw', paire.publicKey))
  const b64 = (o: Uint8Array) => Buffer.from(o).toString('base64url')
  return { p256dh: b64(brut), auth: b64(crypto.getRandomValues(new Uint8Array(16))) }
}

beforeAll(async () => {
  if (!avecBase) return
  const brut = postgres(process.env.DATABASE_URL_TEST!, { onnotice: () => {} })
  await brut.unsafe(`drop schema if exists ${SCHEMA} cascade`)
  await brut.unsafe(`create schema ${SCHEMA}`)
  await brut.end({ timeout: 5 })

  const url = new URL(process.env.DATABASE_URL_TEST!)
  url.searchParams.set('options', `-c search_path=${SCHEMA}`)
  process.env.DATABASE_URL = url.href
  process.env.SECRET_SESSION = SECRET
  process.env.VAPID_JWK = await vapidJetable()
  process.env.CONTACT_VAPID = 'mailto:essai@example.org'
  process.env.BASE_API = '/api'

  const client = await import('../stockage/client.ts')
  await client.migrer()
  db = client.base()
  stock = await import('../stockage/abonnements.ts')
  attendreEnvois = (await import('../envois-retards.ts')).attendreEnvoisRetards
  empreinte = (await import('../crypto.ts')).empreinte
  app = (await import('../index.ts')).creerApplication(() => maintenant) as never
}, 30_000)

afterAll(async () => {
  if (!avecBase || !db) return
  await db.unsafe(`drop schema if exists ${SCHEMA} cascade`)
  await (await import('../stockage/client.ts')).fermerBase()
})

beforeEach(async () => {
  if (!avecBase) return
  await attendreEnvois()
  vi.restoreAllMocks()
  maintenant = lundi('07:41')
  await db`truncate abonnement, ephemere, debit, journal, document, perturbation, signalement_retard, utilisateur`
})

const url = (nom: string) => `https://push.example/${nom}`

async function inscrire(nom: string, bus = ['bus-1'], { jeune = false, preference = 'tout' } = {}) {
  await stock.enregistrer(url(nom), await clesAbonne(), preference, undefined, bus)
  const creeLe = new Date(lundi('07:00').getTime() - (jeune ? 1 : 48) * 3_600_000)
  await db`update abonnement set cree_le = ${creeLe} where endpoint = ${url(nom)}`
}

const requete = (
  methode: string,
  chemin: string,
  corps?: unknown,
  entetes: Record<string, string> = {},
) =>
  app.request(`/api${chemin}`, {
    method: methode,
    headers: { 'Content-Type': 'application/json', ...entetes },
    body: corps === undefined ? undefined : JSON.stringify(corps),
  })

let adresse = 0
const signaler = (nom: string, service = 'aller-1-matin', minutes = 10, ip?: string) =>
  requete(
    'POST',
    '/retards',
    { endpoint: url(nom), service, minutes },
    { 'X-Forwarded-For': ip ?? `198.51.${Math.floor(++adresse / 250)}.${adresse % 250}` },
  )

const lireRetards = async (requeteur = '') =>
  ((await (await requete('GET', `/retards${requeteur}`)).json()) as any).retards

const signalements = () => db`select * from signalement_retard order by service`

function espionnerPush(statut: number | (() => never) = 201) {
  const appels: { url: string; ttl: string }[] = []
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (entree: any, init: any) => {
    appels.push({ url: String(entree), ttl: init.headers.TTL })
    if (typeof statut === 'function') statut()
    return new Response('', { status: statut as number })
  })
  return appels
}

async function agent(capacites: string[]) {
  const { creerUtilisateur } = await import('../stockage/utilisateurs.ts')
  const { hacherMotDePasse } = await import('../comptes/argon.ts')
  await creerUtilisateur({
    courriel: 'agent@ville.lu',
    motDePasseHash: await hacherMotDePasse('motdepasse-solide'),
    nom: 'Agent Test',
    capacites: capacites as never,
    courrielVerifie: true,
  })
  const rep = await requete(
    'POST',
    '/comptes/connexion',
    { courriel: 'agent@ville.lu', motDePasse: 'motdepasse-solide' },
    { 'X-Forwarded-For': '203.0.113.9' },
  )
  return { Authorization: `Bearer ${((await rep.json()) as any).jeton}` }
}

describe.skipIf(!avecBase)('signaler un retard', () => {
  it('compte un abonnement inscrit sur le bus, dans la fenêtre', async () => {
    await inscrire('a')
    const rep = await signaler('a')
    expect(rep.status).toBe(202)
    expect(await rep.json()).toEqual({ recu: true })
    const [s] = await signalements()
    expect(s).toMatchObject({ service: 'aller-1-matin', minutes: 10, voix: 1 })
    // Dernier passage 07:50, plus 45 minutes.
    expect(s.expire_le).toEqual(lundi('08:35'))
  })

  it('répond pareil, sans rien écrire, à tout ce qui ne compte pas', async () => {
    await inscrire('a')
    await inscrire('autre-bus', ['bus-2'])
    await inscrire('bus3', ['bus-3'])
    const essais: [string, () => Promise<Response>][] = [
      ['abonnement inconnu', () => signaler('inconnu')],
      ['bus non coché', () => signaler('autre-bus')],
      ['service inconnu', () => signaler('a', 'aller-9-matin')],
      ['heure de fin non publiée', () => signaler('bus3', 'aller-3-matin')],
      [
        'week-end',
        () => ((maintenant = new Date('2027-01-09T07:41:00+01:00')), signaler('a')),
      ],
      ['vacances', () => ((maintenant = new Date('2027-02-08T07:41:00+01:00')), signaler('a'))],
      [
        'jour sans ce service',
        () => (
          (maintenant = new Date('2027-01-12T13:30:00+01:00')),
          signaler('a', 'aller-1-apres-midi')
        ),
      ],
    ]
    for (const [nom, essai] of essais) {
      maintenant = lundi('07:41')
      const rep = await essai()
      expect(rep.status, nom).toBe(202)
      expect(await rep.json(), nom).toEqual({ recu: true })
    }
    expect(await signalements()).toHaveLength(0)
    expect(await db`select 1 from ephemere`).toHaveLength(0)
  })

  it('ouvre 5 minutes avant le premier passage et ferme 45 minutes après le dernier', async () => {
    await inscrire('a')
    for (const [heure, attendu] of [['07:19', 0], ['08:35', 0], ['07:20', 1], ['08:34', 1]] as const) {
      await db`truncate signalement_retard, ephemere, debit`
      maintenant = lundi(heure)
      await signaler('a')
      expect(await signalements(), heure).toHaveLength(attendu)
    }
  })

  it('se ferme quand la commune annule ou déplace ce service, pas quand elle annonce un retard', async () => {
    await inscrire('a')
    const perturbation = (type: string, service: string) =>
      db`insert into perturbation (id, donnees) values (${`${type}-${service}`}, ${db.json({
        type,
        service,
        du: '2027-01-11',
        au: '2027-01-11',
      })})`
    await perturbation('retard', 'aller-1-matin')
    await perturbation('annulation', 'aller-2-matin')
    await signaler('a')
    expect(await signalements()).toHaveLength(1)

    for (const type of ['annulation', 'arret-deplace']) {
      await db`truncate signalement_retard, ephemere, debit, perturbation`
      await perturbation(type, 'aller-1-matin')
      expect((await signaler('a')).status, type).toBe(202)
      expect(await signalements(), type).toHaveLength(0)
    }
  })

  it('confirme au lieu de dupliquer, et ne prête pas deux voix au même abonnement', async () => {
    await inscrire('a')
    await inscrire('b')
    espionnerPush()
    await signaler('a', 'aller-1-matin', 10)
    maintenant = lundi('07:43')
    await signaler('a', 'aller-1-matin', 15)
    expect((await signalements())[0]).toMatchObject({ voix: 1, minutes: 15 })
    await signaler('b', 'aller-1-matin', 5)
    const [s] = await signalements()
    expect(s).toMatchObject({ voix: 2, minutes: 5 })
    expect(s.signale_le).toEqual(lundi('07:41'))
    expect(await signalements()).toHaveLength(1)
  })

  it('refuse un corps mal formé en 400', async () => {
    for (const corps of [
      {},
      { endpoint: url('a'), service: 'aller-1-matin', minutes: 12 },
      { endpoint: url('a'), service: 'a b%', minutes: 10 },
      { endpoint: '', service: 'aller-1-matin', minutes: 10 },
    ]) {
      expect((await requete('POST', '/retards', corps)).status, JSON.stringify(corps)).toBe(400)
    }
  })

  it('répond 503 sans secret pour saler l’empreinte d’adresse', async () => {
    delete process.env.SECRET_SESSION
    try {
      expect((await signaler('a')).status).toBe(503)
      expect(await db`select 1 from debit`).toHaveLength(0)
    } finally {
      process.env.SECRET_SESSION = SECRET
    }
  })
})

describe.skipIf(!avecBase)('plafonds', () => {
  const compteurs = async () => (await db`select ip_hash from debit`).map((l) => l.ip_hash as string)

  it('plafonne à 3 écritures par service, avant toute vérification', async () => {
    for (let i = 0; i < 3; i++) expect((await signaler('inconnu')).status).toBe(202)
    const rep = await signaler('inconnu')
    expect(rep.status).toBe(429)
    expect(await rep.json()).toEqual({ erreur: 'trop-de-signalements' })
    expect((await signaler('inconnu', 'aller-2-matin')).status).toBe(202)
  })

  it('plafonne à 6 écritures par jour tous services confondus', async () => {
    await inscrire('a')
    for (let i = 0; i < 6; i++) expect((await signaler('a', `service-${i}`)).status).toBe(202)
    expect((await signaler('a', 'service-7')).status).toBe(429)
    expect(await compteurs()).toContain(`retard-jour:${await empreinte(url('a'))}`)
  })

  it('plafonne à 20 écritures par heure et par adresse, avant de compter les endpoints', async () => {
    for (let i = 0; i < 20; i++) {
      expect((await signaler(`e${i}`, 'aller-1-matin', 10, '203.0.113.7')).status).toBe(202)
    }
    const avant = (await compteurs()).length
    expect((await signaler('e99', 'aller-1-matin', 10, '203.0.113.7')).status).toBe(429)
    expect(await compteurs()).toHaveLength(avant)
  })

  it('garde une empreinte d’adresse opaque et différente chaque jour', async () => {
    const cleIp = async () => (await compteurs()).filter((c) => !c.startsWith('retard-'))
    await signaler('a', 'aller-1-matin', 10, '203.0.113.7')
    const [premier] = await cleIp()
    expect(premier).toMatch(/^[0-9a-f]{64}$/)
    expect(premier).not.toBe(await empreinte('203.0.113.7'))
    maintenant = new Date('2027-01-12T07:41:00+01:00')
    await signaler('a', 'aller-1-matin', 10, '203.0.113.7')
    expect(await cleIp()).toHaveLength(2)
  })
})

describe.skipIf(!avecBase)('notifications de retard', () => {
  async function charges() {
    const envois = await import('../envois.ts')
    return vi.spyOn(envois, 'envoyer')
  }

  it('prévient les autres inscrits du bus, quelle que soit leur préférence', async () => {
    await inscrire('a')
    await inscrire('b', ['bus-1'], { preference: 'urgences' })
    await inscrire('c', ['bus-2'])
    await inscrire('d', [])
    const appels = espionnerPush()
    await signaler('a')
    await attendreEnvois()
    expect(appels.map((x) => x.url)).toEqual([url('b')])
    // Jusqu'à 08:35, soit 54 minutes après 07:41.
    expect(appels[0].ttl).toBe(String(54 * 60))
  })

  it('n’en envoie que deux par service, la seconde sur +10 minutes au moins', async () => {
    for (const n of ['a', 'b', 'c', 'd', 'temoin']) await inscrire(n)
    const appels = espionnerPush()
    await signaler('a', 'aller-1-matin', 5)
    await attendreEnvois()
    expect(appels).toHaveLength(4)

    await signaler('b', 'aller-1-matin', 10)
    await attendreEnvois()
    expect(appels).toHaveLength(4)

    await signaler('c', 'aller-1-matin', 15)
    await attendreEnvois()
    // Ceux qui ont une voix (a, b, c) n'ont plus rien à apprendre.
    expect(appels.slice(4).map((x) => x.url).sort()).toEqual([url('d'), url('temoin')])

    await signaler('d', 'aller-1-matin', 30)
    await attendreEnvois()
    expect(appels).toHaveLength(6)
    expect((await signalements())[0]).toMatchObject({ notifications: 2, minutes_notifiees: 15 })
  })

  it('montre le signalement d’un abonnement récent sans sonner, jusqu’à confirmation', async () => {
    await inscrire('neuf', ['bus-1'], { jeune: true })
    await inscrire('neuf2', ['bus-1'], { jeune: true })
    await inscrire('ancien')
    await inscrire('temoin')
    const appels = espionnerPush()
    await signaler('neuf')
    await signaler('neuf2')
    await attendreEnvois()
    expect(appels).toHaveLength(0)
    expect(await lireRetards()).toHaveLength(1)

    await signaler('ancien')
    await attendreEnvois()
    expect(appels.map((x) => x.url)).toEqual([url('temoin')])
  })

  it('porte les cinq langues, des champs structurés et un identifiant stable', async () => {
    await inscrire('a')
    await inscrire('b')
    espionnerPush()
    const envoyer = await charges()
    await signaler('a', 'aller-1-matin', 15)
    await attendreEnvois()
    const [charge] = envoyer.mock.calls[0]
    expect(charge).toMatchObject({
      id: 'retard-aller-1-matin-2027-01-11',
      titre: 'Aller — Bus 1, matin : environ 15 min de retard',
      corps: "Signalé par un parent à 07:41, non vérifié. Ce n'est pas une information du transporteur.",
      retard: { service: 'aller-1-matin', jour: '2027-01-11', minutes: 15, a: '07:41', annule: false },
    })
    expect(Object.keys(charge.textes!).sort()).toEqual(['de', 'en', 'fr', 'lb', 'pt'])
  })

  it('n’écrit ni endpoint, ni empreinte, ni hôte, ni adresse quand l’envoi échoue', async () => {
    const lignes: string[] = []
    const capter = () => {
      for (const niveau of ['log', 'info', 'warn', 'error', 'debug'] as const) {
        vi.spyOn(console, niveau).mockImplementation((...a: unknown[]) => {
          lignes.push(a.map(String).join(' '))
        })
      }
    }
    const casse = (url_: string): never => {
      throw new TypeError(`fetch failed ${url_}`)
    }

    for (const [statut, attendu] of [
      [404, '0 envois, 0 échecs, 1 purgés'],
      [500, '0 envois, 1 échecs, 0 purgés'],
      [() => casse(url('b')), '0 envois, 1 échecs, 0 purgés'],
      ['chiffrement', '0 envois, 1 échecs, 0 purgés'],
    ] as const) {
      await attendreEnvois()
      vi.restoreAllMocks()
      await db`truncate abonnement, ephemere, debit, signalement_retard`
      await inscrire('a')
      await inscrire('b')
      // Une clé d'abonné illisible fait échouer le chiffrement avant tout réseau.
      if (statut === 'chiffrement') await db`update abonnement set cles = '{}' where endpoint = ${url('b')}`
      espionnerPush(statut === 'chiffrement' ? 201 : statut)
      lignes.length = 0
      capter()
      await signaler('a', 'aller-1-matin', 10, '203.0.113.7')
      await attendreEnvois()

      expect(lignes).toEqual([`retard aller-1-matin 2027-01-11 : 10 min, ${attendu}`])
      for (const interdit of [
        'push.example',
        await empreinte(url('a')),
        await empreinte(url('b')),
        '203.0.113.7',
      ]) {
        expect(lignes.join('\n')).not.toContain(interdit)
      }
    }
  })
})

describe.skipIf(!avecBase)('retrait de l’inscription', () => {
  it.each([
    ['bus: []', async () => requete('POST', '/abonner', { endpoint: WNS, bus: [] })],
    ['désabonnement', async () => requete('POST', '/desabonner', { endpoint: WNS })],
  ])('efface les voix et les compteurs par service (%s)', async (_, retirer) => {
    await stock.enregistrer(WNS, await clesAbonne(), 'tout', undefined, ['bus-1'])
    await requete('POST', '/retards', { endpoint: WNS, service: 'aller-1-matin', minutes: 10 })
    expect(await db`select 1 from ephemere`).toHaveLength(1)

    expect((await retirer()).status).toBe(200)
    expect(await db`select 1 from ephemere`).toHaveLength(0)
    const restants = (await db`select ip_hash from debit`).map((l) => l.ip_hash as string)
    expect(restants.filter((c) => c.startsWith('retard-service:'))).toHaveLength(0)
    expect(restants).toContain(`retard-jour:${await empreinte(WNS)}`)
    // L'adresse reste comptée elle aussi.
    expect(restants).toHaveLength(2)
  })
})

const WNS = 'https://fcm.googleapis.com/fcm/send/retrait'

describe.skipIf(!avecBase)('lecture publique', () => {
  it('donne le même résultat à tous, à la minute, sans voix ni empreinte', async () => {
    await inscrire('a')
    await inscrire('b')
    espionnerPush()
    maintenant = new Date('2027-01-11T07:41:37+01:00')
    await signaler('a')
    const attendu = {
      service: 'aller-1-matin',
      minutes: 10,
      plusieurs: false,
      a: '07:41',
      statut: 'actif',
      expire_le: lundi('08:35').toISOString(),
    }
    expect(await lireRetards()).toEqual([attendu])
    expect(await lireRetards('?bus=bus-2&service=x')).toEqual([attendu])
    await signaler('b')
    expect(await lireRetards()).toEqual([{ ...attendu, plusieurs: true }])

    maintenant = lundi('08:35')
    expect(await lireRetards()).toEqual([])
  })
})

describe.skipIf(!avecBase)('la commune', () => {
  it('exige la capacité « perturbations »', async () => {
    const jeton = await agent(['horaires'])
    for (const [methode, chemin] of [
      ['GET', '/edition/retards'],
      ['DELETE', '/edition/retards/aller-1-matin'],
    ]) {
      expect((await requete(methode, chemin)).status, chemin).toBe(401)
      expect((await requete(methode, chemin, undefined, jeton)).status, chemin).toBe(403)
    }
  })

  it('retire : statut annulé, service fermé, correction à tous les inscrits, journal', async () => {
    for (const n of ['a', 'b', 'c']) await inscrire(n)
    const appels = espionnerPush()
    await signaler('a')
    await attendreEnvois()
    const jeton = await agent(['perturbations'])
    const envoyer = vi.spyOn(await import('../envois.ts'), 'envoyer')
    appels.length = 0

    const rep = await requete('DELETE', '/edition/retards/aller-1-matin', undefined, jeton)
    expect(await rep.json()).toEqual({ ok: true })
    await attendreEnvois()
    expect(appels.map((x) => x.url).sort()).toEqual([url('a'), url('b'), url('c')])
    expect(envoyer.mock.calls[0][0]).toMatchObject({
      id: 'retard-aller-1-matin-2027-01-11',
      titre: 'Retard du Bus 1, matin',
      corps: 'Signalement retiré par la commune.',
    })
    expect((await lireRetards())[0].statut).toBe('annule')
    expect(await db`select action, detail from journal where action = 'retard-annule'`).toEqual([
      { action: 'retard-annule', detail: 'aller-1-matin 2027-01-11' },
    ])

    await signaler('b', 'aller-1-matin', 30)
    expect((await signalements())[0]).toMatchObject({ minutes: 10, voix: 1 })
    expect(
      (await requete('DELETE', '/edition/retards/aller-1-matin', undefined, jeton)).status,
    ).toBe(404)
  })

  it('ne corrige rien si personne n’a été prévenu', async () => {
    await inscrire('neuf', ['bus-1'], { jeune: true })
    await inscrire('b')
    const appels = espionnerPush()
    await signaler('neuf')
    const jeton = await agent(['perturbations'])
    await requete('DELETE', '/edition/retards/aller-1-matin', undefined, jeton)
    await attendreEnvois()
    expect(appels).toHaveLength(0)
  })

  it('voit les retards sans aucune empreinte, et les inscrits par tranches de cinq', async () => {
    for (let i = 0; i < 6; i++) await inscrire(`p${i}`)
    await inscrire('seul', ['bus-2'])
    espionnerPush()
    await signaler('p0')
    const jeton = await agent(['perturbations'])

    const retards = await (await requete('GET', '/edition/retards', undefined, jeton)).text()
    expect(JSON.parse(retards).retards[0]).toMatchObject({ voix: 1, jour: '2027-01-11' })
    const abonnes = await (await requete('GET', '/edition/abonnes', undefined, jeton)).text()
    expect(JSON.parse(abonnes).parBus).toEqual([
      { bus: 'bus-1', min: 5, max: 9 },
      { bus: 'bus-2', min: 0, max: 4 },
      { bus: 'bus-3', min: 0, max: 4 },
    ])
    for (const corps of [retards, abonnes]) {
      expect(corps).not.toContain('push.example')
      expect(corps).not.toContain(await empreinte(url('p0')))
      expect(corps).not.toContain('endpoint')
    }
  })

  it('publie un plan sans champ `bus`, édité puis renvoyé', async () => {
    const sansBus = {
      ...planCampus,
      lignes: planCampus.lignes.map(({ bus: _, ...ligne }) => ligne),
    }
    const jeton = await agent(['horaires'])
    const rep = await requete('POST', '/edition/horaires', { plan: sansBus }, jeton)
    expect(rep.status).toBe(200)
  })
})

describe.skipIf(!avecBase)('balayage', () => {
  it('garde un signalement 14 jours après sa fenêtre', async () => {
    const { balayer } = await import('../planificateur.ts')
    await db`
      insert into signalement_retard (service, jour, minutes, expire_le) values
        ('vieux', '2026-01-01', 5, now() - interval '15 days'),
        ('recent', '2026-01-02', 5, now() - interval '13 days')
    `
    await balayer()
    expect((await signalements()).map((s) => s.service)).toEqual(['recent'])
  })
})
