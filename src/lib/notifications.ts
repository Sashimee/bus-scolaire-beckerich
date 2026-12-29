import { URL_API } from '../config'

export const CLE_PREFERENCE = 'bus-beckerich.notifications-preference'

const DELAI_RESILIATION_MS = 5000
/** Ce que le parent accepte de recevoir. Le serveur filtre sur cette valeur. */
export type Preference = 'urgences' | 'urgences-rappels' | 'tout'

export const PREFERENCES: Preference[] = ['urgences', 'urgences-rappels', 'tout']

export function preferenceInitiale(): Preference {
  try {
    const v = localStorage.getItem(CLE_PREFERENCE)
    return PREFERENCES.includes(v as Preference) ? (v as Preference) : 'urgences-rappels'
  } catch {
    return 'urgences-rappels'
  }
}

/** Borne de tout le désabonnement lors d'un effacement : le rechargement qui suit ne doit jamais l'attendre indéfiniment. */
export const DELAI_RESILIATION_TOTAL_MS = 8000

/**
 * Résilie côté serveur PUIS côté navigateur : l'ordre inverse perdrait l'identifiant à supprimer.
 *
 * Un serveur injoignable ne doit pas empêcher le navigateur d'oublier l'abonnement : on
 * le consigne et on poursuit. L'enregistrement resté côté serveur ne sert plus à rien,
 * et le prochain envoi qui échoue le purgera.
 *
 * `garderSiEchec` conserve l'abonnement quand le serveur n'a rien supprimé, pour pouvoir
 * le redemander. Rend `true` si le serveur a confirmé la suppression.
 */
export async function resilier(
  abonnement: PushSubscription,
  { garderSiEchec = false } = {},
): Promise<boolean> {
  let supprime = false
  try {
    const rep = await fetch(`${URL_API}/desabonner`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ endpoint: abonnement.endpoint }),
      // Absent des navigateurs plus anciens : sans lui, le délai global de l'effacement borne l'attente.
      ...(typeof AbortSignal.timeout === 'function' && {
        signal: AbortSignal.timeout(DELAI_RESILIATION_MS),
      }),
    })
    supprime = rep.ok
  } catch (erreur) {
    console.error('Désabonnement serveur impossible', erreur)
  }
  if (supprime || !garderSiEchec) await abonnement.unsubscribe()
  return supprime
}

/**
 * Résilie l'abonnement push de cet appareil, s'il y en a un.
 *
 * `getRegistration` et non `ready` : `ready` ne se résout jamais sans service worker,
 * et l'effacement qui l'attendrait ne rechargerait jamais la page.
 */
export async function resilierAbonnementAppareil(
  resiliation: (abonnement: PushSubscription) => Promise<unknown> = resilier,
): Promise<void> {
  if (!('serviceWorker' in navigator)) return
  const sw = await navigator.serviceWorker.getRegistration()
  const abonnement = await sw?.pushManager.getSubscription()
  if (abonnement) await resiliation(abonnement)
}
