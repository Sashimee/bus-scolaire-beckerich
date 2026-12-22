/**
 * Chargement et indexation des données statiques.
 *
 * Les fichiers JSON de `src/data/` sont la seule source de vérité : aucun horaire,
 * aucune coordonnée et aucune règle ne doit être écrite en dur ailleurs dans le code.
 */
import planAvantCampusJson from '../data/plan-2025-2026.json'
import planCampusJson from '../data/plan-2026-2027-campus.json'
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

const plansEmbarques = [planAvantCampusJson, planCampusJson] as unknown as Plan[]

/**
 * Les plans connus : les deux du paquet, qu'un plan publié en base ou mis en cache
 * REMPLACE s'il a la même date de début (voir `remplacerPlan`). Aucun n'est « le » plan :
 * c'est la date qui choisit (`planAu`), pour que le 2027-01-03 se calcule encore avec les
 * horaires d'avant le campus et le 2027-01-04 avec ceux du campus.
 */
let plans: Plan[] = [...plansEmbarques]

/** La date locale du jour. Recopiée de `calendrier.ts`, qui importe ce module. */
function aujourdhuiIso(): string {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

/**
 * Le plan qui vaut à une date (AAAA-MM-JJ) : celui dont la validité a commencé le plus
 * récemment. Après sa fin il reste le dernier connu — l'application se déclare alors
 * périmée plutôt que de ne plus rien savoir. Avant le premier, c'est le premier.
 */
export function planAu(date: string): Plan {
  const parDebut = [...plans].sort((a, b) => a.valideDu.localeCompare(b.valideDu))
  const enVigueur = parDebut.filter((p) => p.valideDu <= date)
  return enVigueur.length ? enVigueur[enVigueur.length - 1] : parDebut[0]
}

/** Les plans connus, du plus ancien au plus récent, pour ce qui doit raisonner sur
 *  toutes les périodes d'un coup (l'export vers un agenda). */
export function plansConnus(): Plan[] {
  return [...plans].sort((a, b) => a.valideDu.localeCompare(b.valideDu))
}

/** Un plan couvre-t-il cette date ? Hors de toute validité, `planAu` rend le plus proche,
 *  ce qui est mieux que rien mais ne doit pas passer pour une réponse. */
export function planCouvre(date: string): boolean {
  return plans.some((p) => p.valideDu <= date && date <= p.valideAu)
}

function decalerIso(iso: string, jours: number): string {
  const [a, m, j] = iso.split('-').map(Number)
  const d = new Date(a, m - 1, j + jours)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

export interface FenetreBascule {
  /** Le jour où la nouvelle répartition s'applique. */
  du: string
  /** Premier jour où l'avis s'affiche. */
  depuis: string
  /** Dernier jour où l'avis s'affiche. */
  jusquau: string
  /** L'incertitude que la bascule laisse ouverte. */
  incertitude: string
}

/**
 * La bascule dont les familles doivent être prévenues à cette date, ou `null` : de
 * quelques jours avant elle (le parent prépare sa semaine à l'avance) jusqu'à la fin de
 * la fenêtre déclarée dans `ecoles.json`.
 */
export function basculeASignaler(date: string): FenetreBascule | null {
  for (const r of ecoles.repartitionsDatees as RepartitionDatee[]) {
    if (!r.signaler) continue
    const depuis = decalerIso(r.du, -r.signaler.avantJours)
    if (depuis <= date && date <= r.signaler.jusquau) {
      return { du: r.du, depuis, jusquau: r.signaler.jusquau, incertitude: r.signaler.incertitude }
    }
  }
  return null
}

/** Jusqu'où l'école se rejoint à pied à cette date, ou `undefined` : règle d'origine. */
export function ecoleAPiedMaxMinutes(date: string): number | undefined {
  return planAu(date).marche?.ecoleAPiedMaxMinutes
}

/** La borne de marche du plan le plus récent qui en déclare une, pour les pages qui
 *  décrivent la règle sans date (« Limites »). */
export function ecoleAPiedMaxMinutesDeclaree(): number | undefined {
  return [...plans]
    .sort((a, b) => b.valideDu.localeCompare(a.valideDu))
    .find((p) => p.marche)?.marche?.ecoleAPiedMaxMinutes
}

/**
 * Le plan d'aujourd'hui, pour les écrans qui n'ont pas de date à eux (pied de page,
 * page « Plan », éditeurs, serveur). `let` : il change quand un plan est remplacé. Le
 * moteur ne le lit jamais : il passe par `planAu(date)`.
 *
 * Aucun module ne lit `plan` au moment de son chargement : toutes les lectures sont dans
 * des fonctions ou des rendus, postérieures au remplacement, qui a lieu AVANT le montage
 * de React. Un binding `let` d'un module ES est vivant.
 */
export let plan: Plan = planAu(aujourdhuiIso())

/**
 * Remplace le plan de même date de début, ou en ajoute un. Appelé au démarrage, avant le
 * montage : la version publiée l'emporte sur celle du paquet, mais seulement sur sa
 * propre période — publier un plan 2025/2026 ne masque pas celui du campus.
 */
export function remplacerPlan(nouveau: Plan): void {
  plans = [...plans.filter((p) => p.valideDu !== nouveau.valideDu), nouveau]
  plan = planAu(aujourdhuiIso())
}

/** Revient aux plans du paquet : le serveur dit qu'aucun plan n'est publié, un plan gardé
 *  en cache sur l'appareil ne fait donc plus autorité. */
export function restaurerPlansEmbarques(): void {
  plans = [...plansEmbarques]
  plan = planAu(aujourdhuiIso())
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

/** L'arrêt s'il existe encore, sinon `undefined` : une perturbation publiée contre un
 *  ancien plan peut citer un arrêt que le plan courant ne connaît plus, et cela ne doit pas
 *  faire tomber la page. */
export function arretSiConnu(id: string): Arret | undefined {
  return parArretId.get(id)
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

type Repartition = { cycles: CycleScolaire[]; maisonRelais: MaisonRelais }
const repartitionsCalculees = new Map<string, Repartition>()

/**
 * La répartition des cycles et la maison relais en vigueur à une date (AAAA-MM-JJ).
 *
 * `cycles` et `maisonRelais` sont la répartition d'avant le campus, celle que dessert le
 * plan 2025/2026 : y lire celle du campus ôterait tous ses trajets au cycle 1 avant le
 * 2027-01-04. Le moteur et `validerPlan` passent tous deux par cette fonction.
 */
export function repartitionAu(date: string): Repartition {
  const connue = repartitionsCalculees.get(date)
  if (connue) return connue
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
  const resultat = { cycles: enVigueur, maisonRelais: relais }
  repartitionsCalculees.set(date, resultat)
  return resultat
}

/** Les répartitions en vigueur à un moment ou l'autre d'une période : celle du premier
 *  jour, puis chaque changement daté qui tombe avant la fin. */
export function repartitionsPendant(du: string, au: string): Repartition[] {
  const dates = ecoles.repartitionsDatees.map((r) => r.du).filter((d) => d > du && d <= au)
  return [du, ...dates].map(repartitionAu)
}

/** Le cycle tel qu'il est réparti à une date. */
function cycleAu(id: Cycle, date: string): CycleScolaire {
  const c = repartitionAu(date).cycles.find((x) => x.id === id)
  if (!c) throw new Error(`Cycle inconnu : ${id}`)
  return c
}

/** Le site scolaire fréquenté par un cycle à une date. */
export function siteDuCycle(id: Cycle, date: string): SiteScolaire {
  return site(cycleAu(id, date).site)
}

/** L'arrêt « école » desservi pour un cycle à une date. */
export function arretEcoleDuCycle(id: Cycle, date: string): Arret {
  return arret(cycleAu(id, date).arretEcole)
}

/** La maison relais à une date (l'arrêt, l'adresse : le SEA déménage au campus). */
export function maisonRelaisAu(date: string): MaisonRelais {
  return repartitionAu(date).maisonRelais
}

/** Les heures de cours d'un cycle, selon le plan en vigueur à cette date. Elles varient
 *  d'un site à l'autre : un enfant de Noerdange sort à 12:05, un de Beckerich à 12:00. */
export function horairesDuCycle(
  id: Cycle,
  date: string,
): { matin: Creneau; apresMidi: Creneau } {
  const h = planAu(date).horairesEcole.parCycle[id]
  if (!h) throw new Error(`Horaires de cours inconnus pour le cycle : ${id}`)
  return h
}

/** L'incertitude déclarée dans un plan connu, si elle existe. Le plan d'aujourd'hui est
 *  consulté en premier : un identifiant peut se retrouver d'un plan à l'autre. */
export function incertitude(id: string) {
  for (const p of [plan, ...plans]) {
    const trouvee = p.incertitudes.find((i) => i.id === id)
    if (trouvee) return trouvee
  }
  return undefined
}

/** État d'origine des arrêts, conservé pour pouvoir revenir en arrière. */
const arretsOrigine = new Map(arrets.map((a) => [a.id, { coord: a.coord, precision: a.precision }]))

let versionCorrections = 0

/** Change à chaque correction appliquée : les calculs mémorisés sur les arrêts s'en servent pour se périmer. */
export const versionCorrectionsArrets = () => versionCorrections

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
  versionCorrections++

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
