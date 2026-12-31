/**
 * Les retards signalés, vus par la commune : la liste gardée par le serveur, le retrait,
 * et les inscrits par bus.
 */
import { appeler, ErreurEdition } from './edition'
import type { Abonnes } from './edition'
import type { SessionCompte } from './comptes'
import { planAu } from './donnees'
import type { Periode } from './types'

export interface SignalementCommune {
  service: string
  /** AAAA-MM-JJ. */
  jour: string
  minutes: number
  plusieurs: boolean
  signale_le: string
  mis_a_jour_le: string
  /** Nombre d'avis partis vers les parents, pas de destinataires. */
  notifications: number
  annule_par: string | null
  statut: 'actif' | 'annule' | 'termine'
}

/** Une tranche d'appareils : le serveur ne donne jamais de total exact. */
export interface TrancheBus {
  bus: string
  min: number
  max: number
}

export interface AbonnesAvecBus extends Abonnes {
  /** Absent pour un compte sans la capacité `perturbations`. */
  parBus?: TrancheBus[]
}

export async function lireRetards(session: SessionCompte): Promise<SignalementCommune[]> {
  const { retards } = await appeler<{ retards?: unknown }>('/edition/retards', session)
  // Une réponse inattendue ne doit pas passer pour « aucun signalement ».
  if (!Array.isArray(retards)) throw new ErreurEdition('inconnu')
  return retards as SignalementCommune[]
}

export async function retirerRetard(session: SessionCompte, service: string): Promise<void> {
  await appeler(`/edition/retards/${encodeURIComponent(service)}`, session, { methode: 'DELETE' })
}

/** La clé de la phrase qui explique un échec de lecture ou de retrait. */
export function cleErreurRetards(erreur: unknown, geste: 'lecture' | 'retrait'): string {
  const { motif, detail } = erreur instanceof ErreurEdition ? erreur : new ErreurEdition('inconnu')
  if (motif === 'session-expiree') return 'commune.erreur.sessionExpiree'
  if (motif === 'capacite-refusee') return 'retardsCommune.droits'
  if (detail === 'retard-inconnu-ou-termine') return 'retardsCommune.dejaClos'
  return geste === 'lecture' ? 'retardsCommune.echec' : 'retardsCommune.retraitEchec'
}

/** `null` pour un service que le plan de ce jour-là ne connaît pas. */
export function descriptionService(
  service: string,
  jour: string,
): { nom: string; periode: Periode } | null {
  for (const ligne of planAu(jour).lignes) {
    const trouve = ligne.services.find((s) => s.id === service)
    if (trouve) return { nom: ligne.nom, periode: trouve.periode }
  }
  return null
}
