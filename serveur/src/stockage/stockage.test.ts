import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { avecBase, fermerSchema, ouvrirSchema, urlTest } from './aide-tests.ts'
import type { Sql } from './client.ts'
import * as abonnements from './abonnements.ts'
import * as journal from './journal.ts'
import { balayerEphemeres, ecrireEphemere, lireEphemere, supprimerEphemere } from './ephemeres.ts'
import { connexionBloquee, debitDepasse, reussite, TENTATIVES_MAX } from './debit.ts'
import { empreinte } from '../crypto.ts'
import { MIGRATIONS } from '../migrations/index.ts'
import postgres from 'postgres'

const SCHEMA = 'essai_stockage'
let db: Sql

beforeAll(async () => {
  if (!avecBase) return
  db = await ouvrirSchema(SCHEMA)
}, 30_000)

afterAll(async () => {
  if (!avecBase || !db) return
  await fermerSchema(db, SCHEMA)
})

describe.skipIf(!avecBase)('migrations', () => {
  it('crée les tables attendues et ne rejoue pas ce qui est déjà passé', async () => {
    const tables = (
      await db`select tablename from pg_tables where schemaname = ${SCHEMA} order by tablename`
    ).map((l) => l.tablename)
    expect(tables).toEqual([
      'abonnement',
      'correction_arret',
      'debit',
      'document',
      'ephemere',
      'journal',
      'mesure',
      'migration',
      'perturbation',
      'signalement_retard',
      'utilisateur',
    ])
  })
})

describe.skipIf(!avecBase)('abonnements', () => {
  it('se réabonner ne crée pas de doublon', async () => {
    await abonnements.enregistrer('https://push.example/a', { p256dh: 'x' }, 'tout', db)
    await abonnements.enregistrer('https://push.example/a', { p256dh: 'y' }, 'urgences', db)
    expect(await abonnements.compter(db)).toBe(1)
    const lu = await abonnements.lireParEndpoint('https://push.example/a', db)
    expect(lu?.preference).toBe('urgences')
    expect(lu?.keys).toEqual({ p256dh: 'y' })
  })

  it('se supprime par endpoint comme par empreinte', async () => {
    await abonnements.enregistrer('https://push.example/b', {}, 'tout', db)
    await abonnements.supprimerParEndpoint('https://push.example/b', db)
    expect(await abonnements.lireParEndpoint('https://push.example/b', db)).toBeNull()

    await abonnements.enregistrer('https://push.example/c', {}, 'tout', db)
    await abonnements.supprimerParHash(await empreinte('https://push.example/c'), db)
    expect(await abonnements.lireParEndpoint('https://push.example/c', db)).toBeNull()
  })

  it('le résumé compte par préférence, et sépare ceux qui ont déjà reçu', async () => {
    // Les tests précédents ont laissé des abonnements : ce test compte, il part donc
    // d'une table vide plutôt que de deviner ce qu'ils ont laissé.
    await db`delete from abonnement`
    await abonnements.enregistrer('https://push.example/r1', {}, 'tout', db)
    await abonnements.enregistrer('https://push.example/r2', {}, 'tout', db)
    await abonnements.enregistrer('https://push.example/r3', {}, 'urgences', db)
    await abonnements.noterSucces(await empreinte('https://push.example/r1'), db)

    const r = await abonnements.resume(db)
    expect(r.total).toBe(3)
    // Ce que le nombre total ne dit pas : deux abonnements sur trois n'ont jamais rien
    // reçu. C'est la nuance que l'écran affiche, et elle se perd si personne ne la teste.
    expect(r.ayantRecu).toBe(1)
    expect(r.parPreference).toEqual([
      { preference: 'tout', n: 2 },
      { preference: 'urgences', n: 1 },
    ])
    expect(r.premier).not.toBeNull()
    expect(new Date(r.dernier as string).getTime()).toBeGreaterThanOrEqual(
      new Date(r.premier as string).getTime(),
    )
  })

  it('le résumé d’une base vide ne casse pas', async () => {
    await db`delete from abonnement`
    expect(await abonnements.resume(db)).toEqual({
      total: 0,
      ayantRecu: 0,
      parPreference: [],
      premier: null,
      dernier: null,
    })
  })
})

/**
 * La séparation des deux espaces est la propriété de sécurité la plus facile à perdre
 * en changeant de stockage : sur le clé-valeur, elle tenait à ce qu'un code de l'un
 * n'existe LITTÉRALEMENT PAS là où l'autre le cherchait.
 */

describe.skipIf(!avecBase)('éphémères', () => {
  it('une valeur périmée ne ressort pas, même avant le balayage', async () => {
    await ecrireEphemere('essai:perime', { a: 1 }, -1, db)
    expect(await lireEphemere('essai:perime', db)).toBeNull()
    // Le balayage ne fait que récupérer la place : la lecture filtrait déjà.
    expect(await balayerEphemeres(db)).toBeGreaterThan(0)
  })

  it('relit ce qui est encore valide, et se laisse remplacer puis supprimer', async () => {
    await ecrireEphemere('oauth:x', 'https://retour.example', 600, db)
    expect(await lireEphemere('oauth:x', db)).toBe('https://retour.example')
    await ecrireEphemere('oauth:x', 'https://autre.example', 600, db)
    expect(await lireEphemere('oauth:x', db)).toBe('https://autre.example')
    await supprimerEphemere('oauth:x', db)
    expect(await lireEphemere('oauth:x', db)).toBeNull()
  })
})

/**
 * Réserve R4, levée. Sur le clé-valeur, le compteur se lisait puis se réécrivait, et
 * la cohérence différée laissait passer des tentatives supplémentaires. Le test qui
 * compte est celui des requêtes CONCURRENTES : c'est là que l'ancien mécanisme cédait.
 */
describe.skipIf(!avecBase)('limitation de débit', () => {
  it('bloque à la sixième tentative', async () => {
    const ip = '203.0.113.1'
    for (let i = 0; i < TENTATIVES_MAX; i++) {
      expect(await connexionBloquee(ip, db)).toBe(false)
    }
    expect(await connexionBloquee(ip, db)).toBe(true)
  })

  it('ne laisse rien passer en plus sous concurrence — c’est R4', async () => {
    const ip = '203.0.113.2'
    // Vingt tentatives lancées ensemble. Exactement cinq doivent passer.
    const resultats = await Promise.all(
      Array.from({ length: 20 }, () => connexionBloquee(ip, db)),
    )
    expect(resultats.filter((bloque) => !bloque)).toHaveLength(TENTATIVES_MAX)
  })

  it('une connexion réussie remet le compteur à zéro', async () => {
    const ip = '203.0.113.3'
    for (let i = 0; i < TENTATIVES_MAX; i++) await connexionBloquee(ip, db)
    expect(await connexionBloquee(ip, db)).toBe(true)
    await reussite(ip, db)
    expect(await connexionBloquee(ip, db)).toBe(false)
  })

  it("une fenêtre expirée rouvre, sinon une adresse bloquée le resterait à jamais", async () => {
    const ip = '203.0.113.4'
    const hash = await empreinte(ip)
    for (let i = 0; i <= TENTATIVES_MAX; i++) await connexionBloquee(ip, db)
    expect(await connexionBloquee(ip, db)).toBe(true)
    await db`update debit set fenetre_fin = now() - interval '1 second' where ip_hash = ${hash}`
    expect(await connexionBloquee(ip, db)).toBe(false)
  })
})

describe.skipIf(!avecBase)('journal', () => {
  it('rend les entrées les plus récentes en premier', async () => {
    await journal.journaliser({ nom: 'A', service: 's' }, 'publication', 'un', db)
    await journal.journaliser({ nom: 'B', service: 's' }, 'retrait', 'deux', db)
    const entrees = await journal.lireJournal(db)
    expect(entrees[0].qui).toBe('B')
    expect(entrees[0].action).toBe('retrait')
  })

  it('tronque un détail trop long au lieu de refuser la ligne', async () => {
    await journal.journaliser({ nom: 'C' }, 'publication', 'x'.repeat(500), db)
    const entrees = await journal.lireJournal(db)
    expect(entrees[0].detail).toHaveLength(200)
  })

  it('purge ce qui dépasse 90 jours', async () => {
    await journal.journaliser({ nom: 'vieux' }, 'publication', 'ancien', db)
    await db`update journal set quand = now() - interval '91 days' where qui = 'vieux'`
    expect(await journal.purgerJournal(db)).toBeGreaterThan(0)
    const entrees = await journal.lireJournal(db)
    expect(entrees.some((e) => e.qui === 'vieux')).toBe(false)
  })
})

describe.skipIf(!avecBase)('migration 006 et inscription aux retards', () => {
  it('s’applique à une base qui a déjà des abonnés, et l’ancienne image continue d’écrire', async () => {
    const nom = 'essai_migration_006'
    const vieille = postgres(urlTest(), { max: 1, onnotice: () => {}, connection: { search_path: nom } })
    try {
      await vieille.unsafe(`drop schema if exists ${nom} cascade`)
      await vieille.unsafe(`create schema ${nom}`)
      for (const m of MIGRATIONS.filter((m) => m.nom < '006')) await vieille.unsafe(m.sql)
      const insererCommeAvant = (h: string) => vieille`
        insert into abonnement (endpoint_hash, endpoint, cles, preference)
        values (${h}, ${h}, '{}', 'tout')
      `
      await insererCommeAvant('ancien')
      await vieille.unsafe(MIGRATIONS.find((m) => m.nom === '006-retards.sql')!.sql)
      await insererCommeAvant('apres')
      expect(await vieille`select bus, bus_vus_le from abonnement`).toEqual([
        { bus: [], bus_vus_le: null },
        { bus: [], bus_vus_le: null },
      ])
      await expect(vieille`update abonnement set bus = '["bus-1"]'`).rejects.toThrow(
        /abonnement_bus_vus_le/,
      )

      // Les requêtes de l'ancienne image sur une ligne à liste pleine, après un retour arrière.
      await vieille`update abonnement set bus = '["bus-1"]', bus_vus_le = current_date`
      await vieille`
        insert into abonnement (endpoint_hash, endpoint, cles, preference)
        values ('ancien', 'ancien', '{}', 'urgences')
        on conflict (endpoint_hash) do update
          set endpoint = excluded.endpoint, cles = excluded.cles, preference = excluded.preference
      `
      expect(
        await vieille`select preference, bus from abonnement where endpoint_hash = 'ancien'`,
      ).toEqual([{ preference: 'urgences', bus: ['bus-1'] }])
      expect((await vieille`delete from abonnement where endpoint_hash = 'ancien'`).count).toBe(1)
    } finally {
      await vieille.unsafe(`drop schema if exists ${nom} cascade`)
      await vieille.end({ timeout: 5 })
    }
  })

  it('la péremption vide les seules listes sans nouvelles depuis plus de 60 jours', async () => {
    await db`truncate abonnement`
    await abonnements.enregistrer('https://push.example/perimee', {}, 'tout', db, ['bus-1'])
    await abonnements.enregistrer('https://push.example/fraiche', {}, 'urgences', db, ['bus-2'])
    await abonnements.enregistrer('https://push.example/sans', {}, 'tout', db)
    await db`update abonnement set bus_vus_le = current_date - 61 where endpoint like '%perimee'`
    await db`update abonnement set bus_vus_le = current_date - 60 where endpoint like '%fraiche'`
    const lignes = () => db`select * from abonnement order by endpoint`
    const avant = await lignes()

    expect(await abonnements.perimerListes(db)).toBe(1)
    const apres = await lignes()
    expect(apres).toEqual(
      avant.map((l) =>
        l.endpoint.endsWith('perimee') ? { ...l, bus: [], bus_vus_le: null } : l,
      ),
    )
  })

  it('compte sous la clé donnée, avec son propre plafond et sa propre fenêtre', async () => {
    await db`truncate debit`
    expect(await debitDepasse('retard-jour:x', 1, 120, db)).toBe(false)
    expect(await debitDepasse('retard-jour:x', 1, 120, db)).toBe(true)
    const [l] = await db`select ip_hash, extract(epoch from fenetre_fin - now())::int as s from debit`
    expect(l.ip_hash).toBe('retard-jour:x')
    expect(l.s).toBeGreaterThan(100)
    expect(l.s).toBeLessThanOrEqual(120)
  })
})
