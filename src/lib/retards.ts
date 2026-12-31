/**
 * Les retards signalés par les parents : ce qui part, quand le renvoyer, quand proposer
 * de signaler, et ce qu'on affiche. Pur : l'horloge et l'état du consentement sont
 * toujours passés par l'appelant.
 *
 * Voir `docs/plan.md`, « Retards signalés — décisions ».
 */
import { etatDuJour, isoDate } from './calendrier'
import { arret, cycleSansBus, planAu, planCouvre, plansConnus } from './donnees'
import { contexteEnfant, enHeure, enMinutes, trajetsDuJour } from './plan'
import { enfantVierge } from './stockage'
import { heureUtile, minutesDuJour } from './aujourdhui'
import type { Perturbation } from './urgences'
import type { Foyer, Plan, Trajet } from './types'
import { JOURS } from './types'

export const MINUTES_RETARD = [5, 10, 15, 20, 30] as const
export type MinutesRetard = (typeof MINUTES_RETARD)[number]

/** Le serveur périme une liste sans nouvelles à 60 jours : on la confirme bien avant. */
const RENVOI_APRES_JOURS = 7
/** Au-delà, « le bus est en retard » ne dit plus rien d'utile. Même borne qu'au serveur. */
const SUITE_SIGNALEMENT_MIN = 45

export interface ChoixBus {
  coches: string[]
  decoches: string[]
}

export interface EnvoiListe {
  /** AAAA-MM-JJ du dernier envoi. */
  jour: string
  /** `valideDu` du plan sous lequel la liste a été calculée. */
  plan: string
  bus: string[]
}

export interface BusPropose {
  id: string
  numero: string
  villages: string[]
}

export interface Signalement {
  service: string
  minutes: number
  plusieurs: boolean
  /** Heure « HH:MM » du dernier signalement. */
  a: string
  statut: 'actif' | 'annule'
  expire_le: string
}

/**
 * Le plan dont les bus sont proposés : celui en cours, sinon le prochain. Pendant les
 * vacances entre deux plans, c'est celui de la rentrée qui compte.
 */
export function planDeReference(date: string, plans: Plan[] = plansConnus()): Plan {
  return plans.find((p) => p.valideAu >= date) ?? plans[plans.length - 1]
}

export function busProposes(plan: Plan): BusPropose[] {
  const villages = new Map<string, Set<string>>()
  for (const ligne of plan.lignes) {
    if (!ligne.bus) continue
    const vus = villages.get(ligne.bus) ?? new Set<string>()
    villages.set(ligne.bus, vus)
    for (const s of ligne.services) {
      for (const a of s.arrets) if (a.desservi !== false) vus.add(arret(a.arret).village)
    }
  }
  return [...villages]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([id, v]) => ({ id, numero: id.replace('bus-', ''), villages: [...v] }))
}

/**
 * Les bus du foyer, d'après l'adresse du domicile et le cycle de chaque enfant seuls.
 *
 * On calcule sur un enfant vierge et à la date de début du plan : une liste qui suivrait
 * les repas, les jours de présence ou la date d'ouverture dirait au serveur quels jours
 * un enfant prend le bus.
 */
export function busCalcules(foyer: Foyer, plan: Plan): string[] {
  const { adresse } = foyer
  if (!adresse) return []
  const trouves = new Set<string>()
  for (const { cycle } of foyer.enfants) {
    if (cycleSansBus(cycle)) continue
    const ctx = contexteEnfant(enfantVierge('retards', '', cycle), adresse, plan.valideDu)
    if (!ctx) continue
    for (const jour of JOURS) {
      for (const trajet of trajetsDuJour(ctx, jour).trajets) {
        if (!trajet.concerneParent) continue
        for (const { ligne } of [trajet, ...trajet.alternatives]) {
          if (ligne.bus) trouves.add(ligne.bus)
        }
      }
    }
  }
  return [...trouves].sort()
}

/** Les choix faits à la main par-dessus le calcul, limités aux bus que le plan connaît. */
export function listeDesBus(calcules: string[], choix: ChoixBus, plan: Plan): string[] {
  return busProposes(plan)
    .map((b) => b.id)
    .filter(
      (id) => !choix.decoches.includes(id) && (calcules.includes(id) || choix.coches.includes(id)),
    )
}

export function choixDepuis(selection: string[], calcules: string[]): ChoixBus {
  return {
    coches: selection.filter((b) => !calcules.includes(b)),
    decoches: calcules.filter((b) => !selection.includes(b)),
  }
}

export function memeListe(a: string[], b: string[]): boolean {
  return a.length === b.length && a.every((x) => b.includes(x))
}

const joursEntre = (du: string, au: string) =>
  Math.round((Date.parse(au) - Date.parse(du)) / 86_400_000)

/** Une horloge revenue en arrière ou une date illisible ne prouvent aucun envoi récent. */
export function dateRecente(jour: string | undefined, aujourdhui: string): boolean {
  const ecart = joursEntre(jour ?? '', aujourdhui)
  return ecart >= 0 && ecart <= RENVOI_APRES_JOURS
}

export function doitRenvoyer(envoi: EnvoiListe | null, actuel: EnvoiListe): boolean {
  if (!envoi) return true
  return (
    envoi.plan !== actuel.plan ||
    !memeListe(envoi.bus, actuel.bus) ||
    !dateRecente(envoi.jour, actuel.jour)
  )
}

/** `null` quand la réponse n'est pas la liste attendue : « indisponible », jamais « aucun ». */
export function lireSignalements(brut: unknown): Signalement[] | null {
  const liste = (brut as { retards?: unknown } | null)?.retards
  if (!Array.isArray(liste)) return null
  return liste.filter(
    (s): s is Signalement =>
      typeof s?.service === 'string' &&
      (MINUTES_RETARD as readonly number[]).includes(s.minutes) &&
      typeof s.plusieurs === 'boolean' &&
      /^\d\d:\d\d$/.test(s.a) &&
      (s.statut === 'actif' || s.statut === 'annule') &&
      !Number.isNaN(Date.parse(s.expire_le)),
  )
}

export function signalementDuService(
  liste: Signalement[],
  service: string,
  maintenant: Date,
): Signalement | undefined {
  return liste.find((s) => s.service === service && Date.parse(s.expire_le) > maintenant.getTime())
}

/** L'heure à l'arrêt du foyer si le retard se maintient ; `null` si le plan n'en publie pas. */
export function heureSiRetard(prevu: string | null, minutes: number): string | null {
  const depart = enMinutes(prevu)
  return depart === null ? null : enHeure(depart + minutes)
}

export interface DemandeSignalement {
  trajet: Trajet
  maintenant: Date
  /** L'interrupteur du consentement. */
  actif: boolean
  /** La liste que le serveur a acceptée : hors d'elle, il ignore le signalement. */
  busInscrits: string[]
  /** Les perturbations du jour publiées par la commune. */
  perturbations: Perturbation[]
  signalement?: Signalement
}

export function peutSignaler(d: DemandeSignalement): boolean {
  const { trajet, maintenant, signalement } = d
  const bus = trajet.ligne.bus
  if (!d.actif || !bus || !d.busInscrits.includes(bus) || !trajet.concerneParent) return false
  if (signalement?.statut === 'annule') return false

  const jour = isoDate(maintenant)
  if (!planCouvre(jour) || !etatDuJour(maintenant).ecole) return false

  const prevu = enMinutes(heureUtile(trajet))
  const ecoule = minutesDuJour(maintenant) - (prevu ?? 0)
  if (prevu === null || ecoule < 0 || ecoule >= SUITE_SIGNALEMENT_MIN) return false

  const service = planAu(jour)
    .lignes.flatMap((l) => l.services)
    .find((s) => s.id === trajet.serviceId)
  const desservis = service?.arrets.filter((a) => a.desservi !== false) ?? []
  // Sans heure au terminus, le serveur n'accepte rien sur ce service.
  if (!desservis.at(-1)?.heure) return false

  return !d.perturbations.some(
    (p) =>
      (p.type === 'annulation' || p.type === 'arret-deplace') &&
      (!p.ligne || p.ligne === trajet.ligne.id) &&
      (!p.service || p.service === trajet.serviceId) &&
      (!p.arret || desservis.some((a) => a.arret === p.arret)),
  )
}
