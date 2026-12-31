import { URL_API } from '../config'

export const CLE_PREFERENCE = 'bus-beckerich.notifications-preference'

/**
 * L'endpoint et le jour de la dernière inscription que le serveur a acceptée. Le
 * navigateur peut remplacer l'abonnement de lui-même : sans l'endpoint, rien ne le montre.
 * La ligne peut aussi disparaître du serveur sans que rien ne change ici : sans le jour,
 * l'appareil ne se réinscrirait jamais.
 */
export const CLE_INSCRIT = 'bus-beckerich.notifications-inscrit'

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

/** Faux si le choix n'est pas réellement lu : `preferenceInitiale` rend alors une supposition. */
export function preferenceRangee(): boolean {
  try {
    return PREFERENCES.includes(localStorage.getItem(CLE_PREFERENCE) as Preference)
  } catch {
    return false
  }
}

/**
 * Essaie à la taille d'une trace, avec des blancs qui ne se lisent comme aucune trace,
 * puis remet ce qui était là.
 */
export function traceEcrivable(longueur: number): boolean {
  try {
    const avant = localStorage.getItem(CLE_INSCRIT)
    localStorage.setItem(CLE_INSCRIT, ' '.repeat(longueur))
    if (avant === null) localStorage.removeItem(CLE_INSCRIT)
    else localStorage.setItem(CLE_INSCRIT, avant)
    return true
  } catch {
    return false
  }
}

/**
 * Faux quand un choix fait sur cet appareil a pu ne pas tenir, faute de place. L'essai a
 * sa propre clé : sur la vraie, il effacerait un choix qu'un autre onglet y range.
 */
export function preferenceEcrivable(): boolean {
  const essai = `${CLE_PREFERENCE}-essai`
  try {
    localStorage.setItem(essai, 'urgences-rappels')
    localStorage.removeItem(essai)
    return true
  } catch {
    return false
  }
}

type Trace = { endpoint: string; jour?: string }

export const traceDe = (endpoint: string, jour: string) => JSON.stringify({ endpoint, jour })

function lireTrace(): Trace | undefined {
  try {
    const brut = localStorage.getItem(CLE_INSCRIT)?.trim()
    if (!brut) return undefined
    // La première forme de la trace : l'endpoint seul, sans jour.
    if (brut.startsWith('https://')) return { endpoint: brut }
    const lu = JSON.parse(brut) as { endpoint?: unknown; jour?: unknown }
    if (typeof lu.endpoint !== 'string' || !lu.endpoint) return undefined
    return { endpoint: lu.endpoint, jour: typeof lu.jour === 'string' ? lu.jour : undefined }
  } catch {
    return undefined
  }
}

export const endpointInscrit = (): string | undefined => lireTrace()?.endpoint

/** L'accord que le stockage a refusé de noter : sans lui, l'envoi se répéterait sans fin. */
let nonNote: Trace | undefined

export function jourInscrit(endpoint: string): string | undefined {
  const connu = nonNote?.endpoint === endpoint ? nonNote : lireTrace()
  return connu?.endpoint === endpoint ? connu.jour : undefined
}

export function noterEndpointInscrit(endpoint: string, jour: string): void {
  try {
    localStorage.setItem(CLE_INSCRIT, traceDe(endpoint, jour))
    nonNote = undefined
  } catch {
    nonNote = { endpoint, jour }
  }
}

export function oublierEndpointInscrit(): void {
  nonNote = undefined
  try {
    localStorage.removeItem(CLE_INSCRIT)
  } catch {
    /* rien à faire */
  }
}

/** Borne de tout le désabonnement lors d'un effacement : le rechargement qui suit ne doit jamais l'attendre indéfiniment. */
export const DELAI_RESILIATION_TOTAL_MS = 8000

/**
 * Les endpoints que le serveur n'a pas encore confirmé avoir supprimés. Un endpoint
 * identifie un appareil : il ne reste que jusqu'à cette confirmation.
 */
export const CLE_RETRAIT = 'bus-beckerich.retards-retrait'

/** Valeur illisible : rien à rejouer, faute de savoir quoi. */
export function retraitsEnAttente(): string[] {
  try {
    const lu: unknown = JSON.parse(localStorage.getItem(CLE_RETRAIT) ?? '[]')
    return Array.isArray(lu) ? lu.filter((e): e is string => typeof e === 'string' && e !== '') : []
  } catch {
    return []
  }
}

const temoins = new Set<() => void>()

/** Un retrait aboutit aussi en arrière-plan : sans cela, l'écran le dirait encore en attente. */
export function suivreConsentement(temoin: () => void): () => void {
  temoins.add(temoin)
  return () => void temoins.delete(temoin)
}

export const prevenirConsentement = () => temoins.forEach((temoin) => temoin())

const temoinsSuppression = new Set<(endpoint: string) => void>()

/** Le serveur a confirmé la suppression d'une ligne : ce qu'elle portait n'existe plus. */
export function suivreSuppressions(temoin: (endpoint: string) => void): void {
  temoinsSuppression.add(temoin)
}

function rangerRetraits(endpoints: string[]): boolean {
  let range = true
  try {
    if (endpoints.length) localStorage.setItem(CLE_RETRAIT, JSON.stringify(endpoints))
    else localStorage.removeItem(CLE_RETRAIT)
  } catch {
    /* stockage indisponible : le serveur purgera l'endpoint mort à son prochain envoi */
    range = false
  }
  prevenirConsentement()
  return range
}

/**
 * Les retraits que le stockage a refusé de noter. En mémoire seulement : passé la
 * fermeture de l'application, plus rien ne les redemande. Une suppression confirmée reste
 * ici tant que le navigateur n'a pas lâché l'abonnement, sans quoi il serait réinscrit.
 */
const nonNotes = new Map<string, Demande>()

type Demande = {
  confirme: boolean
  signale: boolean
  /** Le navigateur l'a lâché : le revoir ensuite ne peut venir que d'une réactivation. */
  lache: boolean
  retient: boolean
}

/**
 * Au-delà, des horaires périmés coûtent plus cher qu'une demande perdue au rechargement :
 * le serveur purge de lui-même un abonnement mort.
 */
const DELAI_RETENUE_RECHARGEMENT_MS = 60 * 60_000

const nonConfirmes = () => [...nonNotes].filter(([, demande]) => !demande.confirme)

export const retraitsNonNotes = () => nonConfirmes().length > 0

export const retraitRetientRechargement = () => nonConfirmes().some(([, demande]) => demande.retient)

/** Ne rien dire tant que la demande peut encore aboutir. */
export const retraitASignaler = () => nonConfirmes().some(([, demande]) => demande.signale)

/** Demandé par le parent, rangé ou non : un tel abonnement ne doit plus passer pour actif. */
export const retraitDemande = (endpoint: string) =>
  retraitsEnAttente().includes(endpoint) || nonNotes.has(endpoint)

function signaler(endpoint: string): void {
  const demande = nonNotes.get(endpoint)
  if (!demande || demande.confirme || demande.signale) return
  demande.signale = true
  prevenirConsentement()
}

/** `false` si la demande n'a pas pu être notée : à l'appelant de ne pas la perdre en silence. */
export function demanderRetraits(endpoints: string[]): boolean {
  const note = rangerRetraits([...new Set([...retraitsEnAttente(), ...endpoints])])
  const gardes = retraitsEnAttente()
  for (const endpoint of endpoints) {
    if (note || gardes.includes(endpoint)) nonNotes.delete(endpoint)
    else if (nonNotes.get(endpoint)?.confirme !== false) {
      const demande = { confirme: false, signale: false, lache: false, retient: true }
      nonNotes.set(endpoint, demande)
      setTimeout(() => {
        demande.retient = false
        prevenirConsentement()
      }, DELAI_RETENUE_RECHARGEMENT_MS)
      // Une requête, ou le navigateur, peut ne jamais répondre.
      setTimeout(() => signaler(endpoint), DELAI_RESILIATION_TOTAL_MS)
    }
  }
  prevenirConsentement()
  return note
}

/** La réactivation qui rend le même endpoint annule son retrait. */
export function annulerRetrait(endpoint: string): void {
  nonNotes.delete(endpoint)
  rangerRetraits(retraitsEnAttente().filter((e) => e !== endpoint))
}

/**
 * Un échange à la fois : un envoi d'ouverture encore en route ne doit pas recréer une
 * ligne que le parent vient de supprimer.
 */
let file: Promise<unknown> = Promise.resolve()
export function enFile<T>(travail: () => Promise<T>): Promise<T> {
  const suite = file.then(travail)
  file = suite.catch(() => undefined)
  return suite
}

/** Absent des navigateurs plus anciens : sans lui, le délai global de l'effacement borne l'attente. */
export const delaiReseau = () =>
  typeof AbortSignal.timeout === 'function'
    ? { signal: AbortSignal.timeout(DELAI_RESILIATION_MS) }
    : {}

async function desabonnerServeur(endpoint: string): Promise<boolean> {
  try {
    const rep = await fetch(`${URL_API}/desabonner`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ endpoint }),
      ...delaiReseau(),
    })
    if (rep.ok) {
      const demande = nonNotes.get(endpoint)
      if (demande) {
        demande.confirme = true
        prevenirConsentement()
      }
      temoinsSuppression.forEach((temoin) => temoin(endpoint))
    } else signaler(endpoint)
    return rep.ok
  } catch (erreur) {
    console.error('Désabonnement serveur impossible', erreur)
    signaler(endpoint)
    return false
  }
}

/** `false` si le navigateur garde l'abonnement, ou si rien ne permet de le savoir. */
async function oublierCoteNavigateur(endpoint: string): Promise<boolean> {
  if (!('serviceWorker' in navigator)) return true
  try {
    const sw = await navigator.serviceWorker.getRegistration()
    if (!sw) return false
    const abonnement = await sw.pushManager.getSubscription()
    return abonnement?.endpoint !== endpoint || (await abonnement.unsubscribe())
  } catch (erreur) {
    console.error('Désabonnement du navigateur impossible', erreur)
    return false
  }
}

/** `undefined` si on ne peut pas le savoir. */
async function abonneSous(endpoint: string): Promise<boolean | undefined> {
  if (!('serviceWorker' in navigator)) return false
  try {
    const sw = await navigator.serviceWorker.getRegistration()
    if (!sw) return undefined
    return (await sw.pushManager.getSubscription())?.endpoint === endpoint
  } catch (erreur) {
    console.error('Abonnement aux notifications illisible', erreur)
    return undefined
  }
}

function noterLache(endpoint: string): void {
  const demande = nonNotes.get(endpoint)
  if (demande) demande.lache = true
}

/** La demande reste notée tant que le navigateur et le serveur ne sont pas défaits tous deux. */
export async function retirerMaintenant(endpoint: string): Promise<boolean> {
  const oublie = await oublierCoteNavigateur(endpoint)
  if (oublie) noterLache(endpoint)
  const supprime = await desabonnerServeur(endpoint)
  if (oublie && supprime) annulerRetrait(endpoint)
  return oublie && supprime
}

/**
 * Rejoue les désabonnements en attente. Seul un abonnement dont l'endpoint est en attente
 * est résilié : une réactivation réussie a annulé le sien.
 */
export function rejouerRetraits(): Promise<boolean> {
  return enFile(async () => {
    const enAttente = retraitsEnAttente()
    // Récrit avant tout : une valeur illisible disparaît ainsi d'elle-même.
    rangerRetraits(enAttente)
    let tout = true
    for (const endpoint of enAttente) {
      // Relu à chaque tour : une réactivation peut l'avoir annulé entre-temps.
      if (!retraitsEnAttente().includes(endpoint)) continue
      if (!(await retirerMaintenant(endpoint))) tout = false
    }
    return (await rejouerNonNotes()) && tout
  })
}

/**
 * Un endpoint réactivé n'est jamais retiré. La trace le dit, et à défaut de place pour
 * elle, le retour d'un abonnement que le navigateur avait lâché.
 */
async function rejouerNonNotes(): Promise<boolean> {
  for (const [endpoint, demande] of nonConfirmes()) {
    const abonne = await abonneSous(endpoint)
    if (abonne !== false && (demande.lache || endpointInscrit() === endpoint)) {
      if (abonne) annulerRetrait(endpoint)
      continue
    }
    // La place a pu revenir : rangée, la demande survit à la fermeture.
    demanderRetraits([endpoint])
    await retirerMaintenant(endpoint)
  }
  return !retraitsNonNotes()
}

export const reessayerRetraitsNonNotes = () => enFile(rejouerNonNotes)

/**
 * Le navigateur oublie l'abonnement tout de suite, réseau ou non : c'est ce que les
 * confirmations promettent. L'endpoint est noté avant tout réseau, et ne s'efface qu'une
 * fois le serveur et le navigateur défaits tous les deux.
 *
 * `rang` met la demande au serveur en file ; un appelant déjà dans la file passe le sien,
 * sous peine de s'attendre lui-même.
 */
export async function resilier(
  abonnement: PushSubscription,
  rang: <T>(travail: () => Promise<T>) => Promise<T> = enFile,
): Promise<void> {
  const { endpoint } = abonnement
  if (endpointInscrit() === endpoint) oublierEndpointInscrit()
  demanderRetraits([endpoint])
  const local = abonnement.unsubscribe().catch((erreur) => {
    console.error('Désabonnement du navigateur impossible', erreur)
    return false
  })
  void local.then((oublie) => oublie && noterLache(endpoint))
  const [oublie, supprime] = await Promise.all([
    local,
    rang(() => desabonnerServeur(endpoint)),
  ])
  if (oublie && supprime) annulerRetrait(endpoint)
}

/**
 * Résilie l'abonnement push de cet appareil, et retire les lignes connues. C'est un geste
 * du parent : sans abonnement dans le navigateur, les endpoints notés sont retirés quand même.
 *
 * `getRegistration` et non `ready` : `ready` ne se résout jamais sans service worker,
 * et l'effacement qui l'attendrait ne rechargerait jamais la page.
 *
 * `connus` : les endpoints inscrits avant l'effacement.
 */
export async function resilierAbonnementAppareil(connus: string[] = []): Promise<void> {
  // Noté avant d'interroger le navigateur, qui peut ne jamais répondre.
  if (connus.length) demanderRetraits(connus)
  let abonnement: PushSubscription | null | undefined
  try {
    if ('serviceWorker' in navigator) {
      const sw = await navigator.serviceWorker.getRegistration()
      abonnement = await sw?.pushManager?.getSubscription()
    }
  } catch (erreur) {
    console.error('Abonnement aux notifications illisible', erreur)
  }
  if (abonnement) return resilier(abonnement)
  for (const endpoint of new Set(connus)) await enFile(() => retirerMaintenant(endpoint))
}
