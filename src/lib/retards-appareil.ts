/**
 * Le consentement aux retards signalés sur cet appareil, et ses échanges avec le serveur.
 *
 * Trois états se lisent dans le stockage, et leur absence veut dire « rien à envoyer » :
 *  — `actif` : la liste suit le foyer ;
 *  — `envoi` sans `actif` : le serveur détient peut-être une liste à retirer ;
 *  — `retrait` : « Tout effacer » n'a pas pu joindre le serveur.
 */
import { URL_API } from '../config'
import { isoDate } from './calendrier'
import { preferenceInitiale, resilier } from './notifications'
import { doitRenvoyer, busCalcules, listeDesBus, memeListe, planDeReference } from './retards'
import type { ChoixBus, EnvoiListe, MinutesRetard } from './retards'
import type { Foyer } from './types'

export const CLE_RETARDS_ACTIF = 'bus-beckerich.retards-actif'
export const CLE_RETARDS_CHOIX = 'bus-beckerich.retards-choix'
export const CLE_RETARDS_ENVOI = 'bus-beckerich.retards-envoi'
export const CLE_RETARDS_RETRAIT = 'bus-beckerich.retards-retrait'
/** Le seul stockage que le service worker sache lire : la langue des notifications. */
export const CACHE_SW = 'bus-beckerich.sw'

const DELAI_MS = 5000

function lire<T>(cle: string): T | null {
  try {
    const brut = localStorage.getItem(cle)
    return brut === null ? null : (JSON.parse(brut) as T)
  } catch {
    return null
  }
}

function ecrire(cle: string, valeur: unknown): void {
  try {
    localStorage.setItem(cle, JSON.stringify(valeur))
  } catch {
    /* stockage indisponible : rien ne sera tenu pour consenti à la prochaine ouverture */
  }
}

function oter(cle: string): void {
  try {
    localStorage.removeItem(cle)
  } catch {
    /* rien à faire */
  }
}

export const retardsActifs = () => lire(CLE_RETARDS_ACTIF) === true
export const retraitDu = () => lire(CLE_RETARDS_RETRAIT) === true

export function choixBus(): ChoixBus {
  const lu = lire<Partial<ChoixBus>>(CLE_RETARDS_CHOIX)
  return {
    coches: Array.isArray(lu?.coches) ? lu.coches : [],
    decoches: Array.isArray(lu?.decoches) ? lu.decoches : [],
  }
}

export function dernierEnvoi(): EnvoiListe | null {
  const lu = lire<EnvoiListe>(CLE_RETARDS_ENVOI)
  return lu && Array.isArray(lu.bus) ? lu : null
}

/** Le serveur détient-il peut-être une liste de ce foyer ? */
export const retraitNecessaire = () => retardsActifs() || dernierEnvoi() !== null || retraitDu()

export const retraitEnAttente = () => retraitDu() || (!retardsActifs() && dernierEnvoi() !== null)

export async function rangerLangue(langue: string): Promise<void> {
  if (!('caches' in globalThis)) return
  try {
    const cache = await caches.open(CACHE_SW)
    await cache.put('/langue', new Response(langue))
  } catch (erreur) {
    console.error('Langue des notifications non enregistrée', erreur)
  }
}

export async function oublierLangue(): Promise<void> {
  if (!('caches' in globalThis)) return
  try {
    await caches.delete(CACHE_SW)
  } catch (erreur) {
    console.error('Langue des notifications non effacée', erreur)
  }
}

export function oublierRetards(): Promise<void> {
  for (const cle of [CLE_RETARDS_ACTIF, CLE_RETARDS_CHOIX, CLE_RETARDS_ENVOI]) oter(cle)
  oter(CLE_RETARDS_RETRAIT)
  return oublierLangue()
}

/** Après `/desabonner`, le serveur n'a plus rien : ni liste, ni retrait à poursuivre. */
export function oublierInscription(): void {
  for (const cle of [CLE_RETARDS_ACTIF, CLE_RETARDS_ENVOI, CLE_RETARDS_RETRAIT]) oter(cle)
  void oublierLangue()
}

export function poserRetrait(): void {
  ecrire(CLE_RETARDS_RETRAIT, true)
}

/**
 * Un échange à la fois : un envoi d'ouverture encore en route ne doit pas rétablir la
 * liste que le parent vient de retirer.
 */
let file: Promise<unknown> = Promise.resolve()
function enFile<T>(travail: () => Promise<T>): Promise<T> {
  const suite = file.then(travail)
  file = suite.catch(() => undefined)
  return suite
}

const delai = () =>
  typeof AbortSignal.timeout === 'function' ? { signal: AbortSignal.timeout(DELAI_MS) } : {}

/**
 * La liste retenue par le serveur, `null` s'il n'a rien accepté. Sans tableau `bus` dans
 * la réponse, rien n'est acquis : un serveur antérieur répond `ok` et ne retire rien.
 */
export async function envoyerListe(
  abonnement: PushSubscription,
  bus: string[],
): Promise<string[] | null> {
  try {
    const rep = await fetch(`${URL_API}/abonner`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...abonnement.toJSON(), preference: preferenceInitiale(), bus }),
      ...delai(),
    })
    if (!rep.ok) return null
    const { bus: retenus } = (await rep.json()) as { bus?: unknown }
    return Array.isArray(retenus) ? (retenus as string[]) : null
  } catch {
    return null
  }
}

/** La liste à joindre à un abonnement : `undefined` laisse celle du serveur intacte. */
export function busPourAbonnement(foyer: Foyer, maintenant = new Date()): string[] | undefined {
  if (retraitDu()) return []
  if (!retardsActifs()) return undefined
  const plan = planDeReference(isoDate(maintenant))
  const bus = listeDesBus(busCalcules(foyer, plan), choixBus(), plan)
  // Un plan publié sans `bus` n'est pas un retrait.
  return plan.lignes.some((l) => l.bus) ? bus : undefined
}

export function noterEnvoiAccepte(bus: string[], maintenant = new Date()): void {
  if (retraitDu()) {
    // Un envoi parti avant « Tout effacer » ne doit pas faire oublier le retrait.
    if (!bus.length) oter(CLE_RETARDS_RETRAIT)
    return
  }
  const jour = isoDate(maintenant)
  ecrire(CLE_RETARDS_ENVOI, { jour, plan: planDeReference(jour).valideDu, bus })
}

/** L'abonnement push, `null` s'il n'y en a pas, `undefined` si on ne peut pas le savoir. */
async function abonnementCourant(): Promise<PushSubscription | null | undefined> {
  if (!('serviceWorker' in navigator)) return null
  const sw = await navigator.serviceWorker.getRegistration()
  if (!sw) return undefined
  return sw.pushManager.getSubscription()
}

export type IssueEnvoi = 'envoye' | 'refuse' | 'sans-abonnement'

/** « Envoyer cette liste » : le seul geste qui allume l'interrupteur. */
export function consentir(
  selection: string[],
  choix: ChoixBus,
  langue: string,
  maintenant = new Date(),
): Promise<IssueEnvoi> {
  return enFile(async () => {
    const abonnement = await abonnementCourant()
    if (!abonnement) return 'sans-abonnement'
    const jour = isoDate(maintenant)
    const plan = planDeReference(jour).valideDu
    const avant = retardsActifs()
    oter(CLE_RETARDS_RETRAIT)
    // Noté avant de partir : si la réponse se perd, l'ouverture suivante retire.
    if (!avant) ecrire(CLE_RETARDS_ENVOI, { jour, plan, bus: selection })
    let retenus = await envoyerListe(abonnement, selection)
    if (retenus && !memeListe(retenus, selection)) {
      retenus = (await envoyerListe(abonnement, selection)) ?? retenus
    }
    // « Tout effacer » pendant l'envoi l'emporte sur le consentement.
    if (!retenus?.length || retraitDu()) return 'refuse'
    ecrire(CLE_RETARDS_CHOIX, choix)
    ecrire(CLE_RETARDS_ENVOI, { jour, plan, bus: retenus })
    ecrire(CLE_RETARDS_ACTIF, true)
    await rangerLangue(langue)
    return 'envoye'
  })
}

async function retirer(): Promise<boolean> {
  if (retardsActifs() || !dernierEnvoi()) return true
  const abonnement = await abonnementCourant()
  // Sans abonnement, il n'y a plus d'identité à présenter : la péremption s'en charge.
  if (abonnement === undefined) return false
  if (abonnement && !(await envoyerListe(abonnement, []))) return false
  oter(CLE_RETARDS_ENVOI)
  return true
}

/** Éteint l'interrupteur tout de suite ; `false` si le retrait attend le réseau. */
export function eteindreRetards(maintenant = new Date()): Promise<boolean> {
  if (retardsActifs() && !dernierEnvoi()) noterEnvoiAccepte([], maintenant)
  oter(CLE_RETARDS_ACTIF)
  void oublierLangue()
  return enFile(retirer)
}

/**
 * Le retrait de « Tout effacer ». La ligne entière est supprimée ; tant que le serveur
 * n'a rien confirmé, l'abonnement est gardé, seul moyen de le redemander plus tard.
 */
export function retirerAvantEffacement(abonnement: PushSubscription): Promise<void> {
  return enFile(() => retirerPuisResilier(abonnement))
}

async function retirerPuisResilier(abonnement: PushSubscription): Promise<void> {
  const retenus = await envoyerListe(abonnement, [])
  const supprime = await resilier(abonnement, { garderSiEchec: retenus === null })
  if (retenus !== null || supprime) oter(CLE_RETARDS_RETRAIT)
}

/**
 * À chaque ouverture : poursuit un retrait en attente, ou renvoie la liste si le foyer, le
 * plan ou la date l'exigent. Sans consentement ni retrait, aucune requête.
 */
export function synchroniserRetards(
  foyer: Foyer,
  langue: string,
  maintenant = new Date(),
): Promise<void> {
  return enFile(async () => {
    if (!URL_API) return
    if (retraitDu()) {
      const abonnement = await abonnementCourant()
      if (abonnement) await retirerPuisResilier(abonnement)
      else if (abonnement === null) oter(CLE_RETARDS_RETRAIT)
      return
    }
    if (!retardsActifs()) {
      await retirer()
      return
    }
    await rangerLangue(langue)
    const bus = busPourAbonnement(foyer, maintenant)
    if (!bus) return
    const jour = isoDate(maintenant)
    const actuel = { jour, plan: planDeReference(jour).valideDu, bus }
    if (!doitRenvoyer(dernierEnvoi(), actuel)) return
    const abonnement = await abonnementCourant()
    if (!abonnement) return
    let retenus = await envoyerListe(abonnement, bus)
    // Un seul renvoi : une liste entièrement écartée répondrait `[]` sans fin.
    if (retenus && !memeListe(retenus, bus)) {
      retenus = (await envoyerListe(abonnement, bus)) ?? retenus
    }
    if (retenus) noterEnvoiAccepte(retenus, maintenant)
  })
}

export type IssueSignalement =
  | 'recu'
  | 'trop'
  | 'indisponible'
  | 'hors-ligne'
  | 'echec'
  | 'sans-abonnement'

/** Rien n'est mis en file : un retard envoyé vingt minutes plus tard est faux. */
export async function signalerRetard(
  service: string,
  minutes: MinutesRetard,
): Promise<IssueSignalement> {
  if (!retardsActifs()) return 'echec'
  if (!navigator.onLine) return 'hors-ligne'
  const abonnement = await abonnementCourant()
  if (!abonnement) return 'sans-abonnement'
  try {
    const rep = await fetch(`${URL_API}/retards`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ endpoint: abonnement.endpoint, service, minutes }),
      ...delai(),
    })
    if (rep.status === 202) return 'recu'
    if (rep.status === 429) return 'trop'
    if (rep.status === 503) return 'indisponible'
    return 'echec'
  } catch {
    return 'hors-ligne'
  }
}
