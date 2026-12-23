/**
 * Les scripts de sauvegarde et de restauration (`scripts/*.sh`), éprouvés pour de vrai.
 *
 * Une sauvegarde qu'on n'a jamais restaurée n'en est pas une : ce test fabrique une base
 * jetable, y joue les migrations du serveur, la remplit, la sauvegarde avec le vrai
 * script, la restaure dans une AUTRE base jetable avec le vrai script, et compare le
 * nombre de lignes de chaque table. Il ne touche jamais à la base de `DATABASE_URL_TEST`
 * elle-même : il n'y fait que `create database` / `drop database` sur ses deux jetables.
 *
 * Il exige `pg_dump` et `pg_restore` dans le PATH, de version majeure >= celle du
 * serveur. Avec `DATABASE_URL_TEST` posée, leur absence FAIT ÉCHOUER le test au lieu de
 * le sauter : un test sauté en silence ne prouve rien.
 */
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import postgres from 'postgres'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { avecBase, urlTest } from './stockage/aide-tests.ts'
import { migrer } from './stockage/client.ts'
import * as abonnements from './stockage/abonnements.ts'

const SCRIPTS = join(import.meta.dirname, '..', '..', 'scripts')
const suffixe = Date.now().toString(36)
const BASE_SOURCE = `bus_sauv_src_${suffixe}`
const BASE_RESTAUREE = `bus_restau_${suffixe}`

let dossier: string
let admin: postgres.Sql
let source: postgres.Sql
let envConnexion: Record<string, string>

function lancer(script: string, args: string[], env: Record<string, string> = {}) {
  const r = spawnSync(join(SCRIPTS, script), args, {
    env: { PATH: process.env.PATH ?? '', ...envConnexion, ...env },
    encoding: 'utf8',
  })
  return { code: r.status, sortie: `${r.stdout}${r.stderr}` }
}

function versionMajeure(binaire: string): number {
  const r = spawnSync(binaire, ['--version'], { encoding: 'utf8' })
  if (r.error || r.status !== 0) {
    throw new Error(
      `${binaire} est introuvable : installer le client PostgreSQL (postgresql-client-17) pour lancer ce test.`,
    )
  }
  const majeure = /\) (\d+)/.exec(r.stdout)?.[1]
  if (!majeure) throw new Error(`${binaire} : version illisible (« ${r.stdout.trim()} »).`)
  return Number(majeure)
}

async function lignesParTable(db: postgres.Sql): Promise<Record<string, number>> {
  const tables = await db`
    select tablename from pg_tables where schemaname = 'public' order by tablename
  `
  const comptes: Record<string, number> = {}
  for (const { tablename } of tables) {
    const [{ n }] = await db.unsafe(`select count(*)::int as n from "${tablename}"`)
    comptes[tablename as string] = n as number
  }
  return comptes
}

beforeAll(async () => {
  if (!avecBase) return

  admin = postgres(urlTest(), { max: 1, onnotice: () => {} })
  const [{ server_version_num: numero }] = await admin`show server_version_num`
  const serveurMajeur = Math.floor(Number(numero) / 10000)
  for (const outil of ['pg_dump', 'pg_restore', 'psql', 'createdb']) {
    const majeure = versionMajeure(outil)
    if (majeure < serveurMajeur) {
      throw new Error(`${outil} ${majeure} est plus ancien que le serveur ${serveurMajeur} : installer postgresql-client-${serveurMajeur}.`)
    }
  }

  const url = new URL(urlTest())
  envConnexion = {
    PGHOST: url.hostname,
    PGPORT: url.port || '5432',
    PGUSER: decodeURIComponent(url.username),
    PGPASSWORD: decodeURIComponent(url.password),
    PGDATABASE: BASE_SOURCE,
  }

  await admin.unsafe(`create database ${BASE_SOURCE}`)
  const urlSource = new URL(urlTest())
  urlSource.pathname = `/${BASE_SOURCE}`
  source = postgres(urlSource.href, { max: 2, onnotice: () => {} })
  await migrer(source)

  // Données de pure fabrication : aucune adresse, aucun prénom, aucun arrêt de famille.
  await abonnements.enregistrer('https://push.example/essai-1', { p256dh: 'a', auth: 'b' }, 'tout', source)
  await abonnements.enregistrer('https://push.example/essai-2', { p256dh: 'c', auth: 'd' }, 'urgences', source)
  await source`
    insert into utilisateur (courriel, mot_de_passe_hash, nom, capacites)
    values ('agent@exemple.invalid', 'empreinte-factice', 'Agent factice', '["perturbations"]'::jsonb)
  `
  await source`insert into journal (qui, action, detail) values ('essai', 'publier', 'un'), ('essai', 'publier', 'deux')`
  await source`insert into ephemere (cle, valeur, expire_le) values ('jeton:essai', '{}'::jsonb, now() + interval '1 hour')`
  await source`insert into debit (ip_hash, compte, fenetre_fin) values ('hash-essai', 1, now() + interval '1 hour')`
  await source`insert into perturbation (id, donnees) values ('p1', '{"gravite":"info"}'::jsonb)`
  await source`insert into document (nom, contenu, version) values ('credits', '{"a":[1,2,3]}'::jsonb, 'v1')`

  dossier = mkdtempSync(join(tmpdir(), 'sauvegardes-test-'))
}, 60_000)

afterAll(async () => {
  if (!avecBase || !admin) return
  await source?.end({ timeout: 5 })
  await admin.unsafe(`drop database if exists ${BASE_RESTAUREE} with (force)`)
  await admin.unsafe(`drop database if exists ${BASE_SOURCE} with (force)`)
  await admin.end({ timeout: 5 })
  if (dossier) rmSync(dossier, { recursive: true, force: true })
}, 30_000)

describe.skipIf(!avecBase)('sauvegarde puis restauration sur une base jetable', () => {
  it('restaure chaque table avec le même nombre de lignes et le même contenu', async () => {
    const avant = await lignesParTable(source)
    expect(avant.abonnement).toBe(2)
    expect(avant.utilisateur).toBe(1)
    expect(avant.journal).toBe(2)

    const sauvegarde = lancer('sauvegarde-base.sh', ['quotidienne'], { DIR_SAUVEGARDES: dossier })
    expect(sauvegarde.code, sauvegarde.sortie).toBe(0)

    const dumps = readdirSync(join(dossier, 'quotidien')).filter((f) => f.endsWith('.dump'))
    expect(dumps).toHaveLength(1)
    expect(readdirSync(join(dossier, 'quotidien')).filter((f) => !f.endsWith('.dump'))).toEqual([])

    const restauration = lancer('restauration-base.sh', [
      '--cible',
      BASE_RESTAUREE,
      join(dossier, 'quotidien', dumps[0]),
    ])
    expect(restauration.code, restauration.sortie).toBe(0)

    const urlRestauree = new URL(urlTest())
    urlRestauree.pathname = `/${BASE_RESTAUREE}`
    const restauree = postgres(urlRestauree.href, { max: 1, onnotice: () => {} })
    try {
      // ephemere et debit : schéma seulement, par décision de vie privée.
      expect(await lignesParTable(restauree)).toEqual({ ...avant, ephemere: 0, debit: 0 })
      expect(avant.ephemere).toBe(1)
      expect(avant.debit).toBe(1)
      const [agent] = await restauree`select nom, capacites from utilisateur`
      expect(agent).toEqual({ nom: 'Agent factice', capacites: ['perturbations'] })
      const [doc] = await restauree`select contenu, version from document where nom = 'credits'`
      expect(doc).toEqual({ contenu: { a: [1, 2, 3] }, version: 'v1' })
      const migrations = await restauree`select count(*)::int as n from migration`
      expect(migrations[0].n).toBe((await source`select count(*)::int as n from migration`)[0].n)
    } finally {
      await restauree.end({ timeout: 5 })
    }
  }, 60_000)

  it('refuse de viser la base vive sans le drapeau, et une cible déjà existante', () => {
    const dump = join(dossier, 'quotidien', readdirSync(join(dossier, 'quotidien'))[0])

    const vive = lancer('restauration-base.sh', ['--cible', BASE_SOURCE, dump])
    expect(vive.code).not.toBe(0)
    expect(vive.sortie).toContain('base VIVE')

    const existante = lancer('restauration-base.sh', ['--cible', BASE_RESTAUREE, dump])
    expect(existante.code).not.toBe(0)
    expect(existante.sortie).toContain('existe déjà')

    const systeme = lancer('restauration-base.sh', ['--cible', 'postgres', dump])
    expect(systeme.code).not.toBe(0)

    const nomDouteux = lancer('restauration-base.sh', ['--cible', 'x; drop database bus', dump])
    expect(nomDouteux.code).not.toBe(0)
  })

  it('remplace la base vive (ici la jetable) seulement avec le drapeau explicite', async () => {
    const dump = join(dossier, 'quotidien', readdirSync(join(dossier, 'quotidien'))[0])
    await source`delete from abonnement`
    expect(await abonnements.compter(source)).toBe(0)

    const r = lancer('restauration-base.sh', ['--cible', BASE_SOURCE, '--ecraser-la-base-vive', dump])
    expect(r.code, r.sortie).toBe(0)
    expect(await abonnements.compter(source)).toBe(2)
  }, 60_000)

  it('une restauration interrompue en cours de route ne laisse rien dans la base vive', async () => {
    const dir = join(dossier, 'interrompue')
    const sauvegarde = lancer('sauvegarde-base.sh', ['quotidienne'], { DIR_SAUVEGARDES: dir })
    expect(sauvegarde.code, sauvegarde.sortie).toBe(0)
    const complet = join(dir, 'quotidien', readdirSync(join(dir, 'quotidien')).find((f) => f.endsWith('.dump'))!)

    // La table des matières est en tête d'un dump au format custom, les données derrière :
    // couper au milieu des données reproduit un transfert interrompu, que `pg_restore --list`
    // (la garde du script) laisse passer. Le dump de test est petit, la table des matières en
    // occupe l'essentiel : on cherche où elle finit plutôt que de fixer une proportion.
    const tronque = join(dir, 'tronque.dump')
    const octets = readFileSync(complet)
    const tableLisible = (longueur: number) => {
      writeFileSync(tronque, octets.subarray(0, longueur))
      return spawnSync('pg_restore', ['--list', tronque]).status === 0
    }
    let bas = 0
    let haut = octets.length
    while (haut - bas > 1) {
      const milieu = Math.floor((bas + haut) / 2)
      if (tableLisible(milieu)) haut = milieu
      else bas = milieu
    }
    const coupure = haut + Math.floor((octets.length - haut) / 2)
    expect(tableLisible(coupure)).toBe(true)
    expect(coupure).toBeLessThan(octets.length)

    const temoin = `bus_temoin_${suffixe}`
    const urlTemoin = new URL(urlTest())
    urlTemoin.pathname = `/${temoin}`
    await admin.unsafe(`create database ${temoin}`)
    const nu = postgres(urlTemoin.href, { max: 1, onnotice: () => {} })
    try {
      // Témoin : sans transaction unique, le même dump tronqué échoue en laissant des tables
      // derrière lui. C'est ce qui prouve que la coupure tombe bien au milieu de la restauration.
      const sansTransaction = spawnSync(
        'pg_restore',
        ['--dbname', temoin, '--no-owner', '--no-privileges', tronque],
        { env: { PATH: process.env.PATH ?? '', ...envConnexion }, encoding: 'utf8' },
      )
      expect(sansTransaction.status).not.toBe(0)
      expect(Object.keys(await lignesParTable(nu)).length).toBeGreaterThan(0)
    } finally {
      await nu.end({ timeout: 5 })
      await admin.unsafe(`drop database if exists ${temoin} with (force)`)
    }

    // Une base vive qui a bougé depuis le dump : si la restauration écrasait quoi que ce soit
    // avant d'échouer, la ligne et la table en plus disparaîtraient.
    await source`insert into journal (qui, action, detail) values ('essai', 'publier', 'trois')`
    await source`create table interrompue_temoin (id int)`
    await source`insert into interrompue_temoin values (1)`
    const colonnes = () => source`
      select table_name, column_name, data_type from information_schema.columns
      where table_schema = 'public' order by table_name, ordinal_position
    `
    const contenuJournal = () => source`select qui, action, detail from journal order by id`
    try {
      const avant = await lignesParTable(source)
      const colonnesAvant = await colonnes()
      const journalAvant = await contenuJournal()

      const r = lancer('restauration-base.sh', ['--cible', BASE_SOURCE, '--ecraser-la-base-vive', tronque])
      expect(r.code).not.toBe(0)
      expect(r.sortie).toContain('la transaction unique a tout annulé')

      expect(await lignesParTable(source)).toEqual(avant)
      expect(await colonnes()).toEqual(colonnesAvant)
      expect(await contenuJournal()).toEqual(journalAvant)
    } finally {
      await source`drop table if exists interrompue_temoin`
      await source`delete from journal where detail = 'trois'`
    }
  }, 60_000)

  it('applique la rétention : quotidiennes, hebdomadaires, et sépare avant-déploiement', () => {
    const dir = join(dossier, 'retention')
    const reglages = {
      DIR_SAUVEGARDES: dir,
      SAUVEGARDES_JOURNALIERES: '3',
      SAUVEGARDES_HEBDOMADAIRES: '2',
      SAUVEGARDES_AVANT_DEPLOIEMENT: '1',
    }
    // Du lundi 2026-03-02 au dimanche 2026-03-15 : deux semaines ISO pleines.
    for (let jour = 2; jour <= 15; jour++) {
      const horodatage = `202603${String(jour).padStart(2, '0')}T031500Z`
      const r = lancer('sauvegarde-base.sh', ['quotidienne'], { ...reglages, SAUVEGARDE_HORODATAGE: horodatage })
      expect(r.code, r.sortie).toBe(0)
    }
    for (const horodatage of ['20260315T100000Z', '20260315T110000Z']) {
      const r = lancer('sauvegarde-base.sh', ['avant-deploiement'], { ...reglages, SAUVEGARDE_HORODATAGE: horodatage })
      expect(r.code, r.sortie).toBe(0)
    }

    const noms = (sous: string) => readdirSync(join(dir, sous)).sort()
    expect(noms('quotidien')).toEqual([13, 14, 15].map((j) => `${BASE_SOURCE}-202603${j}T031500Z.dump`))
    expect(noms('hebdomadaire')).toEqual([
      `${BASE_SOURCE}-2026-W10-20260302T031500Z.dump`,
      `${BASE_SOURCE}-2026-W11-20260309T031500Z.dump`,
    ])
    expect(noms('avant-deploiement')).toEqual([`${BASE_SOURCE}-20260315T110000Z.dump`])
  }, 120_000)

  it('échoue bruyamment, sans rien effacer ni afficher le mot de passe, si la base refuse', () => {
    const dir = join(dossier, 'echec')
    mkdirSync(join(dir, 'quotidien'), { recursive: true })
    const ancien = join(dir, 'quotidien', `${BASE_SOURCE}-20200101T000000Z.dump`)
    writeFileSync(ancien, 'ancienne sauvegarde')

    const r = lancer('sauvegarde-base.sh', ['quotidienne'], {
      DIR_SAUVEGARDES: dir,
      SAUVEGARDES_JOURNALIERES: '1',
      PGPASSWORD: 'mauvais-mot-de-passe-secret',
    })
    expect(r.code).not.toBe(0)
    expect(r.sortie).toContain('ECHEC')
    expect(r.sortie).not.toContain('mauvais-mot-de-passe-secret')
    expect(existsSync(ancien)).toBe(true)
    expect(readdirSync(join(dir, 'quotidien'))).toEqual([`${BASE_SOURCE}-20200101T000000Z.dump`])
  })

  it('purge par âge à chaque passage, même base injoignable, sans toucher aux copies de moins de 13 jours', () => {
    const dir = join(dossier, 'age')
    for (const sous of ['quotidien', 'avant-deploiement', 'hebdomadaire']) mkdirSync(join(dir, sous), { recursive: true })
    const datee = (chemin: string, heures: number) => {
      writeFileSync(chemin, 'x')
      const t = new Date(Date.now() - heures * 3600_000)
      utimesSync(chemin, t, t)
    }
    const trop = join(dir, 'quotidien', 'bus-20250101T000000Z.dump')
    const juste = join(dir, 'quotidien', 'bus-20250102T000000Z.dump')
    const autreBase = join(dir, 'avant-deploiement', 'ancienne_base-20250101T000000Z.dump')
    const partiel = join(dir, 'quotidien', 'bus-20250103T000000Z.dump.partiel')
    const liste = join(dir, 'hebdomadaire', 'bus-20250104T000000Z.dump.liste')
    datee(trop, 13 * 24 + 1)
    datee(juste, 13 * 24 - 1)
    datee(autreBase, 13 * 24 + 1)
    datee(partiel, 13 * 24 + 1)
    datee(liste, 13 * 24 + 1)

    const r = lancer('sauvegarde-base.sh', ['quotidienne'], { DIR_SAUVEGARDES: dir, PGPASSWORD: 'faux' })
    expect(r.code).not.toBe(0)
    expect(existsSync(trop)).toBe(false)
    expect(existsSync(autreBase)).toBe(false)
    expect(existsSync(partiel)).toBe(false)
    expect(existsSync(liste)).toBe(false)
    expect(existsSync(juste)).toBe(true)
  })

  it('refuse un dossier de sauvegarde vide, racine ou home', () => {
    for (const dir of ['', '/', '//', '/home/essai']) {
      const r = lancer('sauvegarde-base.sh', ['quotidienne'], { DIR_SAUVEGARDES: dir, HOME: '/home/essai' })
      expect(r.code, dir).not.toBe(0)
      expect(r.sortie).toContain('DIR_SAUVEGARDES')
    }
  })

  it('refuse une rétention nulle et une nature inconnue', () => {
    expect(lancer('sauvegarde-base.sh', ['quotidienne'], { DIR_SAUVEGARDES: dossier, SAUVEGARDES_JOURNALIERES: '0' }).code).not.toBe(0)
    expect(lancer('sauvegarde-base.sh', ['quotidienne'], { DIR_SAUVEGARDES: dossier, SAUVEGARDES_JOURNALIERES: '15' }).code).not.toBe(0)
    expect(lancer('sauvegarde-base.sh', ['quotidienne'], { DIR_SAUVEGARDES: dossier, SAUVEGARDES_HEBDOMADAIRES: '3' }).code).not.toBe(0)
    expect(lancer('sauvegarde-base.sh', ['quotidienne'], { DIR_SAUVEGARDES: dossier, SAUVEGARDES_JOURNALIERES: '99999999999999999999' }).code).not.toBe(0)
    expect(lancer('sauvegarde-base.sh', ['quotidienne'], { DIR_SAUVEGARDES: dossier, PGDATABASE: 'bus; drop' }).code).not.toBe(0)
    expect(lancer('sauvegarde-base.sh', ['mensuelle'], { DIR_SAUVEGARDES: dossier }).code).not.toBe(0)
  })
})
