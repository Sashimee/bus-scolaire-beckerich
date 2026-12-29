/**
 * Les abonnements aux notifications.
 *
 * Le serveur ne détient ici aucune donnée de famille : un point de terminaison push
 * est un identifiant d'appareil opaque, émis par Apple, Google ou Mozilla. Ni nom, ni
 * adresse, ni cycle — c'est le premier principe du projet, et il ne change pas parce
 * que le stockage change.
 */
import { base, type Sql } from './client.ts'
import { empreinte } from '../crypto.ts'
import { effacerTraces } from './retards.ts'

/**
 * Ce que chaque abonné accepte de recevoir.
 *
 * `urgences-rappels` est le défaut, y compris pour les abonnements enregistrés avant
 * ce réglage : c'est le compromis que la plupart des parents choisiraient, et il vaut
 * mieux qu'une absence de valeur ne veuille dire « tout » par accident.
 */
export const PREFERENCES = ['urgences', 'urgences-rappels', 'tout'] as const
export const PREFERENCE_DEFAUT = 'urgences-rappels'

/**
 * Les services de push que nous acceptons d'appeler.
 *
 * Un endpoint arrive d'un inconnu — `POST /abonner` n'exige aucun compte — et
 * `envois.ts` en fait un `fetch` à chaque notification. Sans cette liste, n'importe
 * qui faisait émettre au serveur une requête vers l'adresse de son choix, y compris
 * une adresse interne à la VPS, et en relisait le début de la réponse dans le rapport
 * d'envoi. Le sous-domaine varie (`updates.push.services.mozilla.com`,
 * `wns2-*.notify.windows.com`) : on compare donc sur le suffixe, jamais sur l'égalité
 * seule. Voir la réserve R58.
 */
const HOTES_PUSH = [
  'android.googleapis.com',
  'fcm.googleapis.com',
  'web.push.apple.com',
  'push.services.mozilla.com',
  'notify.windows.com',
] as const

/** Vrai si `endpoint` est une URL d'un service de push connu, appelable sans risque. */
export function endpointAcceptable(endpoint: string): boolean {
  let url: URL
  try {
    url = new URL(endpoint)
  } catch {
    return false
  }
  // Un port ou des identifiants dans l'URL ne servent à aucun service de push : les
  // refuser ferme le détournement vers un autre service du même hôte.
  if (url.protocol !== 'https:' || url.port || url.username || url.password) return false
  const hote = url.hostname.toLowerCase()
  return HOTES_PUSH.some((h) => hote === h || hote.endsWith(`.${h}`))
}

export interface Abonnement {
  endpointHash: string
  endpoint: string
  keys: Record<string, string>
  preference: string
}

export const versAbonnement = (l: Record<string, unknown>): Abonnement => ({
  endpointHash: l.endpoint_hash as string,
  endpoint: l.endpoint as string,
  keys: l.cles as Record<string, string>,
  preference: l.preference as string,
})

/**
 * Enregistre ou remplace un abonnement, et renvoie la liste de bus retenue.
 *
 * La clé est dérivée du endpoint : se réabonner ne crée pas de doublon, et rechanger
 * de préférence remplace simplement l'enregistrement. `cree_le` est conservé au
 * remplacement — c'est la date du premier abonnement qui a du sens, pas celle du
 * dernier changement de réglage.
 *
 * `bus` absent laisse la liste INCHANGÉE : un changement de préférence, ou un client resté
 * sur un ancien paquet, l'aurait sinon vidée en silence. Seul `[]` la retire.
 */
export async function enregistrer(
  endpoint: string,
  keys: unknown,
  preference: string,
  db: Sql = base(),
  bus?: string[],
): Promise<string[]> {
  const hash = await empreinte(endpoint)
  const [ligne] = await db`
    insert into abonnement (endpoint_hash, endpoint, cles, preference, bus, bus_vus_le)
    values (
      ${hash}, ${endpoint}, ${db.json((keys ?? {}) as never)}, ${preference},
      ${db.json(bus ?? [])}, ${bus?.length ? db`current_date` : null}
    )
    on conflict (endpoint_hash) do update
      set endpoint = excluded.endpoint,
          cles = excluded.cles,
          preference = excluded.preference
          ${bus ? db`, bus = excluded.bus, bus_vus_le = excluded.bus_vus_le` : db``}
    returning bus
  `
  if (bus && !bus.length) await effacerTraces(hash, db)
  return ligne.bus as string[]
}

export async function supprimerParEndpoint(endpoint: string, db: Sql = base()): Promise<void> {
  await supprimerParHash(await empreinte(endpoint), db)
}

export async function supprimerParHash(hash: string, db: Sql = base()): Promise<void> {
  await db`delete from abonnement where endpoint_hash = ${hash}`
  await effacerTraces(hash, db)
}

/**
 * Une liste sans nouvelles de son appareil depuis plus de 60 jours se vide : un parent qui
 * désinstalle ne passe jamais par l'interrupteur. L'abonnement aux urgences, lui, reste.
 */
export async function perimerListes(db: Sql = base()): Promise<number> {
  const perimees = await db`
    update abonnement set bus = '[]', bus_vus_le = null
     where bus <> '[]' and bus_vus_le < current_date - 60
  `
  return perimees.count
}

/**
 * Les inscrits aux retards par bus, par tranches de 5 : un compte exact dirait à la commune
 * quel bus prennent un ou deux foyers qu'elle connaît. Seuls comptent les abonnements qui ont
 * déjà reçu quelque chose : des endpoints inventés feraient sinon bouger une tranche à volonté.
 * Le sous-comptage est assumé.
 */
export async function tranchesParBus(
  bus: string[],
  db: Sql = base(),
): Promise<{ bus: string; min: number; max: number }[]> {
  const lignes = await db`
    select b, count(*)::int as n
    from abonnement, jsonb_array_elements_text(bus) as b
    where dernier_succes is not null
    group by b
  `
  const comptes = new Map(lignes.map((l) => [l.b as string, l.n as number]))
  return bus.map((b) => {
    const min = Math.floor((comptes.get(b) ?? 0) / 5) * 5
    return { bus: b, min, max: min + 4 }
  })
}

export async function lireParEndpoint(
  endpoint: string,
  db: Sql = base(),
): Promise<Abonnement | null> {
  const lignes = await db`
    select * from abonnement where endpoint_hash = ${await empreinte(endpoint)}
  `
  return lignes.length ? versAbonnement(lignes[0]) : null
}

/**
 * Tous les abonnements.
 *
 * Le Worker devait paginer et découper en lots de dix pour tenir dans dix
 * millisecondes de processeur. Ici, quelques centaines de lignes tiennent en mémoire
 * sans que la question se pose.
 */
export async function tous(db: Sql = base()): Promise<Abonnement[]> {
  const lignes = await db`select * from abonnement order by cree_le`
  return lignes.map(versAbonnement)
}

export async function noterSucces(hash: string, db: Sql = base()): Promise<void> {
  await db`update abonnement set dernier_succes = now() where endpoint_hash = ${hash}`
}

export async function compter(db: Sql = base()): Promise<number> {
  const [ligne] = await db`select count(*)::int as n from abonnement`
  return ligne.n as number
}

/**
 * Le compte des abonnements, pour l'onglet « Abonnés » de `/edition`.
 *
 * Ce que ce nombre N'EST PAS, et que l'écran doit dire : un nombre de personnes. La clé
 * est un hachage du point de terminaison, c'est-à-dire un NAVIGATEUR — le même parent
 * avec son téléphone et son portable compte deux fois. Et un abonnement reste en base
 * jusqu'à ce que le service de push le déclare parti : une application désinstallée
 * compte encore, tant qu'aucun envoi n'a échoué dessus.
 *
 * `ayantRecu` sépare les deux : un abonnement dont `dernier_succes` est nul n'a jamais
 * reçu quoi que ce soit. Tant qu'aucun rappel réel n'est parti (R7), ils le sont tous.
 *
 * Aucun endpoint ne sort d'ici : ce sont des agrégats, comme la fréquentation.
 */
export interface ResumeAbonnements {
  total: number
  ayantRecu: number
  parPreference: { preference: string; n: number }[]
  premier: string | null
  dernier: string | null
}

export async function resume(db: Sql = base()): Promise<ResumeAbonnements> {
  const lignes = await db`
    select preference,
           count(*)::int          as n,
           count(dernier_succes)::int as recu,
           min(cree_le)           as premier,
           max(cree_le)           as dernier
    from abonnement
    group by preference
    order by preference
  `
  const dates = (champ: 'premier' | 'dernier') =>
    lignes.map((l) => l[champ] as Date).filter(Boolean)
  const premiers = dates('premier')
  const derniers = dates('dernier')
  return {
    total: lignes.reduce((n, l) => n + (l.n as number), 0),
    ayantRecu: lignes.reduce((n, l) => n + (l.recu as number), 0),
    parPreference: lignes.map((l) => ({ preference: l.preference as string, n: l.n as number })),
    premier: premiers.length ? new Date(Math.min(...premiers.map(Number))).toISOString() : null,
    dernier: derniers.length ? new Date(Math.max(...derniers.map(Number))).toISOString() : null,
  }
}
