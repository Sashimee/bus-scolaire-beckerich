/**
 * Client de l'édition gardée par capacité.
 *
 * Ce que faisaient les espaces `/commune` (perturbations, horaires) et `/traductions`
 * par un code personnel passe désormais par un COMPTE à capacités : la session est celle
 * de `lib/comptes`, et chaque publication frappe `/edition/*`. Le serveur revérifie la
 * capacité (`perturbations`, `horaires`, `traductions`) en base à chaque requête — le
 * client, lui, n'a qu'à porter le jeton.
 *
 * Ce module ne connaît donc ni code, ni stockage de session : il ne fait que porter un
 * jeton déjà obtenu (voir `lib/comptes`) vers les routes d'édition, et traduire les
 * refus du serveur en motifs affichables.
 */
import { URL_API } from '../config'
import { ErreurCompte, oublierSession, type SessionCompte } from './comptes'
import type { Modifications, Surcouche } from './traductions'
import type { Perturbation } from './urgences'
import { validerPlan } from './validation'
import type { Plan } from './types'
import { planAu } from './donnees'
import { isoDate } from './calendrier'

export interface EntreeJournal {
  quand: string
  qui: string
  service: string
  action: string
  detail: string
}

/**
 * Motifs d'échec d'une publication, tels qu'ils seront traduits à l'écran.
 *
 * Le serveur répond en identifiants, pas en phrases : c'est l'interface qui décide de la
 * formulation, et la même erreur doit se lire de la même façon dans les cinq langues.
 */
export type MotifEdition =
  | 'session-expiree'
  | 'capacite-refusee'
  /** Le serveur tourne, mais ses secrets ne sont pas posés : l'édition n'existe pas encore. */
  | 'non-activee'
  | 'charge-invalide'
  | 'plan-invalide'
  | 'conflit'
  /** Le plan publié couvre une autre période : le remplacer exige une confirmation explicite. */
  | 'plan-different-publie'
  /** Quelqu'un a publié depuis que l'éditeur a chargé les horaires. */
  | 'horaires-modifies'
  /** Le plan en ligne ne passe pas la validation : l'éditeur ne peut pas l'ouvrir. */
  | 'plan-publie-invalide'
  /** Plafond de publication du compte atteint ; `detail` porte les minutes à attendre. */
  | 'trop-de-publications'
  /** L'envoi dépasse la taille admise : le répéter tel quel ne changera rien. */
  | 'corps-trop-gros'
  | 'reseau'
  | 'inconnu'

/**
 * Suffixe i18n d'un motif, sous `commune.erreur.` — les mêmes clés que du temps des
 * espaces à code, puisque ce sont les mêmes situations vues par le même éditeur.
 */
export function cleErreur(motif: MotifEdition): string {
  switch (motif) {
    case 'session-expiree':
      return 'sessionExpiree'
    case 'capacite-refusee':
      return 'capaciteRefusee'
    case 'non-activee':
      return 'nonActivee'
    case 'conflit':
      return 'conflit'
    case 'corps-trop-gros':
      return 'corpsTropGros'
    case 'reseau':
      return 'reseau'
    default:
      return 'inconnu'
  }
}

export interface Phrase {
  cle: string
  params?: Record<string, number>
}

/**
 * Ce qu'on dit à l'agent d'un refus, qu'il vienne de ce client ou de `lib/comptes` : les
 * crédits et les corrections d'arrêts passent par ce dernier.
 */
export function phraseRefus(erreur: unknown): Phrase {
  const { motif, detail } =
    erreur instanceof ErreurEdition || erreur instanceof ErreurCompte
      ? erreur
      : {
          motif: erreur instanceof Error && erreur.message === 'conflit' ? 'conflit' : 'inconnu',
          detail: undefined,
        }
  if (motif === 'trop-de-publications') {
    return typeof detail === 'number' && Number.isFinite(detail) && detail > 0
      ? { cle: 'commune.erreur.tropDePublications', params: { minutes: Math.ceil(detail) } }
      : { cle: 'commune.erreur.tropDePublicationsSansDuree' }
  }
  return { cle: `commune.erreur.${cleErreur(motif === 'non-configure' ? 'non-activee' : (motif as MotifEdition))}` }
}

/** Détail d'un `plan-different-publie` : les dates de début (AAAA-MM-JJ) des deux plans. */
export interface PlanAutrePeriode {
  publieDepuis: string
  recu: string
}

export class ErreurEdition extends Error {
  motif: MotifEdition
  /** Détail exploitable : liste de problèmes du plan, motifs de validation… */
  detail?: unknown

  constructor(motif: MotifEdition, detail?: unknown) {
    super(motif)
    this.motif = motif
    this.detail = detail
  }
}

export async function appeler<T>(
  chemin: string,
  session: SessionCompte,
  options: { methode?: string; corps?: unknown; delai?: number } = {},
): Promise<T> {
  let reponse: Response
  let donnees: Record<string, unknown>
  const abandon = new AbortController()
  const minuteur = options.delai ? setTimeout(() => abandon.abort(), options.delai) : undefined
  try {
    reponse = await fetch(`${URL_API}${chemin}`, {
      signal: abandon.signal,
      method: options.methode ?? 'GET',
      headers: {
        ...(options.corps ? { 'Content-Type': 'application/json' } : {}),
        Authorization: `Bearer ${session.jeton}`,
      },
      ...(options.corps ? { body: JSON.stringify(options.corps) } : {}),
    })
    // Le délai court jusqu'au dernier octet : un corps qui n'arrive pas figerait l'éditeur.
    donnees = (await reponse.json().catch(() => ({}))) as Record<string, unknown>
  } catch {
    throw new ErreurEdition('reseau')
  } finally {
    clearTimeout(minuteur)
  }
  // Le `catch` du corps avale l'abandon : sans ce test, un 200 tronqué passerait pour publié.
  if (abandon.signal.aborted) throw new ErreurEdition('reseau')

  if (reponse.ok) return donnees as T

  const motif = String(donnees.erreur ?? '')
  // Un jeton que le serveur refuse ne vaut plus rien : le garder ferait rouvrir
  // l'édition comme si l'on était connecté, pour échouer de nouveau à la publication
  // suivante. On l'efface ici, si bien qu'un simple rechargement mène à la connexion.
  if (motif === 'session-expiree') {
    oublierSession()
    throw new ErreurEdition('session-expiree')
  }
  // Au statut : un relais devant le serveur refuse aussi, sans corps lisible.
  if (reponse.status === 413) throw new ErreurEdition('corps-trop-gros')
  if (motif === 'capacite-refusee') throw new ErreurEdition('capacite-refusee')
  // Sans `SECRET_SESSION`, le serveur répond 503 à toute l'édition. Le dire franchement
  // vaut mieux qu'une « erreur inconnue » devant laquelle personne ne sait quoi faire.
  if (motif === 'comptes-non-configures') throw new ErreurEdition('non-activee')
  if (motif === 'charge-invalide') throw new ErreurEdition('charge-invalide', donnees.motifs)
  if (motif === 'plan-invalide') throw new ErreurEdition('plan-invalide', donnees.problemes)
  // Avant le 409 générique : ce refus-là n'est pas une course entre deux éditeurs, et
  // « rechargez la page » ne le lèverait jamais.
  if (motif === 'plan-different-publie') {
    throw new ErreurEdition('plan-different-publie', {
      publieDepuis: String(donnees.publieDepuis ?? ''),
      recu: String(donnees.recu ?? ''),
    } satisfies PlanAutrePeriode)
  }
  if (motif === 'trop-de-publications') {
    throw new ErreurEdition('trop-de-publications', donnees.minutes)
  }
  if (motif === 'horaires-modifies') throw new ErreurEdition('horaires-modifies')
  if (reponse.status === 409) throw new ErreurEdition('conflit')
  throw new ErreurEdition('inconnu', motif)
}

export async function publierPerturbation(
  session: SessionCompte,
  perturbation: Perturbation,
): Promise<void> {
  await appeler('/edition/perturbations', session, {
    methode: 'POST',
    corps: { perturbation },
  })
}

export async function retirerPerturbation(session: SessionCompte, id: string): Promise<void> {
  await appeler(`/edition/perturbations/${encodeURIComponent(id)}`, session, {
    methode: 'DELETE',
  })
}

/** Ce que l'éditeur d'horaires prend pour base : la version lue et, s'il y en a un, le plan publié. */
export interface HorairesPublies {
  version: string
  plan: Plan | null
}

/** Au-delà, un serveur muet est tenu pour injoignable plutôt que de figer l'éditeur. */
export const DELAI_HORAIRES_MS = 15_000

function planLisible(plan: unknown): boolean {
  try {
    return !validerPlan(plan as never).some((p) => p.gravite === 'erreur')
  } catch {
    // Assez mal formé pour faire lever la validation : illisible, l'appelant tranche.
    return false
  }
}

/**
 * Relit les horaires publiés, sans le repli silencieux du démarrage : éditer un autre
 * plan que celui en ligne reviendrait à effacer les corrections des autres.
 */
export async function lireHorairesPublies(): Promise<HorairesPublies> {
  const abandon = new AbortController()
  const minuteur = setTimeout(() => abandon.abort(), DELAI_HORAIRES_MS)
  let reponse: Response
  let recu: { version?: unknown; plan?: unknown } | null
  try {
    reponse = await fetch(`${URL_API}/horaires`, { cache: 'no-store', signal: abandon.signal })
    recu = await reponse.json().catch(() => null)
  } catch {
    throw new ErreurEdition('reseau')
  } finally {
    clearTimeout(minuteur)
  }
  if (!reponse.ok || typeof recu?.version !== 'string') throw new ErreurEdition('inconnu')
  if (recu.version === 'embarque') return { version: recu.version, plan: null }
  if (!planLisible(recu.plan)) {
    // Un plan illisible qu'un autre a remplacé depuis ne doit pas empêcher de corriger
    // celui en vigueur. Le serveur demandera confirmation avant de l'écraser.
    const du = (recu.plan as { valideDu?: unknown } | null | undefined)?.valideDu
    if (typeof du === 'string' && du < planAu(isoDate(new Date())).valideDu) {
      return { version: recu.version, plan: null }
    }
    throw new ErreurEdition('plan-publie-invalide')
  }
  return { version: recu.version, plan: recu.plan as Plan }
}

/** Renvoie la version publiée, base de la publication suivante. */
export async function publierPlan(
  session: SessionCompte,
  plan: unknown,
  resume: string,
  versionBase: string,
  remplacerPlanDu?: string,
): Promise<string> {
  const { version } = await appeler<{ version: string }>('/edition/horaires', session, {
    methode: 'POST',
    delai: DELAI_HORAIRES_MS,
    // La date confirmée ne part que sur confirmation, et c'est celle que l'agent a LUE :
    // si le plan publié a changé entre-temps, le serveur refuse de nouveau.
    corps: { plan, resume, versionBase, ...(remplacerPlanDu ? { remplacerPlanDu } : {}) },
  })
  return version
}

/**
 * Publie des corrections pour UNE langue.
 *
 * On n'envoie que ce qui change, pas la surcouche entière : le serveur relit l'état en
 * ligne et fusionne clé par clé, sous verrou. Deux traducteurs connectés en même temps
 * ne se recouvrent donc plus. Renvoie l'état fusionné, qui devient la nouvelle base.
 */
export async function publierTraductions(
  session: SessionCompte,
  langue: string,
  modifications: Modifications,
): Promise<Surcouche> {
  const { surcouche } = await appeler<{ surcouche: Surcouche }>('/edition/traductions', session, {
    methode: 'POST',
    corps: { langue, modifications },
  })
  return surcouche ?? {}
}

export async function lireJournal(session: SessionCompte): Promise<EntreeJournal[]> {
  const { entrees } = await appeler<{ entrees: EntreeJournal[] }>('/edition/journal', session)
  return entrees ?? []
}

export interface Mesures {
  total: number
  parJour: { jour: string; vues: number }[]
  parChemin: { chemin: string; vues: number }[]
}

/** La fréquentation agrégée des `jours` derniers jours (mesure auto-hébergée, lots 27-28). */
export async function lireMesures(session: SessionCompte, jours = 30): Promise<Mesures> {
  return appeler<Mesures>(`/edition/mesure?jours=${jours}`, session)
}

/**
 * Le compte des abonnements aux notifications.
 *
 * `total` compte des NAVIGATEURS, pas des personnes — l'écran doit le dire, sans quoi
 * le chiffre se lit comme un nombre de familles.
 */
export interface Abonnes {
  total: number
  ayantRecu: number
  parPreference: { preference: string; n: number }[]
  premier: string | null
  dernier: string | null
}

export async function lireAbonnes(session: SessionCompte): Promise<Abonnes> {
  return appeler<Abonnes>('/edition/abonnes', session)
}
