/**
 * L'arrêt du VRAI processus : le paquet construit, un `SIGTERM` au milieu d'un envoi vers
 * un faux service de push local, et ce que ce service reçoit (#110). `arret.test.ts` ne
 * voit que l'ordre des étapes, pas ce que `index.ts` y branche.
 *
 * Plus d'abonnés que la concurrence d'envoi : tant que la première tranche est retenue, la
 * suite n'est pas partie, et ne partira que si le processus l'attend.
 */
import { spawn, spawnSync, type ChildProcess } from 'node:child_process'
import { rmSync } from 'node:fs'
import { createServer, type Server, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { join } from 'node:path'
import postgres from 'postgres'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { planAu } from '../../src/lib/donnees.ts'
import { CONCURRENCE } from './envois.ts'
import { momentLocal } from './rappels.js'
import { avecBase, fermerSchema, ouvrirSchema, urlTest } from './stockage/aide-tests.ts'
import * as abonnements from './stockage/abonnements.ts'
import { creerUtilisateur } from './stockage/utilisateurs.ts'
import { hacherMotDePasse } from './comptes/argon.ts'

const SCHEMA = 'essai_arret'
const SERVEUR = join(import.meta.dirname, '..')
const DOSSIER = join(SERVEUR, 'dist', 'essai-arret')
const PAQUET = join(DOSSIER, 'serveur.js')
const ABONNES = CONCURRENCE + 1

let db: postgres.Sql
let fauxPush: Server
let enfant: ChildProcess | undefined

const retenues: ServerResponse[] = []
const recus: string[] = []
let lacher = false
let trancheArrivee: () => void
let premiereTranche: Promise<void>

beforeAll(async () => {
  if (!avecBase) return
  const construit = spawnSync(process.execPath, ['construire.mjs', PAQUET], {
    cwd: SERVEUR,
    encoding: 'utf8',
  })
  if (construit.status !== 0) throw new Error(`construction impossible : ${construit.stderr}`)
  db = await ouvrirSchema(SCHEMA)

  fauxPush = createServer((requete, reponse) => {
    requete.resume().on('end', () => {
      recus.push(requete.url ?? '')
      if (lacher) return void reponse.writeHead(201).end()
      retenues.push(reponse)
      if (retenues.length === CONCURRENCE) trancheArrivee()
    })
  })
  await new Promise<void>((r) => fauxPush.listen(0, '127.0.0.1', r))
}, 60_000)

beforeEach(async () => {
  if (!avecBase) return
  retenues.length = 0
  recus.length = 0
  lacher = false
  premiereTranche = new Promise<void>((r) => (trancheArrivee = r))
  await db`truncate abonnement, signalement_retard, utilisateur, perturbation, ephemere, debit cascade`
})

afterAll(async () => {
  if (!avecBase) return
  if (enfant && enfant.exitCode === null && enfant.signalCode === null) {
    const fini = new Promise((r) => enfant!.once('exit', r))
    enfant.kill('SIGKILL')
    await fini
  }
  fauxPush?.closeAllConnections()
  fauxPush?.close()
  if (db) await fermerSchema(db, SCHEMA)
  rmSync(DOSSIER, { recursive: true, force: true })
})

async function vapidJetable(): Promise<string> {
  const paire = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, [
    'sign',
    'verify',
  ])
  return JSON.stringify(await crypto.subtle.exportKey('jwk', paire.privateKey))
}

/** Un retard du jour, déjà annoncé, sur un bus où tous les abonnés sont inscrits. */
async function semer(): Promise<string> {
  const maintenant = new Date()
  const jour = momentLocal(maintenant).iso
  const ligne = planAu(jour).lignes.find((l) => l.bus && l.services.length)!
  const service = ligne.services[0].id

  const port = (fauxPush.address() as AddressInfo).port
  const paire = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, [
    'deriveBits',
  ])
  const cles = {
    p256dh: Buffer.from(await crypto.subtle.exportKey('raw', paire.publicKey)).toString(
      'base64url',
    ),
    auth: Buffer.from(crypto.getRandomValues(new Uint8Array(16))).toString('base64url'),
  }
  for (let i = 0; i < ABONNES; i++) {
    const endpoint = `http://127.0.0.1:${port}/push/${i}`
    await abonnements.enregistrer(endpoint, cles, 'tout', db, [ligne.bus!])
  }

  await db`
    insert into signalement_retard (service, jour, minutes, expire_le, notifications)
    values (${service}, ${jour}, 10, ${new Date(maintenant.getTime() + 3_600_000)}, 1)
  `
  await creerUtilisateur(
    {
      courriel: 'agent@ville.lu',
      motDePasseHash: await hacherMotDePasse('motdepasse-solide'),
      nom: 'Agent Test',
      capacites: ['perturbations'],
      courrielVerifie: true,
    },
    db,
  )
  return service
}

async function lancer() {
  const url = new URL(urlTest())
  url.searchParams.set('options', `-c search_path=${SCHEMA}`)
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    NODE_ENV: 'production',
    DATABASE_URL: url.href,
    PORT: '0',
    BASE_API: '/api',
    SECRET_SESSION: 'secret-de-test-assez-long-pour-hmac',
    VAPID_JWK: await vapidJetable(),
    CONTACT_VAPID: 'mailto:essai@example.org',
  }
  delete env.VITEST

  const processus = spawn(process.execPath, [PAQUET], { env, stdio: ['ignore', 'pipe', 'pipe'] })
  enfant = processus
  let sortie = ''
  const guetteurs = new Set<() => void>()
  const noter = (morceau: Buffer) => {
    sortie += morceau
    for (const guetteur of guetteurs) guetteur()
  }
  processus.stdout!.on('data', noter)
  processus.stderr!.on('data', noter)
  // `close` et non `exit` : toute la sortie du processus est alors lue.
  const fin = new Promise<number | null>((r) => processus.once('close', (code) => r(code)))

  const ligne = (motif: RegExp) =>
    new Promise<RegExpMatchArray>((resolve, reject) => {
      const guetter = () => {
        const trouve = sortie.match(motif)
        if (!trouve) return
        guetteurs.delete(guetter)
        resolve(trouve)
      }
      guetteurs.add(guetter)
      guetter()
      void fin.then(() => reject(new Error(`processus fini sans ${motif} :\n${sortie}`)))
    })

  const port = (await ligne(/à l'écoute sur le port (\d+)/))[1]
  return { processus, fin, ligne, api: `http://127.0.0.1:${port}/api`, sortie: () => sortie }
}

async function connecter(api: string): Promise<string> {
  const connexion = await fetch(`${api}/comptes/connexion`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ courriel: 'agent@ville.lu', motDePasse: 'motdepasse-solide' }),
  })
  return ((await connexion.json()) as { jeton: string }).jeton
}

/** SIGTERM une fois la première tranche retenue, puis ce que le faux service a reçu. */
async function arreterPendantEnvoi(serveur: Awaited<ReturnType<typeof lancer>>) {
  serveur.processus.kill('SIGTERM')
  // Soit il dit qu'il attend, soit il est déjà parti : les réponses ne sont rendues
  // qu'ensuite, pour qu'un processus qui n'attend pas ne puisse pas rattraper la suite.
  await Promise.race([serveur.ligne(/envois en cours, attente/).catch(() => null), serveur.fin])
  lacher = true
  for (const reponse of retenues) reponse.writeHead(201).end()

  expect(await serveur.fin).toBe(0)
  expect(new Set(recus).size, serveur.sortie()).toBe(ABONNES)
  expect(serveur.sortie()).not.toContain('délai dépassé')
}

describe.skipIf(!avecBase)('arrêt du processus', () => {
  it('reçoit SIGTERM pendant un envoi et le mène à son terme', async () => {
    const service = await semer()
    const serveur = await lancer()

    const jeton = await connecter(serveur.api)
    const retrait = await fetch(`${serveur.api}/edition/retards/${service}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${jeton}` },
    })
    expect(retrait.status).toBe(200)
    await premiereTranche

    await arreterPendantEnvoi(serveur)
  }, 30_000)

  it('attend une notification de perturbation dont le demandeur est parti', async () => {
    await semer()
    const serveur = await lancer()
    const jeton = await connecter(serveur.api)

    // Le demandeur raccroche : le serveur HTTP n'a plus rien à attendre, seul ce que
    // `index.ts` branche sur `viderEnvois` retient encore l'envoi.
    const abandon = new AbortController()
    const demande = fetch(`${serveur.api}/edition/perturbations`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${jeton}` },
      body: JSON.stringify({
        perturbation: {
          id: 'p-arret',
          type: 'annulation',
          gravite: 'alerte',
          du: '2099-01-05',
          au: '2099-01-05',
          message: { fr: 'Le bus ne circule pas.' },
        },
      }),
      signal: abandon.signal,
    }).catch(() => null)
    await premiereTranche
    abandon.abort()
    await demande

    await arreterPendantEnvoi(serveur)
  }, 30_000)
})
