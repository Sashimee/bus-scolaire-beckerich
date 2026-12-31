/**
 * La notification d'une perturbation, due tant qu'elle n'est pas partie (#133).
 *
 * La marque s'écrit avec la publication et se retire **avant** l'envoi, d'un seul
 * `delete` : de deux processus, un seul l'obtient. Le prix est qu'une mort en cours
 * d'envoi laisse les appareils restants sans annonce. L'autre ordre ferait resonner
 * tous ceux déjà servis : le `tag` remplace la bannière, mais `renotify` la fait
 * sonner de nouveau.
 *
 * Sans marque, rien ne part : ce qui était en base avant elle a déjà été annoncé.
 */
import { envoyer, type Resultat } from './envois.ts'
import { importerClesVapid } from './push.js'
import { HEURE_MAX, HEURE_MIN, momentLocal } from './rappels.js'
import * as abonnements from './stockage/abonnements.ts'
import { base, baseConfiguree, type Sql } from './stockage/client.ts'
import { ecrireEphemere, lireEphemere, supprimerEphemere } from './stockage/ephemeres.ts'
import { listerPerturbations } from './stockage/publications.ts'

const PREFIXE = 'envoi-du:'
/** Large : c'est `au`, relu à l'envoi, qui décide s'il est trop tard. */
const DUREE_MARQUE_S = 366 * 86_400

/**
 * Titres des notifications, par type de perturbation. Repris à l'identique du workflow
 * `notifier.yml` qu'ils remplacent — la publication et l'envoi étaient deux opérations
 * (écriture GitHub, puis Action déclenchée sur push) ; ils n'en font plus qu'une.
 */
const TITRES: Record<string, string> = {
  annulation: 'Bus annulé',
  retard: 'Bus en retard',
  'arret-deplace': 'Arrêt déplacé',
  message: 'Information bus scolaire',
}

export type Envoi = (Resultat & { total: number }) | { erreur: string }

const enCours = new Set<Promise<unknown>>()
let cleSignalee = false

export function marquerDue(id: string, db: Sql): Promise<void> {
  return ecrireEphemere(PREFIXE + id, true, DUREE_MARQUE_S, db)
}

export function oublierDue(id: string, db: Sql = base()): Promise<void> {
  return supprimerEphemere(PREFIXE + id, db)
}

/** `null` : rien n'était dû, ou un autre s'en charge. */
export function notifierSiDue(id: string, maintenant: Date): Promise<Envoi | null> {
  return suivre(
    envoyerSiDue(id, maintenant).catch((e) => {
      console.log(`notification perturbation ${id} : échec — ${e?.stack ?? e}`)
      return { erreur: String(e) }
    }),
  )
}

/** Ce que l'arrêt du serveur doit attendre avant de fermer la base. */
function suivre<T>(travail: Promise<T>): Promise<T> {
  enCours.add(travail)
  return travail.finally(() => enCours.delete(travail))
}

async function envoyerSiDue(id: string, maintenant: Date): Promise<Envoi | null> {
  if (!(await lireEphemere(PREFIXE + id))) return null

  // Tout ce qui peut manquer se vérifie avant de prendre la marque : après, elle est perdue.
  await importerClesVapid(process.env.VAPID_JWK)
  const liste = await abonnements.tous()

  // La perturbation se relit APRÈS la prise, pour annoncer sa dernière correction. Une
  // transaction : une relecture en échec rend la marque.
  const p = await base().begin(async (t) => {
    const tx = t as unknown as Sql
    const prise = await tx`delete from ephemere where cle = ${PREFIXE + id} returning cle`
    if (!prise.length) return null
    return (await listerPerturbations(tx)).find((q: any) => q.id === id) as any
  })

  const { iso, heure } = momentLocal(maintenant)
  if (!p?.message?.fr || p.au < iso || (p.au === iso && heure >= HEURE_MAX)) return null

  const resultat = await envoyer(
    {
      id: p.id,
      titre: TITRES[p.type] ?? 'Bus scolaire Beckerich',
      corps: p.message.fr,
      gravite: p.gravite,
      url: './',
    },
    liste,
  )
  console.log(
    `notification perturbation ${id} : ${resultat.envoyees} envoyée(s), ` +
      `${resultat.echecs} échec(s), ${resultat.purgees} purgée(s), sur ${liste.length}`,
  )
  return { ...resultat, total: liste.length }
}

/** Au démarrage puis chaque minute : ce qu'une mort ou une coupure a laissé dû. */
export function reprendreNotifications(maintenant: Date = new Date()): Promise<void> {
  // Suivie d'un bloc : entre deux perturbations, aucun envoi n'est à attendre.
  return suivre(reprendre(maintenant))
}

async function reprendre(maintenant: Date): Promise<void> {
  if (!baseConfiguree()) return
  // La reprise n'a pas à réveiller un téléphone la nuit : elle attend le matin.
  const { heure } = momentLocal(maintenant)
  if (heure < HEURE_MIN || heure >= HEURE_MAX) return

  const marques = await base()`
    select cle from ephemere where starts_with(cle, ${PREFIXE}) and expire_le > now()
  `
  if (!marques.length) return

  // Une clé illisible vaut pour toutes les marques : la dire une fois, pas chaque minute.
  try {
    await importerClesVapid(process.env.VAPID_JWK)
    cleSignalee = false
  } catch (e) {
    if (!cleSignalee) console.log(`reprise des notifications : ${(e as Error).message}`)
    cleSignalee = true
    return
  }
  for (const { cle } of marques) await notifierSiDue(cle.slice(PREFIXE.length), maintenant)
}

export async function attendreNotifications(annoncer?: () => void): Promise<void> {
  if (enCours.size) annoncer?.()
  while (enCours.size) await Promise.allSettled(enCours)
}
