/**
 * Mise en forme des données pour l'affichage.
 *
 * Isolé du moteur : `plan.ts` ne connaît que des identifiants, c'est ici qu'on les
 * traduit en texte lisible.
 */
import type { Traduction } from '../i18n'
import { depuisIso, etatDuJour, isoDate } from './calendrier'
import { arret as trouverArret, planAu, plansConnus } from './donnees'
import { semaineEnfant, type ContexteEnfant } from './plan'
import type {
  Arret,
  ArretDesservi,
  ChangementBascule,
  JourneeEnfant,
  Jour,
  TrajetAvantApres,
  Ligne,
  PresenceHorsLimites,
  Service,
  Trajet,
  TypeTrajet,
} from './types'

const ORDRE_DES_TRAJETS: TypeTrajet[] = [
  'aller-matin',
  'navette-dillendapp-matin',
  'retour-midi',
  'navette-dillendapp-midi',
  'aller-apres-midi',
  'navette-dillendapp-retour',
  'retour-soir',
  'retour-soir-dillendapp',
]

/**
 * La bascule du campus pour toute la feuille du foyer, en une ligne.
 *
 * Le détail enfant par enfant (avant/après, trajets, jours) mesurait 250 mm pour trois
 * enfants : la feuille passait sur deux pages A4 pendant toute la fenêtre d'avis. La
 * feuille ne garde que ce qui fait agir — la date et qui est concerné — et renvoie à
 * l'application pour le reste.
 */
export function avisDuFoyer(
  contextes: ContexteEnfant[],
): { du: string; prenoms: string[] } | undefined {
  const concernes = contextes.flatMap((ctx) => {
    const avis = changementDeLaSemaine(semaineEnfant(ctx))
    return avis ? [{ du: avis.du, prenom: ctx.enfant.prenom }] : []
  })
  if (!concernes.length) return undefined
  return { du: concernes[0].du, prenoms: concernes.map((c) => c.prenom) }
}

/**
 * L'avis de bascule d'un enfant pour la semaine, en un seul exemplaire : les cinq jours
 * disent presque toujours la même chose, et un avis par jour ferait déborder la feuille.
 * Un trajet identique d'un jour à l'autre ne se lit qu'une fois.
 */
export function changementDeLaSemaine(journees: JourneeEnfant[]): ChangementBascule | undefined {
  const avis = journees.flatMap((j) => (j.changement ? [j.changement] : []))
  if (!avis.length) return undefined
  // Un jour d'école se lit sur le plan du campus, pas sur la semaine consultée : les
  // navettes internes de l'ancien plan ajouteraient des jours et le texte de l'avis
  // changerait d'une date de consultation à l'autre. Le moteur ne vide pas les fériés
  // (`journeeBrute`) : un jour férié de la semaine compte donc comme un jour d'école.
  const joursDEcole = journees.filter((j) => j.jourDEcoleDuCampus || j.changement).map((j) => j.jour)
  const completes = (jours: Jour[]) => joursDEcole.every((j) => jours.includes(j))

  const variantes = new Map<string, TrajetAvantApres>()
  for (const j of journees) {
    for (const t of j.changement?.trajets ?? []) {
      const cle = JSON.stringify(t)
      const connu = variantes.get(cle)
      if (connu) connu.jours!.push(j.jour)
      else variantes.set(cle, { ...t, jours: [j.jour] })
    }
  }
  // L'ordre de la journée, et non celui où les types apparaissent dans la semaine ; le tri
  // est stable, donc les variantes d'un même type restent côte à côte.
  const trajets = [...variantes.values()]
    .sort((x, y) => ORDRE_DES_TRAJETS.indexOf(x.type) - ORDRE_DES_TRAJETS.indexOf(y.type))
    .map(({ jours, ...t }) => (completes(jours!) ? t : { ...t, jours }))

  const joursDesManquants = new Map<TypeTrajet, Jour[]>()
  for (const j of journees) {
    for (const m of j.changement?.manquants ?? []) {
      joursDesManquants.set(m.type, [...(joursDesManquants.get(m.type) ?? []), j.jour])
    }
  }
  const manquants = [...joursDesManquants]
    .sort(([x], [y]) => ORDRE_DES_TRAJETS.indexOf(x) - ORDRE_DES_TRAJETS.indexOf(y))
    .map(([type, jours]) => (completes(jours) ? { type } : { type, jours }))

  return {
    ...avis[0],
    mode: avis.find((a) => a.mode)?.mode ?? null,
    ecole: avis.find((a) => a.ecole)?.ecole ?? null,
    trajets,
    manquants,
  }
}

/** « 4 janvier 2027 », dans la langue de l'écran. */
export function dateLisible(iso: string, langue: string, t: Traduction['t']): string {
  const [a, m, j] = iso.split('-').map(Number)
  // Certains navigateurs n'embarquent pas le luxembourgeois : `Intl` se replie alors, sans
  // le dire, sur la langue du navigateur.
  if (!Intl.DateTimeFormat.supportedLocalesOf(langue).length) {
    return t('dates.longue', { jour: j, mois: t(`mois.${m}`), annee: a })
  }
  return new Date(a, m - 1, j).toLocaleDateString(langue, { day: 'numeric', month: 'long', year: 'numeric' })
}

/** L'instant d'une publication : date et heure. */
export function momentLisible(instant: string, langue: string, t: Traduction['t']): string {
  const d = new Date(instant)
  if (Intl.DateTimeFormat.supportedLocalesOf(langue).length) return d.toLocaleString(langue)
  if (Number.isNaN(d.getTime())) return instant
  const heure = [d.getHours(), d.getMinutes()].map((n) => String(n).padStart(2, '0')).join(':')
  return `${dateLisible(isoDate(d), langue, t)} ${heure}`
}

/** Borne d'une perturbation : laissée en AAAA-MM-JJ hors du luxembourgeois. */
export function borneLisible(iso: string, langue: string, t: Traduction['t']): string {
  return langue === 'lb' ? dateLisible(iso, langue, t) : iso
}

/** Le texte qui dit pourquoi une heure de présence ne tient pas ce jour-là. */
export function cleHorsLimites(h: PresenceHorsLimites): string {
  if (h.limite === null) return 'dillendapp.horsLimitesAucune'
  return h.moment === 'matin' ? 'dillendapp.horsLimitesMatin' : 'dillendapp.horsLimitesSoir'
}

/** Vers quoi va ce trajet. */
export function destinationTrajet(type: TypeTrajet): 'ecole' | 'maison' | 'dillendapp' {
  switch (type) {
    case 'aller-matin':
    case 'aller-apres-midi':
    case 'navette-dillendapp-matin':
    case 'navette-dillendapp-retour':
      return 'ecole'
    case 'retour-midi':
    case 'retour-soir':
      return 'maison'
    case 'navette-dillendapp-midi':
    case 'retour-soir-dillendapp':
      return 'dillendapp'
  }
}

/**
 * Le sens d'un trajet, qui décide de l'heure à mettre en avant.
 *
 * Sur un aller, le parent doit savoir quand partir de l'arrêt : c'est l'heure de départ
 * qui compte. Sur un retour, il doit savoir quand aller chercher l'enfant : c'est
 * l'heure d'arrivée.
 */
export function sensTrajet(type: TypeTrajet): 'aller' | 'retour' {
  return destinationTrajet(type) === 'ecole' ? 'aller' : 'retour'
}

/**
 * L'arrêt d'un trajet qui concerne le parent, et lui seul.
 *
 * À l'aller c'est celui du départ — l'endroit où il faut être ; au retour celui de
 * l'arrivée — l'endroit où l'enfant descend. L'autre bout est l'école, que la
 * destination nomme déjà : l'afficher aussi doublerait la ligne sans rien apprendre.
 *
 * C'est cet arrêt-là qui change les jours où le parent a réglé une adresse dérogatoire,
 * et donc celui qu'une feuille doit nommer.
 */
export function arretCoteFamille(trajet: Trajet): Arret {
  return sensTrajet(trajet.type) === 'retour' ? trajet.arrivee.arret : trajet.depart.arret
}

/**
 * Aligne les services d'une ligne sur une même colonne d'arrêts, pour l'affichage
 * en tableau.
 *
 * On ne peut pas se contenter de l'index : sur l'Aller 1, la course de l'après-midi
 * part de Beckerich alors que celle du matin commence à Huttange. Aligner par
 * position décalerait toute la colonne du matin d'un cran. On parcourt donc les deux
 * séquences en parallèle, en avançant dans le service quand l'arrêt correspond.
 */
export function alignerServices(ligne: Ligne): {
  reference: ArretDesservi[]
  colonnes: { service: Service; cases: (ArretDesservi | null)[] }[]
} {
  const reference = ligne.services.reduce((a, b) =>
    b.arrets.length > a.arrets.length ? b : a,
  ).arrets

  const colonnes = ligne.services.map((service) => {
    let curseur = 0
    const cases = reference.map((ref) => {
      for (let k = curseur; k < service.arrets.length; k++) {
        if (service.arrets[k].arret === ref.arret) {
          curseur = k + 1
          return service.arrets[k]
        }
      }
      return null
    })
    return { service, cases }
  })

  return { reference, colonnes }
}

/**
 * Nom affiché d'un arrêt : « Noerdange · École », « Hovelange · Kneppchen ».
 * Les noms propres luxembourgeois ne sont jamais traduits ; les mots génériques le sont.
 */
export function nomArret(a: Arret, t: Traduction['t']): string {
  const lieu = a.lieuNom ?? (a.lieuCle ? t(`arrets.${a.lieuCle}`) : '')
  // Un arrêt « village » porte déjà le nom de la localité : inutile de le répéter.
  if (!lieu || a.lieuCle === 'village') return a.village
  return `${a.village} · ${lieu}`
}

export function nomArretParId(id: string, t: Traduction['t']): string {
  return nomArret(trouverArret(id), t)
}

/**
 * Le nom de l'arrêt, suivi des noms que la brochure communale lui donne.
 *
 * Un parent choisit son arrêt la brochure à la main : il y lit « Sportshal/Op der
 * Halte » et cherche cette étiquette dans la liste. Sans les alias, il ne la trouve pas.
 * Réservé aux endroits où l'on CHOISIT un arrêt — ailleurs, le nom canonique suffit et
 * la mention alourdirait chaque ligne d'horaire.
 */
export function nomArretAvecAlias(a: Arret, t: Traduction['t']): string {
  const nom = nomArret(a, t)
  if (!a.aliases?.length) return nom
  // Virgule et non « · » : ce dernier sépare déjà le village du lieu dans le nom
  // lui-même, et le réemployer ferait lire « Op der Halte · Op der Halte » comme un
  // seul arrêt à rallonge.
  return `${nom} — ${t('arrets.aussiAppele', { noms: a.aliases.join(', ') })}`
}

/** Heure affichable, ou mention explicite quand le plan ne la publie pas. */
export function heureOuMention(heure: string | null, t: Traduction['t']): string {
  return heure ?? t('trajets.heureNonPubliee')
}

/** « 1,2 km » ou « 640 m » selon la distance. */
export function distanceLisible(metres: number): string {
  if (metres < 950) return `${Math.round(metres / 10) * 10} m`
  return `${(metres / 1000).toFixed(1).replace('.', ',')} km`
}

/** Le plan chargé est-il encore dans sa période de validité ? */
export function planPerime(aujourdhui = new Date()): boolean {
  // `toISOString()` rend une date UTC : à Luxembourg, le lendemain de l'échéance, le
  // plan se serait dit valable jusqu'à 01:00 ou 02:00 du matin. `isoDate` existe
  // précisément pour ce piège, et `valideAu` est une date locale. R66.
  const jour = isoDate(aujourdhui)
  if (jour <= planAu(jour).valideAu) return false
  const suivant = plansConnus().find((p) => p.valideDu > jour)
  if (!suivant) return true
  // Entre deux plans, l'avis ne vaut que si un jour d'école tombe dans le trou : les
  // vacances de Noël 2026 séparent l'ancien plan de celui du campus sans qu'un seul bus
  // manque (#98). Un jour que le calendrier ne connaît pas compte comme un trou.
  for (let d = depuisIso(jour); isoDate(d) < suivant.valideDu; d = lendemain(d)) {
    const etat = etatDuJour(d)
    if (etat.ecole || etat.raison === 'annee-inconnue') return true
  }
  return false
}

function lendemain(d: Date): Date {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1)
}

/** Liste lisible : « 2025/2026 et 2026/2027 ». */
export function listeLisible(elements: string[], t: Traduction['t']): string {
  if (elements.length <= 1) return elements[0] ?? ''
  return `${elements.slice(0, -1).join(', ')} ${t('commun.et')} ${elements.at(-1)}`
}
