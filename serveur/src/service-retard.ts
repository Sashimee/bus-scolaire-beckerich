/**
 * Ce que le plan dit d'un service : son bus, et s'il prend un signalement à cet instant.
 *
 * Le bus se lit dans le champ `bus` de la ligne, jamais dans un identifiant.
 */
import { planAu, plansConnus } from '../../src/lib/donnees.ts'
import { depuisIso, etatDuJour, jourDeSemaine } from '../../src/lib/calendrier.ts'
import type { Ligne, Plan, Service } from '../../src/lib/types.ts'
import { planEnVigueur } from './rappels-envoi.ts'
import { momentLocal } from './rappels.js'
import { lireDocument, listerPerturbations } from './stockage/publications.ts'

/** Absorbe l'écart d'horloge des téléphones. */
const AVANCE_MIN = 5
const SUITE_MIN = 45

/** Les perturbations de la commune qui ferment un service : son information prime. */
const TYPES_QUI_FERMENT = ['annulation', 'arret-deplace']

/**
 * Les bus des plans en vigueur ou à venir : les seuls auxquels on puisse s'inscrire. Celui du
 * paquet compte aussi : un plan publié sans `bus` refuserait sinon toute inscription.
 */
export async function busConnus(jour: string): Promise<string[]> {
  const publie = (await lireDocument('horaires'))?.contenu as Plan | undefined
  const aVenir = [...plansConnus(), ...(publie ? [publie] : [])].filter((p) => p.valideDu > jour)
  const plans = [await planEnVigueur(jour), planAu(jour), ...aVenir]
  return [...new Set(plans.flatMap((p) => p.lignes.flatMap((l) => (l.bus ? [l.bus] : []))))].sort()
}

export async function trouverService(
  id: string,
  jour: string,
): Promise<{ ligne: Ligne; service: Service; bus: string } | null> {
  const plan = await planEnVigueur(jour)
  for (const ligne of plan.lignes) {
    const service = ligne.services.find((s) => s.id === id)
    if (service) return ligne.bus ? { ligne, service, bus: ligne.bus } : null
  }
  return null
}

const enMinutes = (heure: string) => {
  const [h, m] = heure.split(':').map(Number)
  return h * 60 + m
}

/**
 * Le bus et la fin de fenêtre du service s'il prend un signalement maintenant, `null`
 * sinon — sans dire pourquoi : la route répond la même chose dans tous les cas.
 */
export async function serviceSignalable(
  id: string,
  maintenant: Date,
): Promise<{ bus: string; expireLe: Date } | null> {
  const { iso: jour, minutes } = momentLocal(maintenant)
  const date = depuisIso(jour)
  const jourSemaine = jourDeSemaine(date)
  if (!jourSemaine || !etatDuJour(date).ecole) return null

  const trouve = await trouverService(id, jour)
  if (!trouve || !trouve.service.jours.includes(jourSemaine)) return null
  const { ligne, service, bus } = trouve

  // Sans heure au terminus, la course n'a pas de fin connue : la brochure ne publie que le
  // départ du bus 3, et « en retard » n'y a pas de sens.
  const desservis = service.arrets.filter((a) => a.desservi !== false)
  if (!desservis.at(-1)?.heure) return null
  const passages = desservis.flatMap((a) => (a.heure ? [enMinutes(a.heure)] : []))
  const fin = Math.max(...passages) + SUITE_MIN
  if (minutes < Math.min(...passages) - AVANCE_MIN || minutes >= fin) return null

  const perturbations = await listerPerturbations()
  const fermee = perturbations.some(
    (p) =>
      TYPES_QUI_FERMENT.includes(p.type) &&
      p.du <= jour &&
      jour <= p.au &&
      (!p.ligne || p.ligne === ligne.id) &&
      (!p.service || p.service === service.id) &&
      (!p.arret || desservis.some((a) => a.arret === p.arret)),
  )
  if (fermee) return null

  const minuteEntiere = Math.floor(maintenant.getTime() / 60_000) * 60_000
  return { bus, expireLe: new Date(minuteEntiere + (fin - minutes) * 60_000) }
}
