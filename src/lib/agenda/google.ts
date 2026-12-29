/**
 * Intégration Google Agenda, entièrement côté navigateur.
 *
 * Deux garanties, qui sont la raison d'être de ce choix technique :
 *
 *  1. **Le jeton ne quitte pas l'appareil.** Le flux est un OAuth PKCE ; seul l'échange
 *     du code passe par le serveur, que Google oblige à détenir le `client_secret`. Le
 *     serveur relaie et ne retient rien : ni lui ni GitHub Pages n'ont de moyen de lire
 *     l'agenda de qui que ce soit. La session, elle, vit dans `localStorage` — elle
 *     survit donc à la fermeture de l'application, comme l'autorisation survit chez
 *     Google.
 *  2. **La portée `calendar.app.created` ne donne accès QU'AUX agendas créés par cette
 *     application.** L'agenda personnel du parent reste hors de portée, y compris en
 *     lecture. C'est exactement la garantie recherchée, et elle est imposée par Google,
 *     pas seulement promise par nous.
 *
 * Sans `VITE_ID_CLIENT_GOOGLE`, tout ce module reste inerte et la fonctionnalité
 * disparaît de l'interface — même politique que les notifications.
 */
import { ID_CLIENT_GOOGLE, URL_API, RETRAIT_GOOGLE_ACTIF } from '../../config'
import type { EvenementRecurrent } from './evenements'
import type { Jour } from '../types'

const API = 'https://www.googleapis.com/calendar/v3'
const AUTORISATION = 'https://accounts.google.com/o/oauth2/v2/auth'
const PORTEE = 'https://www.googleapis.com/auth/calendar.app.created'

const CLE_VERIFICATEUR = 'bus-beckerich.google-verificateur'
const CLE_JETON = 'bus-beckerich.google-session'
export const CLE_AGENDAS = 'bus-beckerich.google-agendas'

const JOUR_ICS: Record<Jour, string> = {
  lundi: 'MO',
  mardi: 'TU',
  mercredi: 'WE',
  jeudi: 'TH',
  vendredi: 'FR',
}

/**
 * L'intégration n'est active qu'avec un identifiant qui EN EST UN.
 *
 * `Boolean(ID_CLIENT_GOOGLE)` suffisait : une variable de dépôt posée avec une valeur
 * de remplacement — ce qui est vite arrivé en recopiant une consigne — faisait
 * apparaître le bouton « Connecter mon compte Google », qui envoyait vers une page
 * d'erreur de Google. Mieux vaut que la fonctionnalité reste absente que cassée.
 *
 * Un identifiant client Google se termine toujours par ce suffixe.
 */
const SUFFIXE_ID_GOOGLE = '.apps.googleusercontent.com'

export const googleConfigure = (): boolean => ID_CLIENT_GOOGLE.endsWith(SUFFIXE_ID_GOOGLE)

interface Session {
  jeton: string
  /** Secondes depuis l'époque. */
  expire: number
  /**
   * Le jeton de rafraîchissement, quand Google l'a accordé.
   *
   * Sans lui, la session vivait le temps de l'onglet : fermer l'application et la
   * rouvrir redemandait une connexion, alors que l'autorisation, elle, restait
   * accordée du côté de Google. Le parent voyait « Connecter mon compte » sur un compte
   * déjà connecté, ce qui ne veut rien dire pour lui.
   *
   * Il vit dans `localStorage`, comme le reste : il ne quitte pas l'appareil. C'est un
   * identifiant durable, mais sa portée est `calendar.app.created` — il n'ouvre que les
   * agendas créés ici, jamais l'agenda personnel. Il s'efface avec les données locales.
   */
  rafraichissement?: string
}

function session(): Session | null {
  try {
    const brut = localStorage.getItem(CLE_JETON)
    return brut ? (JSON.parse(brut) as Session) : null
  } catch {
    return null
  }
}

function enregistrerSession(s: Session): void {
  try {
    localStorage.setItem(CLE_JETON, JSON.stringify(s))
  } catch {
    /* Stockage indisponible : la connexion ne survivra pas au rechargement, sans plus. */
  }
}

export function chargerJeton(): string | null {
  const s = session()
  // Le jeton d'accès Google vit une heure. Expiré, il vaut mieux redemander que laisser
  // le parent lancer une synchronisation qui échouera à mi-parcours.
  return s && s.expire * 1000 > Date.now() ? s.jeton : null
}

export function oublierJeton(): void {
  try {
    localStorage.removeItem(CLE_JETON)
  } catch {
    /* rien à oublier */
  }
}

/**
 * Le jeton à utiliser maintenant : celui en réserve s'il est encore bon, sinon un
 * nouveau, obtenu sans rien demander au parent.
 *
 * Lève `session-finie` quand Google refuse le rafraîchissement pour de bon — accès
 * retiré depuis le compte, ou jeton périmé faute d'usage. C'est le seul cas où il faut
 * vraiment se reconnecter, et l'écran doit le dire ; une coupure réseau, elle, ne jette
 * rien et se retente plus tard.
 */
export async function jetonValide(): Promise<string | null> {
  const valide = chargerJeton()
  if (valide) return valide

  const s = session()
  if (!s?.rafraichissement) return null

  let donnees: { access_token?: string; expires_in?: number; detail?: unknown; erreur?: string }
  let rep: Response
  try {
    rep = await fetch(`${URL_API}/google/rafraichir`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ rafraichissement: s.rafraichissement }),
    })
    donnees = (await rep.json().catch(() => ({}))) as typeof donnees
  } catch {
    // Hors ligne : la session n'est pas en cause, on n'y touche pas.
    return null
  }

  if (!rep.ok || !donnees.access_token) {
    if (/invalid_grant/i.test(String(donnees.detail ?? donnees.erreur ?? ''))) {
      oublierJeton()
      throw new Error('session-finie')
    }
    return null
  }

  // Google ne renvoie pas de nouveau jeton de rafraîchissement : on garde le nôtre.
  enregistrerSession({
    jeton: donnees.access_token,
    expire: Math.floor(Date.now() / 1000) + (donnees.expires_in ?? 3600) - 60,
    rafraichissement: s.rafraichissement,
  })
  return donnees.access_token
}

// — OAuth PKCE ————————————————————————————————————————————————

const base64url = (octets: ArrayBuffer) =>
  btoa(String.fromCharCode(...new Uint8Array(octets)))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '')

/**
 * PKCE : on engendre un secret éphémère, on n'en envoie que l'empreinte à
 * l'autorisation, et on ne révèle le secret qu'à l'échange. Un tiers qui intercepterait
 * le code de retour ne pourrait rien en faire.
 */
async function verificateur(): Promise<{ verificateur: string; defi: string }> {
  const octets = crypto.getRandomValues(new Uint8Array(32))
  const v = base64url(octets.buffer as ArrayBuffer)
  const empreinte = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(v))
  return { verificateur: v, defi: base64url(empreinte) }
}

const urlRetour = () => `${window.location.origin}${import.meta.env.BASE_URL}agenda`

/** Ouvre l'écran de consentement Google. Le parent revient sur `/agenda`. */
export async function demarrerConnexion(): Promise<void> {
  const { verificateur: v, defi } = await verificateur()
  sessionStorage.setItem(CLE_VERIFICATEUR, v)

  const url = new URL(AUTORISATION)
  url.searchParams.set('client_id', ID_CLIENT_GOOGLE)
  url.searchParams.set('redirect_uri', urlRetour())
  url.searchParams.set('response_type', 'code')
  url.searchParams.set('scope', PORTEE)
  url.searchParams.set('code_challenge', defi)
  url.searchParams.set('code_challenge_method', 'S256')
  // Sans cela, Google renvoie parfois un écran vide au second passage. `consent` est
  // aussi la condition pour obtenir un jeton de rafraîchissement : Google ne le donne
  // qu'à un consentement explicitement redemandé.
  url.searchParams.set('prompt', 'consent')
  // Sans `offline`, la session mourait avec l'onglet — voir `Session.rafraichissement`.
  url.searchParams.set('access_type', 'offline')
  window.location.href = url.toString()
}

/**
 * Termine la connexion si l'URL porte un code de retour.
 *
 * Renvoie `true` quand un jeton a été obtenu. Le code est retiré de l'URL dans tous les
 * cas : le laisser dans l'historique du navigateur n'apporte rien et l'expose.
 */
export async function terminerConnexion(): Promise<boolean> {
  const params = new URLSearchParams(window.location.search)
  const code = params.get('code')
  // Google renvoie `error=access_denied` quand le parent refuse l'autorisation.
  const refus = params.get('error')
  if (!code) {
    if (refus) {
      history.replaceState(null, '', window.location.pathname)
      throw new Error(refus)
    }
    return false
  }

  const v = sessionStorage.getItem(CLE_VERIFICATEUR)
  sessionStorage.removeItem(CLE_VERIFICATEUR)
  history.replaceState(null, '', window.location.pathname)
  if (!v) throw new Error('verificateur-perdu')

  // L'échange passe par le serveur et non par Google directement : Google l'exige avec
  // le `client_secret` pour un client « Application Web », et ce secret n'a rien à
  // faire dans du code servi aux parents. Même mécanique que la connexion GitHub.
  const rep = await fetch(`${URL_API}/google/jeton`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ code, verificateur: v, redirection: urlRetour() }),
  })

  const donnees = (await rep.json().catch(() => ({}))) as {
    access_token?: string
    refresh_token?: string
    expires_in?: number
    scope?: string
    erreur?: string
    detail?: unknown
  }
  // Un échec muet renvoyait le parent sur le bouton de connexion sans un mot, comme si
  // rien ne s'était passé. On lève : l'écran dira quoi.
  if (!rep.ok || !donnees.access_token) {
    throw new Error(String(donnees.detail ?? donnees.erreur ?? rep.status))
  }

  // Google peut accorder MOINS que ce qui a été demandé : c'est le cas quand la portée
  // n'est pas déclarée sur l'écran de consentement du projet. Le jeton est alors
  // parfaitement valable, mais inutile ici. Autant le dire tout de suite, plutôt que de
  // laisser le parent découvrir un « 403 » à la première synchronisation.
  if (donnees.scope !== undefined && !donnees.scope.split(' ').includes(PORTEE)) {
    throw new Error('portee-absente')
  }

  enregistrerSession({
    jeton: donnees.access_token,
    expire: Math.floor(Date.now() / 1000) + (donnees.expires_in ?? 3600) - 60,
    rafraichissement: donnees.refresh_token,
  })
  return true
}

// — Agendas ———————————————————————————————————————————————————

async function appeler<T>(jeton: string, chemin: string, options: RequestInit = {}): Promise<T> {
  const rep = await fetch(`${API}${chemin}`, {
    ...options,
    headers: {
      Authorization: `Bearer ${jeton}`,
      'Content-Type': 'application/json',
      ...options.headers,
    },
  })
  if (!rep.ok) {
    // Google explique précisément ce qui bloque — portée absente, API non activée,
    // quota. Ne garder que le code HTTP privait le parent de la seule information
    // exploitable, et moi du seul moyen de l'aider à distance.
    const corps = (await rep.json().catch(() => ({}))) as {
      error?: { message?: string; status?: string }
    }
    const motif = corps.error?.message ?? corps.error?.status ?? ''

    // Un jeton obtenu AVANT que la portée soit déclarée reste en session et ne repasse
    // jamais par le contrôle de la connexion : il échoue donc indéfiniment, avec un
    // message que seul un développeur sait lire. On le reconnaît ici pour donner la
    // même consigne que lors d'une connexion incomplète.
    if (rep.status === 403 && /insufficient authentication scopes/i.test(motif)) {
      throw new Error('portee-absente')
    }

    const erreur = new Error(motif ? `${rep.status} — ${motif}` : `google-${rep.status}`)
    // Marqué pour que l'appelant sache s'il faut redemander une connexion ou non.
    ;(erreur as Error & { statut?: number }).statut = rep.status
    throw erreur
  }
  // `events.delete` répond 204 sans corps : lire du JSON y levait une erreur sur un succès.
  const texte = await rep.text()
  return (texte ? JSON.parse(texte) : {}) as T
}

/**
 * Les agendas déjà créés par l'application, par nom d'agenda.
 *
 * Cette mémoire remplace un appel que la portée n'autorise pas — voir
 * `agendaDeLEnfant`. Elle ne contient que des identifiants d'agendas Google, pas de
 * donnée de famille, et suit le même chemin que le reste : elle ne quitte pas l'appareil.
 */
function agendasConnus(): Record<string, string> {
  try {
    return JSON.parse(localStorage.getItem(CLE_AGENDAS) ?? '{}') as Record<string, string>
  } catch {
    return {}
  }
}

function retenirAgenda(nom: string, id: string): void {
  try {
    localStorage.setItem(CLE_AGENDAS, JSON.stringify({ ...agendasConnus(), [nom]: id }))
  } catch {
    /* Sans mémoire, la prochaine synchronisation créera un agenda de plus : gênant,
       mais sans perte. Mieux vaut cela qu'une synchronisation qui échoue. */
  }
}

/** Cet appareil a-t-il déjà un agenda Google créé par l'application ? */
export function agendaGoogleConnu(): boolean {
  return Object.keys(agendasConnus()).length > 0
}

/** Appelée à l'effacement des données locales : ces identifiants en font partie. */
export function oublierAgendas(): void {
  try {
    localStorage.removeItem(CLE_AGENDAS)
  } catch {
    /* rien à oublier */
  }
}

/**
 * L'agenda dédié à un enfant, créé au besoin.
 *
 * Un agenda PAR ENFANT, et non une poignée d'événements dans l'agenda principal :
 * c'est ce qui permet au parent de masquer, de renommer ou de **supprimer d'un geste**
 * tout ce que l'application a écrit, sans toucher au sien.
 *
 * **On ne peut pas chercher l'agenda existant en listant.** `calendarList.list` n'accepte
 * que les portées qui ouvrent l'agenda du parent (`calendar`, `calendar.readonly`,
 * `calendar.calendarlist…`) — jamais `calendar.app.created`, qui ne donne accès qu'aux
 * agendas créés ici. Cet appel répondait donc « 403 insufficient authentication scopes »
 * dès la première synchronisation, **portée pourtant accordée**, et faisait accuser à
 * tort la configuration du projet Google. On retient l'identifiant nous-mêmes et on le
 * vérifie par `calendars.get`, qui, lui, accepte la portée.
 */
async function agendaDeLEnfant(jeton: string, nom: string): Promise<string> {
  const connu = agendasConnus()[nom]
  if (connu) {
    try {
      await appeler(jeton, `/calendars/${encodeURIComponent(connu)}`)
      return connu
    } catch (e) {
      // Un jeton refusé ou une portée absente ne disent rien de l'agenda : en créer un
      // second dans ce cas ne ferait qu'ajouter du désordre à la panne.
      if ((e as { statut?: number })?.statut === 401) throw e
      if (e instanceof Error && e.message === 'portee-absente') throw e
      // Reste le cas normal : le parent a supprimé l'agenda. On en refait un.
    }
  }

  const cree = await appeler<{ id: string }>(jeton, '/calendars', {
    method: 'POST',
    body: JSON.stringify({ summary: nom, timeZone: 'Europe/Luxembourg' }),
  })
  retenirAgenda(nom, cree.id)
  return cree.id
}

/**
 * La propriété privée qui marque un événement comme écrit par cette application, pour CET
 * enfant. Deux enfants de même prénom partagent un agenda (il porte le prénom) : sans
 * l'identifiant de l'enfant dans la marque, la synchronisation de l'un effacerait les
 * rendez-vous de l'autre.
 */
const PROPRIETE_ENFANT = 'busScolaireEnfant'

/**
 * L'identifiant que Google accepte : base32hex, `[a-v0-9]`, 5 à 1024 caractères. Tout autre
 * caractère devient `0` — l'encodage d'origine, à garder tel quel : la reconnaissance des
 * événements des versions précédentes le rejoue.
 */
export const identifiantGoogle = (id: string): string => id.toLowerCase().replace(/[^a-v0-9]/g, '0')

/** Convertit un `EvenementRecurrent` en événement Google. */
function versEvenementGoogle(e: EvenementRecurrent, enfantId: string) {
  const [h, m] = e.heure.split(':')
  const debut = `${e.debut}T${h}:${m}:00`
  const finMinutes = Number(h) * 60 + Number(m) + e.duree
  const fin =
    `${e.debut}T${String(Math.floor(finMinutes / 60) % 24).padStart(2, '0')}` +
    `:${String(finMinutes % 60).padStart(2, '0')}:00`

  return {
    // Identifiant stable, dérivé de ce qu'est le rendez-vous : une resynchronisation
    // remplace l'événement au lieu d'en créer un second.
    id: identifiantGoogle(e.id),
    // Un événement supprimé garde son identifiant côté Google : sans statut explicite, une
    // mise à jour le laisserait annulé.
    status: 'confirmed' as const,
    extendedProperties: { private: { [PROPRIETE_ENFANT]: enfantId } },
    summary: e.titre,
    location: e.lieu,
    description: e.description,
    start: { dateTime: debut, timeZone: 'Europe/Luxembourg' },
    end: { dateTime: fin, timeZone: 'Europe/Luxembourg' },
    recurrence: [
      `RRULE:FREQ=WEEKLY;BYDAY=${e.jours.map((j) => JOUR_ICS[j]).join(',')};UNTIL=${e.fin.replace(/-/g, '')}T235959Z`,
      ...(e.exclusions.length
        ? [`EXDATE;TZID=Europe/Luxembourg:${e.exclusions.map((iso) => `${iso.replace(/-/g, '')}T${h}${m}00`).join(',')}`]
        : []),
    ],
    reminders:
      e.rappel !== null
        ? { useDefault: false, overrides: [{ method: 'popup', minutes: e.rappel }] }
        : { useDefault: false, overrides: [] },
  }
}

const statutDe = (erreur: unknown) => (erreur as { statut?: number })?.statut

/**
 * Écrit un événement à un identifiant choisi par nous, qu'il existe déjà ou non.
 *
 * Google n'a pas de « poser à cet identifiant » : `events.update` (PUT) exige un
 * événement existant et répond 404 sinon, `events.insert` (POST) refuse un identifiant
 * déjà pris avec un 409. Le `PUT` seul écrivait donc… rien du tout à la première
 * synchronisation : 404 sur chaque événement, comptés en échecs silencieux.
 *
 * On tente la mise à jour d'abord : c'est le cas courant dès la deuxième fois, et cela
 * évite de créer un doublon si les deux appels se croisent.
 */
async function ecrireEvenement(
  jeton: string,
  agenda: string,
  corps: ReturnType<typeof versEvenementGoogle>,
): Promise<void> {
  const base = `/calendars/${encodeURIComponent(agenda)}/events`
  const mettreAJour = () =>
    appeler(jeton, `${base}/${corps.id}`, { method: 'PUT', body: JSON.stringify(corps) })
  try {
    await mettreAJour()
  } catch (e) {
    if (statutDe(e) !== 404) throw e
    try {
      await appeler(jeton, base, { method: 'POST', body: JSON.stringify(corps) })
    } catch (f) {
      // 409 : l'identifiant existe encore comme événement supprimé, que `insert` refuse.
      // Il se ressuscite par une mise à jour au statut `confirmed`.
      if (statutDe(f) !== 409) throw f
      await mettreAJour()
    }
  }
}

export interface ResultatSynchronisation {
  agenda: string
  ecrits: number
  /** Événements de l'application que l'export ne produit plus, retirés de l'agenda. */
  supprimes: number
  echecs: number
  /** Le listage de l'agenda a échoué : les écritures sont faites, le nettoyage ne l'est pas. */
  nettoyageEchoue?: boolean
}

export interface EvenementListe {
  id: string
  summary?: string
  /** Présent sur une occurrence modifiée d'une série : celle-là est au parent, pas à nous. */
  recurringEventId?: string
  extendedProperties?: { private?: Record<string, string> }
}

async function listerEvenements(jeton: string, agenda: string): Promise<EvenementListe[]> {
  const evenements: EvenementListe[] = []
  let page: string | undefined
  do {
    const params = new URLSearchParams({ maxResults: '2500', showDeleted: 'false' })
    if (page) params.set('pageToken', page)
    const rep = await appeler<{ items?: EvenementListe[]; nextPageToken?: string }>(
      jeton,
      `/calendars/${encodeURIComponent(agenda)}/events?${params}`,
    )
    evenements.push(...(rep.items ?? []))
    page = rep.nextPageToken
  } while (page)
  return evenements
}

/**
 * Cet événement a-t-il été écrit par l'application pour cet enfant ?
 *
 * Les événements actuels portent une propriété privée à l'identifiant de l'enfant. Ceux des
 * versions d'avant n'en portent pas : on les reconnaît à la forme exacte de leur
 * identifiant positionnel (l'enfant, un type de trajet, un entier — ou « depose » /
 * « recuperation » et une heure) ET à un titre qui commence par le prénom suivi du tiret
 * long que l'application met toujours. Un événement que le parent a créé lui-même dans cet
 * agenda n'a ni l'un ni l'autre : il n'est jamais touché.
 */
export function appartientALApplication(
  e: EvenementListe,
  enfantId: string,
  prenom: string,
  enfantsConnus: string[] = [enfantId],
): boolean {
  const marque = e.extendedProperties?.private?.[PROPRIETE_ENFANT]
  // Une marque d'un enfant que cet appareil ne connaît plus (lien de partage importé,
  // enfant recréé) est tout aussi écrite par nous, et plus personne ne la mettra à jour.
  if (marque !== undefined) return marque === enfantId || !enfantsConnus.includes(marque)

  const prefixe = identifiantGoogle(enfantId)
  const ancien = new RegExp(`^${prefixe}0(?:(?:depose|recuperation)0\\d{4}|[a-v0-9]+0\\d+)$`)
  return ancien.test(e.id) && (e.summary ?? '').startsWith(`${prenom} — `)
}

/**
 * Écrit les rendez-vous d'un enfant dans son agenda dédié, et retire ceux que l'application
 * y avait écrits et que l'export ne produit plus.
 *
 * Les identifiants étant stables, une seconde synchronisation met à jour au lieu de
 * dupliquer. Ce qui n'est plus produit — un trajet que le plan du campus supprime, un jour
 * retiré, ou un identifiant positionnel d'une ancienne version — est supprimé : sans cela,
 * l'ancien rendez-vous continuait de sonner à l'heure d'un bus qui n'existe plus.
 *
 * Sans rendez-vous à écrire et sans agenda déjà créé, rien n'est fait : un enfant sans bus
 * n'a pas à recevoir un agenda vide.
 *
 * Le retrait ne se fait que si `retirerPerimes` le permet : voir `RETRAIT_GOOGLE_ACTIF`.
 */
export async function synchroniserEnfant(
  jeton: string,
  enfant: { id: string; prenom: string },
  evenements: EvenementRecurrent[],
  enfantsConnus: string[] = [enfant.id],
  retirerPerimes: boolean = RETRAIT_GOOGLE_ACTIF,
): Promise<ResultatSynchronisation> {
  const nom = `Bus scolaire — ${enfant.prenom}`
  if (!evenements.length && !agendasConnus()[nom]) {
    return { agenda: nom, ecrits: 0, supprimes: 0, echecs: 0 }
  }
  const agenda = await agendaDeLEnfant(jeton, nom)

  let ecrits = 0
  let echecs = 0
  const produits = new Set<string>()
  for (const e of evenements) {
    const corps = versEvenementGoogle(e, enfant.id)
    produits.add(corps.id)
    try {
      await ecrireEvenement(jeton, agenda, corps)
      ecrits++
    } catch (erreur) {
      // Un refus d'autorisation ne se répare pas en passant à l'événement suivant : les
      // autres écritures échoueront toutes de la même façon, et le compte rendu
      // annoncerait « 0 rendez-vous écrits » comme une réussite. On remonte pour que
      // l'écran dise quoi faire.
      if (statutDe(erreur) === 401) throw erreur
      if (erreur instanceof Error && erreur.message === 'portee-absente') throw erreur
      echecs++
    }
  }

  // On garde ce que l'export PRODUIT, pas ce qui a été écrit : un rendez-vous dont
  // l'écriture a échoué garde sa version précédente au lieu de disparaître.
  let supprimes = 0
  if (!retirerPerimes) return { agenda: nom, ecrits, supprimes, echecs }

  let existants: EvenementListe[]
  try {
    existants = await listerEvenements(jeton, agenda)
  } catch (erreur) {
    if (statutDe(erreur) === 401) throw erreur
    if (erreur instanceof Error && erreur.message === 'portee-absente') throw erreur
    // Les écritures sont passées : un listage refusé ne doit pas empêcher les autres
    // enfants d'être synchronisés. On le dit enfant par enfant.
    return { agenda: nom, ecrits, supprimes, echecs, nettoyageEchoue: true }
  }
  for (const existant of existants) {
    if (produits.has(existant.id)) continue
    // Une occurrence modifiée (note, changement d'heure du parent) hérite de la marque et
    // d'un identifiant `<série>_<date>` : la supprimer ferait disparaître le travail du
    // parent. Aucun de nos identifiants ne contient de `_`.
    if (existant.recurringEventId || existant.id.includes('_')) continue
    if (!appartientALApplication(existant, enfant.id, enfant.prenom, enfantsConnus)) continue
    try {
      await appeler(
        jeton,
        `/calendars/${encodeURIComponent(agenda)}/events/${encodeURIComponent(existant.id)}`,
        { method: 'DELETE' },
      )
      supprimes++
    } catch (erreur) {
      if (statutDe(erreur) === 401) throw erreur
      if (erreur instanceof Error && erreur.message === 'portee-absente') throw erreur
      // Déjà parti entre-temps (404, 410) : c'est le résultat voulu.
      if (statutDe(erreur) !== 404 && statutDe(erreur) !== 410) echecs++
    }
  }

  return { agenda: nom, ecrits, supprimes, echecs }
}
