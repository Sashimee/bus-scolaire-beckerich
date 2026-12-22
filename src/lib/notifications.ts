import { URL_API } from '../config'

export const CLE_PREFERENCE = 'bus-beckerich.notifications-preference'

const DELAI_RESILIATION_MS = 5000

/**
 * Résilie côté serveur PUIS côté navigateur : l'ordre inverse perdrait l'identifiant à supprimer.
 *
 * Un serveur injoignable ne doit pas empêcher le navigateur d'oublier l'abonnement : on
 * le consigne et on poursuit. L'enregistrement resté côté serveur ne sert plus à rien,
 * et le prochain envoi qui échoue le purgera.
 */
export async function resilier(abonnement: PushSubscription): Promise<void> {
  try {
    await fetch(`${URL_API}/desabonner`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ endpoint: abonnement.endpoint }),
      signal: AbortSignal.timeout(DELAI_RESILIATION_MS),
    })
  } catch (erreur) {
    console.error('Désabonnement serveur impossible', erreur)
  }
  await abonnement.unsubscribe()
}

/**
 * Résilie l'abonnement push de cet appareil, s'il y en a un.
 *
 * `getRegistration` et non `ready` : `ready` ne se résout jamais sans service worker,
 * et l'effacement qui l'attendrait ne rechargerait jamais la page.
 */
export async function resilierAbonnementAppareil(): Promise<void> {
  if (!('serviceWorker' in navigator)) return
  const sw = await navigator.serviceWorker.getRegistration()
  const abonnement = await sw?.pushManager.getSubscription()
  if (abonnement) await resilier(abonnement)
}
