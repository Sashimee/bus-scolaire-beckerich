/**
 * Les retards signalés par les parents.
 *
 * `signalement_retard` ne nomme personne. Le lien entre un appareil et un service tient
 * dans deux endroits qui expirent : la voix (`ephemere`) et le compteur par service
 * (`debit`), tous deux suffixés de l'empreinte pour que le retrait les efface.
 */
import { base, type Sql } from './client.ts'
import { versAbonnement, type Abonnement } from './abonnements.ts'

export const DUREE_SIGNALEMENT_JOURS = 14
export const NOTIFICATIONS_MAX = 2
const HAUSSE_QUI_RENOTIFIE = 10
const ANCIENNETE_QUI_NOTIFIE_MS = 24 * 3_600_000

const prefixeVoix = (service: string, jour: string) => `retard:${service}:${jour}:`

/** Voix et retrait passent l'un après l'autre : sans cela une voix modifie et annonce un retrait. */
async function verrouiller(tx: Sql, service: string, jour: string): Promise<void> {
  await tx`select pg_advisory_xact_lock(hashtext(${prefixeVoix(service, jour)}))`
}

export async function estAnnule(service: string, jour: string, db: Sql = base()): Promise<boolean> {
  const [l] = await db`
    select 1 from signalement_retard
    where service = ${service} and jour = ${jour} and annule_le is not null
  `
  return Boolean(l)
}

export async function effacerTraces(hash: string, db: Sql = base()): Promise<void> {
  await db`delete from ephemere where cle like ${'retard:%:' + hash}`
  await db`delete from debit where ip_hash like ${'retard-service:%:' + hash}`
}

export async function lireInscrit(
  hash: string,
  db: Sql = base(),
): Promise<{ bus: string[]; creeLe: Date } | null> {
  const [l] = await db`select bus, cree_le from abonnement where endpoint_hash = ${hash}`
  return l ? { bus: l.bus as string[], creeLe: l.cree_le as Date } : null
}

export interface Voix {
  service: string
  jour: string
  minutes: number
  hash: string
  bus: string
  abonneDepuis: Date
  maintenant: Date
  expireLe: Date
}

/**
 * Compte une voix et dit s'il faut prévenir les autres abonnés du bus.
 *
 * Sous verrou : deux parents au même arrêt écrivent à la même seconde, et sans lui les deux
 * enverraient la première notification.
 *
 * Seule l'écriture d'un abonnement de plus de 24 heures déclenche un envoi : un endpoint se
 * fabrique par script, un endpoint vieux d'un jour coûte un jour.
 */
export async function enregistrerVoix(v: Voix, db: Sql = base()): Promise<boolean> {
  return db.begin(async (tx) => {
    const sql = tx as unknown as Sql
    await verrouiller(sql, v.service, v.jour)
    // Relu ligne verrouillée : un désabonnement simultané passe avant et la voix ne s'écrit
    // pas, ou passe après et l'efface.
    const [inscrit] = await sql`
      select 1 from abonnement
      where endpoint_hash = ${v.hash} and bus @> ${sql.json([v.bus])}
      for share
    `
    if (!inscrit) return false
    const [connu] = await sql`
      select annule_le, notifications, minutes_notifiees from signalement_retard
      where service = ${v.service} and jour = ${v.jour}
    `
    if (connu?.annule_le) return false

    const [voix] = await sql`
      insert into ephemere (cle, valeur, expire_le)
      values (${prefixeVoix(v.service, v.jour) + v.hash}, ${sql.json(1)}, ${v.expireLe})
      on conflict (cle) do update
        set valeur = to_jsonb((ephemere.valeur #>> '{}')::int + 1),
            expire_le = excluded.expire_le
      returning (xmax = 0) as nouvelle
    `
    await sql`
      insert into signalement_retard (service, jour, minutes, signale_le, mis_a_jour_le, expire_le)
      values (${v.service}, ${v.jour}, ${v.minutes}, ${v.maintenant}, ${v.maintenant}, ${v.expireLe})
      on conflict (service, jour) do update
        set minutes = excluded.minutes,
            mis_a_jour_le = excluded.mis_a_jour_le,
            expire_le = excluded.expire_le,
            voix = signalement_retard.voix + ${voix.nouvelle ? 1 : 0}
    `

    const ancien = v.maintenant.getTime() - v.abonneDepuis.getTime() >= ANCIENNETE_QUI_NOTIFIE_MS
    const dejaEnvoyees = (connu?.notifications as number | undefined) ?? 0
    const aDire =
      dejaEnvoyees === 0 ||
      v.minutes >= (connu!.minutes_notifiees as number) + HAUSSE_QUI_RENOTIFIE
    if (!ancien || !aDire || dejaEnvoyees >= NOTIFICATIONS_MAX) return false

    await sql`
      update signalement_retard
         set notifications = notifications + 1, minutes_notifiees = ${v.minutes}
       where service = ${v.service} and jour = ${v.jour}
    `
    return true
  }) as Promise<boolean>
}

/**
 * Les abonnés du bus. `sansLesVoix` écarte ceux qui ont signalé ou confirmé : ils savent.
 * C'est le seul endroit où les voix sont rapprochées de `abonnement`.
 */
export async function destinataires(
  bus: string,
  service: string,
  jour: string,
  sansLesVoix: boolean,
  db: Sql = base(),
): Promise<Abonnement[]> {
  const horsVoix = db`and not exists (
    select 1 from ephemere e where e.cle = ${prefixeVoix(service, jour)}::text || a.endpoint_hash
  )`
  const lignes = await db`
    select * from abonnement a
    where a.bus @> ${db.json([bus])} ${sansLesVoix ? horsVoix : db``}
    order by a.cree_le
  `
  return lignes.map(versAbonnement)
}

export interface Signalement {
  service: string
  jour: string
  minutes: number
  voix: number
  signale_le: Date
  mis_a_jour_le: Date
  expire_le: Date
  notifications: number
  annule_le: Date | null
  annule_par: string | null
}

const colonnes = (db: Sql) => db`
  service, jour::text as jour, minutes, voix, signale_le, mis_a_jour_le, expire_le,
  notifications, annule_le, annule_par
`

/** Les signalements du jour dont la fenêtre n'est pas close, annulés compris. */
export async function signalementsActifs(
  jour: string,
  maintenant: Date,
  db: Sql = base(),
): Promise<Signalement[]> {
  return db<Signalement[]>`
    select ${colonnes(db)} from signalement_retard
    where jour = ${jour} and expire_le > ${maintenant}
    order by service
  `
}

/** Tout ce qui est encore gardé, pour l'onglet de la commune. */
export async function signalementsGardes(
  maintenant: Date,
  db: Sql = base(),
): Promise<Signalement[]> {
  return db<Signalement[]>`
    select ${colonnes(db)} from signalement_retard
    where expire_le > ${maintenant}::timestamptz - make_interval(days => ${DUREE_SIGNALEMENT_JOURS})
    order by signalement_retard.jour desc, service
  `
}

/** `null` si aucun signalement de ce service n'est ouvert et non annulé. */
export async function annulerSignalement(
  service: string,
  jour: string,
  maintenant: Date,
  par: string,
  db: Sql = base(),
): Promise<Signalement | null> {
  return db.begin(async (tx) => {
    const sql = tx as unknown as Sql
    await verrouiller(sql, service, jour)
    const [retire] = await sql<Signalement[]>`
      update signalement_retard set annule_le = ${maintenant}, annule_par = ${par}
       where service = ${service} and jour = ${jour}
         and expire_le > ${maintenant} and annule_le is null
      returning ${colonnes(sql)}
    `
    return retire ?? null
  }) as Promise<Signalement | null>
}

export async function purgerSignalements(db: Sql = base()): Promise<number> {
  const efface = await db`
    delete from signalement_retard
    where expire_le < now() - make_interval(days => ${DUREE_SIGNALEMENT_JOURS})
  `
  return efface.count
}
