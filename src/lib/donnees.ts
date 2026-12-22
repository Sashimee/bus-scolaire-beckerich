/**
 * Chargement et indexation des données statiques.
 *
 * Les fichiers JSON de `src/data/` sont la seule source de vérité : aucun horaire,
 * aucune coordonnée et aucune règle ne doit être écrite en dur ailleurs dans le code.
 */
import planJson from '../data/plan-2025-2026.json'
import arretsJson from '../data/arrets.json'
import ecolesJson from '../data/ecoles.json'
import vacancesJson from '../data/vacances-lu.json'
import transportJson from '../data/transport-a-la-demande.json'
import type {
  Arret,
  Creneau,
  Cycle,
  CycleScolaire,
  MaisonRelais,
  Plan,
  RepartitionDatee,
  SiteScolaire,
  TransportALaDemande,
} from './types'

/**
 * Le plan de référence. `let` et non `const` : depuis le lot 25, il peut être REMPLACÉ
 * au démarrage par la version publiée en base (voir `remplacerPlan`), le fichier
 * embarqué servant de graine et de repli hors ligne.
 *
 * Ce remplacement est un choix sûr et vérifié : AUCUN module ne lit `plan` au moment de
 * son chargement — toutes les lectures sont dans des fonctions ou des rendus, donc
 * postérieures au remplacement, qui a lieu AVANT le montage de React. Les index
 * précalculés ci-dessous portent sur `arrets`/`cycles`/`sites`, jamais sur `plan` :
 * les échanger n'invalide donc rien. Un binding `let` d'un module ES est vivant : les
 * `import { plan }` voient la nouvelle valeur dès la réaffectation.
 */
export let plan = planJson as unknown as Plan

/** Remplace le plan de référence. Appelé une seule fois, au démarrage, avant le montage. */
export function remplacerPlan(nouveau: Plan): void {
  plan = nouveau
}

export const arrets: Arret[] = (arretsJson as unknown as { arrets: Arret[] }).arrets

const ecoles = ecolesJson as unknown as {
  cycles: CycleScolaire[]
  sites: SiteScolaire[]
  repartitionsDatees: RepartitionDatee[]
  maisonRelais: MaisonRelais
}

export const cycles = ecoles.cycles
export const sites = ecoles.sites
export const maisonRelais = ecoles.maisonRelais

/** Service de transport à la demande. Voir `src/data/transport-a-la-demande.json`. */
export const transportALaDemande = transportJson as unknown as TransportALaDemande

export interface AnneeVacances {
  anneeScolaire: string
  debut: string
  fin: string
  /** Seules certaines périodes sont renseignées : ne rien affirmer en dehors. */
  partiel?: boolean
  vacances: { id: string; du: string; au: string }[]
  feries: { id: string; date: string }[]
}

export const vacances = vacancesJson as unknown as {
  source: { url: string; intitule: string; dateReleve: string }
  annees: AnneeVacances[]
}

const parArretId = new Map(arrets.map((a) => [a.id, a]))
const parCycleId = new Map(cycles.map((c) => [c.id, c]))
const parSiteId = new Map(sites.map((s) => [s.id, s]))

/** Récupère un arrêt par identifiant. Lève si l'identifiant est inconnu : une donnée
 *  incohérente doit échouer bruyamment au développement plutôt que silencieusement. */
export function arret(id: string): Arret {
  const a = parArretId.get(id)
  if (!a) throw new Error(`Arrêt inconnu : ${id}`)
  return a
}

export function cycleScolaire(id: Cycle): CycleScolaire {
  const c = parCycleId.get(id)
  if (!c) throw new Error(`Cycle inconnu : ${id}`)
  return c
}

export function site(id: string): SiteScolaire {
  const s = parSiteId.get(id)
  if (!s) throw new Error(`Site scolaire inconnu : ${id}`)
  return s
}

/** Le site scolaire fréquenté par un cycle donné. */
export function siteDuCycle(id: Cycle): SiteScolaire {
  return site(cycleScolaire(id).site)
}

/** Les cycles qui n'empruntent pas le bus scolaire, et qu'on ne propose donc pas. Ils
 *  restent dans `ecoles.json` : un lien de partage ancien peut en porter un, et il faut
 *  alors savoir où l'enfant est scolarisé. */
const CYCLES_SANS_BUS: Cycle[] = ['precoce']

/** Ce cycle est-il privé de transport scolaire ? À consulter par le moteur AVANT de
 *  chercher un bus : sans quoi le plan en trouve, et l'application affirme du faux. */
export function cycleSansBus(id: Cycle): boolean {
  return CYCLES_SANS_BUS.includes(id)
}

/** Les cycles offerts au choix d'un parent, `actuel` en tête s'il n'en fait plus partie
 *  — sans quoi une liste déroulante afficherait un cycle que l'enfant n'a pas. */
export function cyclesProposes(actuel: Cycle): Cycle[] {
  const proposes = cycles.map((c) => c.id).filter((id) => !CYCLES_SANS_BUS.includes(id))
  return proposes.includes(actuel) ? proposes : [actuel, ...proposes]
}

/**
 * La répartition des cycles et la maison relais en vigueur à une date (AAAA-MM-JJ).
 *
 * `cycles` et `maisonRelais` restent la répartition d'avant le campus, celle que le plan
 * 2025/2026 dessert : y lire la répartition du campus ôterait tous ses trajets au
 * cycle 1. Le moteur ne passera par cette fonction qu'avec le plan du campus.
 */
export function repartitionAu(date: string): { cycles: CycleScolaire[]; maisonRelais: MaisonRelais } {
  let enVigueur = cycles
  let relais = maisonRelais
  const parDate = [...ecoles.repartitionsDatees].sort((a, b) => a.du.localeCompare(b.du))
  for (const r of parDate) {
    if (r.du > date) break
    // Lèvent sur un identifiant inconnu : une faute de frappe ici ôterait en silence
    // l'école d'un cycle le jour où la répartition prend effet.
    for (const c of r.cycles) {
      cycleScolaire(c.id)
      site(c.site)
      arret(c.arretEcole)
    }
    const change = new Map(r.cycles.map((c) => [c.id, c]))
    enVigueur = enVigueur.map((c) => ({ ...c, ...change.get(c.id) }))
    if (r.maisonRelais) {
      relais = { ...relais, ...r.maisonRelais }
      arret(relais.arret)
    }
  }
  return { cycles: enVigueur, maisonRelais: relais }
}

/** L'arrêt « école » desservi pour un cycle donné. */
export function arretEcoleDuCycle(id: Cycle): Arret {
  return arret(cycleScolaire(id).arretEcole)
}

/** Les heures de cours d'un cycle. Elles varient d'un site à l'autre : un enfant de
 *  Noerdange sort à 12:05, un enfant de Beckerich à 12:00. */
export function horairesDuCycle(id: Cycle): { matin: Creneau; apresMidi: Creneau } {
  const h = plan.horairesEcole.parCycle[id]
  if (!h) throw new Error(`Horaires de cours inconnus pour le cycle : ${id}`)
  return h
}

/** L'incertitude déclarée dans le plan, si elle existe. */
export function incertitude(id: string) {
  return plan.incertitudes.find((i) => i.id === id)
}

/** État d'origine des arrêts, conservé pour pouvoir revenir en arrière. */
const arretsOrigine = new Map(arrets.map((a) => [a.id, { coord: a.coord, precision: a.precision }]))

/**
 * Applique des corrections de position venues du fichier des urgences.
 *
 * On modifie les objets en place plutôt que de faire circuler les corrections dans
 * tout le moteur : les arrêts sont un singleton, et cette mutation contenue évite de
 * complexifier une dizaine de signatures pour un cas rare. Les positions d'origine
 * sont mémorisées, si bien que retirer une correction restaure l'état initial.
 *
 * Renvoie le nombre d'arrêts effectivement déplacés, ce qui permet à l'interface de
 * savoir qu'elle doit recalculer les trajets.
 */
export function appliquerCorrectionsArrets(
  corrections: { arret: string; coord: [number, number] }[],
): number {
  const corriges = new Map(corrections.map((c) => [c.arret, c.coord]))
  let modifies = 0

  for (const a of arrets) {
    const origine = arretsOrigine.get(a.id)!
    const cible = corriges.get(a.id) ?? origine.coord

    if (a.coord[0] !== cible[0] || a.coord[1] !== cible[1]) {
      // `coord` est typé en lecture seule pour le reste de l'application ; c'est ici,
      // et uniquement ici, qu'on assume l'écriture.
      ;(a as { coord: readonly [number, number] }).coord = cible
      modifies++
    }

    // Une position corrigée à la main est par définition vérifiée ; en l'absence de
    // correction, on restaure la précision d'origine plutôt que de la laisser
    // faussement à « vérifiée ».
    a.precision = corriges.has(a.id) ? 'verifiee' : origine.precision
  }
  return modifies
}
