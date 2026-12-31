/**
 * Le consentement aux retards signalés sur cet appareil, et ses échanges avec le serveur.
 *
 * Deux états se lisent dans le stockage, et leur absence veut dire « rien à envoyer » :
 *  — `actif` : la liste suit le foyer ;
 *  — `envoi` sans `actif` : le serveur détient peut-être une liste à retirer.
 */
import { URL_API } from '../config'
import { isoDate } from './calendrier'
import {
  annulerRetrait,
  delaiReseau,
  enFile,
  preferenceInitiale,
  prevenirConsentement,
  rejouerRetraits,
  resilier,
  retraitsEnAttente,
  suivreSuppressions,
  type Preference,
} from './notifications'
import { doitRenvoyer, busCalcules, listeDesBus, memeListe, planDeReference } from './retards'
import type { ChoixBus, EnvoiListe, MinutesRetard } from './retards'
import type { Foyer } from './types'

export { suivreConsentement } from './notifications'

export const CLE_RETARDS_ACTIF = 'bus-beckerich.retards-actif'
export const CLE_RETARDS_CHOIX = 'bus-beckerich.retards-choix'
export const CLE_RETARDS_ENVOI = 'bus-beckerich.retards-envoi'
/** Jour où une liste est devenue impossible à retirer. */
export const CLE_RETARDS_PERDU = 'bus-beckerich.retards-perdu'
/** La péremption du serveur : au-delà, la liste laissée derrière n'existe plus. */
const PEREMPTION_LISTE_JOURS = 60
/** Le seul stockage que le service worker sache lire : la langue des notifications. */
export const CACHE_SW = 'bus-beckerich.sw'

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
  prevenirConsentement()
}

function oter(cle: string): void {
  try {
    localStorage.removeItem(cle)
  } catch {
    /* rien à faire */
  }
  prevenirConsentement()
}

export const retardsActifs = () => lire(CLE_RETARDS_ACTIF) === true

export function choixBus(): ChoixBus {
  const lu = lire<Partial<ChoixBus>>(CLE_RETARDS_CHOIX)
  return {
    coches: Array.isArray(lu?.coches) ? lu.coches : [],
    decoches: Array.isArray(lu?.decoches) ? lu.decoches : [],
  }
}

/**
 * `endpoint` désigne la ligne du serveur qui porte la liste ; `supprimee`, que le serveur
 * a confirmé la suppression de cette ligne et n'a rien reçu depuis.
 */
type EnvoiRange = EnvoiListe & { endpoint?: string; supprimee?: true }

export function dernierEnvoi(): EnvoiRange | null {
  const lu = lire<EnvoiRange>(CLE_RETARDS_ENVOI)
  return lu && Array.isArray(lu.bus) ? lu : null
}

export const retraitEnAttente = () => !retardsActifs() && dernierEnvoi() !== null

/** Une liste que l'appareil ne peut plus retirer est peut-être encore sur le serveur. */
export function listePeutRester(maintenant = new Date()): boolean {
  const depuis = lire<string>(CLE_RETARDS_PERDU)
  if (typeof depuis !== 'string') return false
  const jours = (Date.parse(isoDate(maintenant)) - Date.parse(depuis)) / 86_400_000
  // Datée du futur, la perte ne prouve rien et ne s'effacerait pas à temps.
  return jours >= 0 && jours <= PEREMPTION_LISTE_JOURS
}

/** Sans abonnement, plus d'identité à présenter : le dire, plutôt que paraître avoir retiré. */
function abandonnerListe(): void {
  const supprimee = dernierEnvoi()?.supprimee
  // Retirer d'abord : sur un stockage plein, c'est ce qui laisse la place de noter la perte.
  oter(CLE_RETARDS_ENVOI)
  if (!supprimee) ecrire(CLE_RETARDS_PERDU, isoDate(new Date()))
}

function oublierLigne(endpoint: string): void {
  if (dernierEnvoi()?.endpoint !== endpoint) return
  if (!retardsActifs()) return oter(CLE_RETARDS_ENVOI)
  ecrire(CLE_RETARDS_ENVOI, { jour: '', plan: '', bus: [], supprimee: true })
}

suivreSuppressions(oublierLigne)

/**
 * La liste était sur une autre ligne que celle de cet abonnement, et aucune suppression
 * n'est en route : le navigateur l'a remplacée, l'ancienne garde peut-être sa liste.
 */
function noterLigneLaissee(endpoint: string): void {
  const ancien = dernierEnvoi()?.endpoint
  if (!ancien || ancien === endpoint || retraitsEnAttente().includes(ancien)) return
  ecrire(CLE_RETARDS_PERDU, isoDate(new Date()))
}

/** Noté avant l'envoi : la réponse perdue, le serveur détient peut-être la liste. */
function noterDepart(endpoint: string): void {
  noterLigneLaissee(endpoint)
  if (!dernierEnvoi()?.supprimee) return
  ecrire(CLE_RETARDS_ENVOI, { jour: '', plan: '', bus: [], endpoint })
}

export type EtatRetrait = 'abonnement' | 'ancien-abonnement' | 'liste' | 'impossible' | null

/** Ce que le serveur détient peut-être encore alors que le parent a demandé son retrait. */
export function etatRetrait(maintenant = new Date(), abonne = false): EtatRetrait {
  // Un abonnement actif n'est jamais celui dont le retrait attend.
  if (retraitsEnAttente().length) return abonne ? 'ancien-abonnement' : 'abonnement'
  if (retardsActifs()) return null
  if (dernierEnvoi()) return 'liste'
  return listePeutRester(maintenant) ? 'impossible' : null
}

/**
 * Avance à chaque effacement ou désactivation : un envoi parti avant ne doit plus rien
 * écrire sur l'appareil à son retour.
 */
let epoque = 0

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
  epoque++
  for (const cle of [CLE_RETARDS_ACTIF, CLE_RETARDS_CHOIX, CLE_RETARDS_ENVOI, CLE_RETARDS_PERDU]) {
    oter(cle)
  }
  return oublierLangue()
}

/** Après un désabonnement, plus de liste à suivre ni à retirer : la ligne entière part. */
export function oublierInscription(): void {
  epoque++
  for (const cle of [CLE_RETARDS_ACTIF, CLE_RETARDS_ENVOI]) oter(cle)
  void oublierLangue()
}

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
      ...delaiReseau(),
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
  if (!retardsActifs()) return undefined
  const plan = planDeReference(isoDate(maintenant))
  const bus = listeDesBus(busCalcules(foyer, plan), choixBus(), plan)
  // Un plan publié sans `bus` n'est pas un retrait.
  return plan.lignes.some((l) => l.bus) ? bus : undefined
}

export function noterEnvoiAccepte(
  bus: string[],
  maintenant = new Date(),
  endpoint?: string,
): void {
  const jour = isoDate(maintenant)
  ecrire(CLE_RETARDS_ENVOI, { jour, plan: planDeReference(jour).valideDu, bus, endpoint })
}

/**
 * Crée l'abonnement et l'inscrit au serveur. À appeler depuis la file.
 *
 * La liste part dans le même appel : la rotation de clé supprime la ligne.
 *
 * Un abonnement créé ici et que le serveur n'accepte pas est résilié : resté dans le
 * navigateur, il passerait pour actif à l'ouverture suivante. La réponse a pu se perdre
 * après acceptation, d'où le retrait demandé aussi au serveur.
 */
export async function inscrire(
  sw: ServiceWorkerRegistration,
  applicationServerKey: Uint8Array<ArrayBuffer>,
  preference: Preference,
  foyer: Foyer,
): Promise<boolean> {
  const depuis = epoque
  const connu = (await sw.pushManager.getSubscription())?.endpoint
  const abonnement = await sw.pushManager.subscribe({
    userVisibleOnly: true,
    applicationServerKey,
  })
  // Celui qui existait déjà, le serveur le connaît : un échec passager ne le coupe pas.
  const abandonner = async () => {
    if (abonnement.endpoint !== connu) await resilier(abonnement, (travail) => travail())
  }
  const bus = busPourAbonnement(foyer)
  if (bus) noterDepart(abonnement.endpoint)
  let rep: Response
  try {
    rep = await fetch(`${URL_API}/abonner`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...abonnement.toJSON(), preference, bus }),
      ...delaiReseau(),
    })
  } catch (erreur) {
    await abandonner()
    throw erreur
  }
  if (!rep.ok) {
    await abandonner()
    return false
  }
  // Pas avant l'accord, ni après un effacement survenu entre-temps : l'ancienne ligne et
  // sa liste resteraient sans retrait.
  if (depuis === epoque) annulerRetrait(abonnement.endpoint)
  if (bus) {
    const { bus: retenus } = (await rep.json()) as { bus?: unknown }
    if (Array.isArray(retenus) && depuis === epoque) noterEnvoiAccepte(retenus as string[], new Date(), abonnement.endpoint)
  }
  return true
}

export function changerPreferenceServeur(preference: Preference): Promise<void> {
  return enFile(async () => {
    const abonnement = await abonnementCourant()
    if (!abonnement) return
    await fetch(`${URL_API}/abonner`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...abonnement.toJSON(), preference }),
      ...delaiReseau(),
    })
  })
}

export async function desactiverAbonnement(sw: ServiceWorkerRegistration): Promise<void> {
  const abonnement = await sw.pushManager.getSubscription()
  // Interrupteur allumé, une liste est partie même si sa trace est illisible.
  if (!abonnement && (dernierEnvoi() || retardsActifs())) abandonnerListe()
  if (abonnement) noterLigneLaissee(abonnement.endpoint)
  oublierInscription()
  if (abonnement) await resilier(abonnement)
}

/** L'abonnement push, `null` s'il n'y en a pas, `undefined` si on ne peut pas le savoir. */
async function abonnementCourant(): Promise<PushSubscription | null | undefined> {
  if (!('serviceWorker' in navigator)) return undefined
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
  const depuis = epoque
  return enFile(async () => {
    const abonnement = await abonnementCourant()
    if (!abonnement) return 'sans-abonnement'
    const jour = isoDate(maintenant)
    const plan = planDeReference(jour).valideDu
    const { endpoint } = abonnement
    noterDepart(endpoint)
    // Noté avant de partir : si la réponse se perd, l'ouverture suivante retire.
    if (!retardsActifs()) ecrire(CLE_RETARDS_ENVOI, { jour, plan, bus: selection, endpoint })
    let retenus = await envoyerListe(abonnement, selection)
    if (retenus && !memeListe(retenus, selection) && depuis === epoque) {
      retenus = (await envoyerListe(abonnement, selection)) ?? retenus
    }
    // Un effacement pendant l'envoi l'emporte sur le consentement.
    if (depuis !== epoque) {
      oter(CLE_RETARDS_ENVOI)
      return 'refuse'
    }
    if (!retenus?.length) return 'refuse'
    ecrire(CLE_RETARDS_CHOIX, choix)
    ecrire(CLE_RETARDS_ENVOI, { jour, plan, bus: retenus, endpoint })
    ecrire(CLE_RETARDS_ACTIF, true)
    await rangerLangue(langue)
    return 'envoye'
  })
}

async function retirer(): Promise<boolean> {
  const envoi = dernierEnvoi()
  if (retardsActifs() || !envoi) return true
  const depuis = epoque
  const abonnement = await abonnementCourant()
  if (abonnement === undefined) return false
  if (abonnement === null) {
    if (depuis === epoque) abandonnerListe()
    return true
  }
  if (depuis === epoque && !(await envoyerListe(abonnement, []))) return false
  if (depuis === epoque) noterLigneLaissee(abonnement.endpoint)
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
 * À chaque ouverture : rejoue les désabonnements en attente, poursuit un retrait, ou
 * renvoie la liste si le foyer, le plan ou la date l'exigent. Sans rien de tout cela,
 * aucune requête. Rend `false` si quelque chose reste à retenter.
 */
export async function synchroniserRetards(
  foyer: Foyer,
  langue: string,
  maintenant = new Date(),
): Promise<boolean> {
  if (!URL_API) return true
  const depuis = epoque
  const rejoue = await rejouerRetraits()
  const liste = await enFile(async () => {
    if (depuis !== epoque) return true
    if (!retardsActifs()) return retirer()
    await rangerLangue(langue)
    const bus = busPourAbonnement(foyer, maintenant)
    if (!bus) return true
    const jour = isoDate(maintenant)
    const actuel = { jour, plan: planDeReference(jour).valideDu, bus }
    if (!doitRenvoyer(dernierEnvoi(), actuel)) return true
    const abonnement = await abonnementCourant()
    if (!abonnement || depuis !== epoque) return true
    noterDepart(abonnement.endpoint)
    let retenus = await envoyerListe(abonnement, bus)
    // Un seul renvoi : une liste entièrement écartée répondrait `[]` sans fin.
    if (retenus && !memeListe(retenus, bus) && depuis === epoque) {
      retenus = (await envoyerListe(abonnement, bus)) ?? retenus
    }
    if (retenus && depuis === epoque) noterEnvoiAccepte(retenus, maintenant, abonnement.endpoint)
    return retenus !== null
  })
  return rejoue && liste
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
      ...delaiReseau(),
    })
    if (rep.status === 202) return 'recu'
    if (rep.status === 429) return 'trop'
    if (rep.status === 503) return 'indisponible'
    return 'echec'
  } catch {
    return 'hors-ligne'
  }
}
