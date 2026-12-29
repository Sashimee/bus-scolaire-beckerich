/**
 * Moteur du plan de bus.
 *
 * Fonction centrale : `trajetsDuJour(contexte, jour)`. Tout le reste de l'application
 * — accueil, fiche enfant, export calendrier, feuille imprimable — passe par elle.
 * Une erreur ici ferait rater un bus à un enfant : c'est le fichier le plus testé.
 */
import { datesDeLaSemaine, depuisIso, etatDuJour, isoDate } from './calendrier'
import { distanceMarche, distanceVolOiseau, tempsMarche } from './distance'
import {
  arret,
  arretEcoleDuCycle,
  arrets,
  basculeASignaler,
  cycleSansBus,
  ecoleAPiedMaxMinutes,
  horairesDuCycle,
  incertitude,
  maisonRelaisAu,
  planAu,
  planCouvre,
  versionCorrectionsArrets,
} from './donnees'
import type {
  Adresse,
  Arret,
  ArretDesservi,
  ChangementBascule,
  Coord,
  CoteFamille,
  Direction,
  Enfant,
  Etape,
  Jour,
  JourneeEnfant,
  Ligne,
  ModeDeplacement,
  Periode,
  PresenceHorsLimites,
  Reserve,
  SensAdresse,
  Service,
  Trajet,
  TrajetAvantApres,
  TypeTrajet,
} from './types'
import { JOURS } from './types'

/** Deux arrêts distants de moins de ça sont considérés comme le même point d'embarquement. */
const RAYON_EQUIVALENCE_M = 150

/** Convertit « 07:25 » en minutes depuis minuit. `null` si l'heure n'est pas publiée. */
export function enMinutes(heure: string | null): number | null {
  if (!heure) return null
  const [h, m] = heure.split(':').map(Number)
  return h * 60 + m
}

/** L'inverse : 445 → « 07:25 ». Borné à la journée, sans débordement. */
export function enHeure(minutes: number): string {
  const borne = Math.max(0, Math.min(24 * 60 - 1, Math.round(minutes)))
  return `${String(Math.floor(borne / 60)).padStart(2, '0')}:${String(borne % 60).padStart(2, '0')}`
}

/**
 * Les deux inscriptions au périscolaire, déduites quand elles ne sont pas enregistrées.
 *
 * Une seule case commandait autrefois le repas et la présence. Les configurations
 * enregistrées avant la séparation, et les liens de partage antérieurs, ne portent que
 * cette case — voire rien du tout. On retombe alors sur ce que le parent a réellement
 * saisi, faute de quoi une famille inscrite verrait sa configuration s'évaporer à la
 * mise à jour.
 */
export function deduireInscriptions(enfant: Enfant): { midi: boolean; horsMidi: boolean } {
  const heuresSaisies = JOURS.some(
    (j) => enfant.dillendappDepuis?.[j] || enfant.dillendappJusqua?.[j],
  )
  const repasAuDillendapp = JOURS.some((j) => enfant.repas[j] === 'dillendapp')
  return {
    midi: enfant.periscolaireMidi ?? enfant.periscolaire ?? repasAuDillendapp,
    horsMidi:
      enfant.periscolaireHorsMidi ?? ((enfant.periscolaire ?? repasAuDillendapp) && heuresSaisies),
  }
}

/**
 * Arrêts confondus avec celui-ci sur le terrain. Le plan officiel note par exemple
 * « École/Dillendapp » pour un même point : le Dillendapp est à 90 m de l'école de
 * Beckerich, et un enfant passe de l'un à l'autre à pied sans que ce soit un trajet.
 */
export function arretsEquivalents(id: string): string[] {
  const ref = arret(id)
  return arrets
    .filter((a) => distanceVolOiseau(ref.coord, a.coord) <= RAYON_EQUIVALENCE_M)
    .map((a) => a.id)
}

/**
 * Une réservation est-elle satisfaite ? Sert aussi bien pour une ligne entière que
 * pour un arrêt particulier d'une course.
 *
 * `inscritDillendapp` dit que l'enfant fréquente la maison relais ce jour-là, à quelque
 * moment que ce soit. Ce n'est pas la même chose que « déjeune au Dillendapp » : depuis
 * que la présence du matin et celle du soir sont indépendantes du repas, un enfant peut
 * rentrer manger chez lui et rejoindre la maison relais après la classe. Les dessertes
 * réservées aux inscrits doivent lui rester ouvertes.
 */
function reserveSatisfaite(
  r: Reserve | undefined,
  enfant: Enfant,
  villageDomicile: string,
  inscritDillendapp: boolean,
): boolean {
  if (!r) return true

  // Certains villages sont admis quel que soit le cycle : c'est le cas de Huttange,
  // dont les enfants n'ont pas d'autre desserte à ces heures-là.
  const village = villageDomicile.toLowerCase()
  if (r.villagesAussiAdmis?.some((v) => v.toLowerCase() === village)) return true

  if (r.cycles && !r.cycles.includes(enfant.cycle)) return false
  if (r.conditionDillendapp && !inscritDillendapp) return false
  return true
}

interface Liaison {
  ligne: Ligne
  service: Service
  depart: Etape
  arrivee: Etape
  notes: string[]
}

/**
 * Trouve, dans un service, le couple (montée, descente) le plus direct entre deux
 * ensembles d'arrêts. Certaines lignes passent deux fois au même endroit — l'Aller 3
 * dessert le Dillendapp à 07:38 puis à 07:52 — d'où la recherche sur toutes les paires.
 */
function meilleurePaire(
  service: Service,
  depuis: string[],
  vers: string[],
  utilisable: (a: ArretDesservi) => boolean,
  /** Ne monter qu'à cette minute ou après. `null` = aucune contrainte. */
  auPlusTot: number | null,
): { i: number; j: number } | null {
  let meilleur: { i: number; j: number } | null = null
  for (let i = 0; i < service.arrets.length; i++) {
    if (!depuis.includes(service.arrets[i].arret)) continue
    if (!utilisable(service.arrets[i])) continue
    // La contrainte d'heure porte sur la MONTÉE, donc sur le choix de la paire. Filtrer
    // la liaison une fois formée écartait la course entière alors qu'un second passage
    // au même arrêt restait prenable : l'Aller 3 dessert le Dillendapp deux fois. R66.
    const montee = enMinutes(service.arrets[i].heure)
    if (auPlusTot !== null && montee !== null && montee < auPlusTot) continue
    for (let j = i + 1; j < service.arrets.length; j++) {
      if (!vers.includes(service.arrets[j].arret)) continue
      if (!utilisable(service.arrets[j])) continue
      // Les heures publiées doivent rester croissantes : sinon la paire décrit un
      // passage antérieur et l'enfant ne peut pas l'emprunter.
      const hi = enMinutes(service.arrets[i].heure)
      const hj = enMinutes(service.arrets[j].heure)
      if (hi !== null && hj !== null && hj < hi) continue
      if (!meilleur || j - i < meilleur.j - meilleur.i) meilleur = { i, j }
      break
    }
  }
  return meilleur
}

interface RechercheOptions {
  jour: Jour
  depuis: string[]
  vers: string[]
  periodes: Periode[]
  directions: Direction[]
  enfant: Enfant
  villageDomicile: string
  /** L'enfant fréquente-t-il la maison relais ce jour-là, à un moment quelconque ? */
  inscritDillendapp: boolean
  /** Ne retenir que les courses qui partent à cette heure ou après. */
  apres?: string | null
  /** La date du calcul : elle choisit le plan. */
  date: string
}

/** Toutes les liaisons possibles pour un déplacement donné, triées par heure de départ. */
function liaisons(o: RechercheOptions): Liaison[] {
  const trouvees: Liaison[] = []

  // Une course déjà partie quand l'enfant arrive ne lui sert à rien. Les heures non
  // publiées échappent au filtre : on ne peut rien en dire, et les écarter reviendrait
  // à affirmer que la course ne convient pas.
  const seuil = enMinutes(o.apres ?? null)

  // Un arrêt n'est empruntable que s'il est réellement desservi et que sa restriction
  // propre est satisfaite : le plan liste par exemple Huttange sur l'Aller 2 sans le
  // desservir, et n'ouvre le départ de 07:25 sur l'Aller 1 qu'aux cycles 3.
  const utilisable = (a: ArretDesservi) =>
    a.desservi !== false &&
    reserveSatisfaite(a.reserve, o.enfant, o.villageDomicile, o.inscritDillendapp)

  for (const ligne of planAu(o.date).lignes) {
    if (!o.directions.includes(ligne.direction)) continue
    if (!reserveSatisfaite(ligne.reserve, o.enfant, o.villageDomicile, o.inscritDillendapp))
      continue

    for (const service of ligne.services) {
      if (!service.jours.includes(o.jour)) continue
      if (!o.periodes.includes(service.periode)) continue

      const paire = meilleurePaire(service, o.depuis, o.vers, utilisable, seuil)
      if (!paire) continue

      const d = service.arrets[paire.i]
      const a = service.arrets[paire.j]
      trouvees.push({
        ligne,
        service,
        depart: { arret: arret(d.arret), heure: d.heure },
        arrivee: { arret: arret(a.arret), heure: a.heure },
        notes: [...(d.notes ?? []), ...(a.notes ?? [])],
      })
    }
  }

  // Tri par heure de départ. Les courses sans heure publiée passent en dernier :
  // elles sont utilisables mais moins informatives pour le parent.
  return trouvees.sort((x, y) => {
    const hx = enMinutes(x.depart.heure)
    const hy = enMinutes(y.depart.heure)
    if (hx === null) return 1
    if (hy === null) return -1
    return hx - hy
  })
}

export interface ArretProche {
  arret: Arret
  distance: number
  temps: number
}

/** Tous les arrêts, du plus proche au plus éloigné d'un point. */
export function arretsProches(coord: Coord): ArretProche[] {
  return arrets
    .map((a) => ({
      arret: a,
      distance: distanceMarche(coord, a.coord),
      temps: tempsMarche(coord, a.coord),
    }))
    .sort((x, y) => x.distance - y.distance)
}

/** De quel côté du trajet on cherche l'arrêt : celui du départ, ou celui du retour. */
export type SensArret = 'depart' | 'arrivee'

/** Les arrêts d'un jour : au départ, à la coupure de midi, et au retour du soir. */
export interface ArretsDuJour {
  matin: ArretProche | null
  /** Où l'enfant déjeune quand il ne rentre pas chez lui. Ne sert que les jours où il
   *  y a cours l'après-midi : sinon le retour de midi est le retour de la journée. */
  midi: ArretProche | null
  soir: ArretProche | null
}

export interface ContexteEnfant {
  enfant: Enfant
  /** Le jour pour lequel le contexte est calculé : il choisit le plan et la répartition
   *  des écoles. Un contexte calculé hier ne vaut pas pour la rentrée du campus. */
  date: string
  /**
   * Le jour où l'on consulte, qui ne change pas quand le contexte est recalculé pour un
   * autre jour de la semaine : la fenêtre de l'avis de bascule se juge sur lui, pas sur
   * la date du jour affiché.
   */
  consultation: string
  /** Le domicile d'où le contexte est calculé : la semaine en a besoin pour se recalculer
   *  jour par jour. */
  adresse: Adresse
  arretDomicile: Arret
  arretEcole: Arret
  distance: number
  temps: number
  /**
   * L'enfant va à l'école à pied. Sous un plan qui borne la marche, c'est que l'école
   * n'est pas plus loin que l'arrêt le plus proche qui la dessert et à portée ; sous
   * l'ancien plan, que l'école est l'arrêt le plus proche, sans plus.
   */
  marcheDirecte: boolean
  /**
   * Minutes de marche jusqu'à l'école quand elle est plus près que l'arrêt utilisé mais
   * trop loin pour y aller à pied : l'enfant garde son bus, et le parent l'apprend.
   */
  ecoleTropLoinAPied: number | null
  /**
   * Le cycle n'est pas desservi par le transport scolaire — le précoce aujourd'hui.
   *
   * Le plan de bus contient bien des courses qui passent par le village et par l'école
   * de ces enfants : les chercher en rend quatre par jour, plausibles et fausses. La
   * seule réponse juste est qu'il n'y a pas de bus, et de le dire. R65.
   */
  sansTransport: boolean
  /**
   * L'arrêt réellement utilisé chaque jour, dans chaque sens. Il ne diffère du
   * domicile que les jours où le parent a déclaré une adresse dérogatoire.
   */
  arretsParJour: Record<Jour, ArretsDuJour>
}

/**
 * Le plus proche arrêt réellement utile depuis (ou vers) un point donné.
 *
 * Ce n'est pas simplement l'arrêt le plus proche : encore faut-il qu'une ligne y passe
 * DANS LE BON SENS vers l'école de son cycle. Un enfant d'Hovelange scolarisé à
 * Noerdange ne peut pas prendre l'Aller 1, qui dessert Noerdange avant Hovelange ;
 * il lui faut l'Aller 2.
 *
 * Le sens compte : un arrêt desservi le matin vers l'école ne l'est pas forcément au
 * retour. Chercher l'arrêt d'une adresse de retour avec le critère du matin donnerait
 * un arrêt où aucun bus ne dépose jamais l'enfant.
 */
export function arretUtile(
  coord: Coord,
  enfant: Enfant,
  sens: SensArret,
  date: string,
): ArretProche | null {
  const arretEcole = arretEcoleDuCycle(enfant.cycle, date)
  const proches = arretsProches(coord)
  if (!proches.length) return null

  // Le plan 2025/2026 n'a pas de bloc `marche` : on y garde la règle d'origine, sans
  // borne, pour que rien ne bouge avant la bascule.
  const maxMarche = ecoleAPiedMaxMinutes(date)
  if (maxMarche === undefined && proches[0].arret.id === arretEcole.id) return proches[0]

  const ecole = arretsEquivalents(arretEcole.id)

  for (const p of proches) {
    if (p.arret.id === arretEcole.id) {
      // L'école vient avant tout arrêt qui la dessert : elle n'est pas plus loin que le
      // bus. À portée de marche, l'enfant y va à pied ; sinon il garde son bus.
      if (maxMarche !== undefined && p.temps <= maxMarche) return p
      continue
    }
    const utile = JOURS.some(
      (jour) =>
        liaisons({
          jour,
          depuis: sens === 'depart' ? [p.arret.id] : ecole,
          vers: sens === 'depart' ? ecole : [p.arret.id],
          periodes: sens === 'depart' ? ['matin'] : ['midi', 'soir'],
          directions: sens === 'depart' ? ['vers-ecole'] : ['vers-domicile'],
          enfant,
          villageDomicile: p.arret.village,
          inscritDillendapp: enfant.repas[jour] === 'dillendapp',
          date,
        }).length > 0,
    )
    if (utile) return p
  }
  return null
}

/**
 * Les minutes de marche jusqu'à l'école quand elle est plus près que l'arrêt utilisé mais
 * trop loin pour y aller à pied : l'enfant garde son bus, et le parent l'apprend. Le calcul
 * part de l'adresse du jour, pas du domicile : chez la nounou, l'école n'est pas à la
 * même distance.
 */
function ecoleTropLoin(coord: Coord, utilise: Arret, enfant: Enfant, date: string): number | null {
  const arretEcole = arretEcoleDuCycle(enfant.cycle, date)
  if (ecoleAPiedMaxMinutes(date) === undefined) return null
  if (utilise.id === arretEcole.id || cycleSansBus(enfant.cycle)) return null
  const proches = arretsProches(coord)
  const rangEcole = proches.findIndex((p) => p.arret.id === arretEcole.id)
  const rangUtilise = proches.findIndex((p) => p.arret.id === utilise.id)
  return rangEcole !== -1 && rangEcole < rangUtilise ? proches[rangEcole].temps : null
}

/**
 * Tout ce qu'il faut savoir pour calculer la semaine d'un enfant.
 *
 * `arretDomicile`, `distance` et `temps` décrivent le cas courant — le domicile du
 * foyer — et restent la valeur affichée en tête de fiche. `arretsParJour` porte le
 * détail, jour par jour et sens par sens.
 */
export function contexteEnfant(
  enfant: Enfant,
  adresse: Adresse,
  date: string,
): ContexteEnfant | null {
  const arretEcole = arretEcoleDuCycle(enfant.cycle, date)
  const proches = arretsProches(adresse.coord)
  if (!proches.length) return null

  const domicileMatin = arretUtile(adresse.coord, enfant, 'depart', date)
  if (!domicileMatin) return null
  const marcheDirecte = domicileMatin.arret.id === arretEcole.id
  const ecoleTropLoinAPied = ecoleTropLoin(adresse.coord, domicileMatin.arret, enfant, date)
  // Faute d'arrêt de dépose identifié, on s'en tient à celui du matin plutôt que de
  // priver l'enfant de tout retour : c'est le comportement d'avant les adresses par
  // jour, et le cas ne se présente sur aucun village de la commune.
  const domicileSoir = arretUtile(adresse.coord, enfant, 'arrivee', date) ?? domicileMatin

  const arretDuSens = (a: Adresse | null | undefined, sens: SensArret, defaut: ArretProche) =>
    a ? arretUtile(a.coord, enfant, sens, date) : defaut

  const arretsParJour = Object.fromEntries(
    JOURS.map((jour) => [
      jour,
      {
        matin: arretDuSens(enfant.adresses?.[jour]?.matin, 'depart', domicileMatin),
        // Le midi retombe sur le DOMICILE, pas sur l'adresse du soir : « revient le
        // soir chez la nounou » ne dit rien de l'endroit où l'enfant déjeune.
        midi: arretDuSens(enfant.adresses?.[jour]?.midi, 'arrivee', domicileSoir),
        soir: arretDuSens(enfant.adresses?.[jour]?.soir, 'arrivee', domicileSoir),
      },
    ]),
  ) as Record<Jour, ArretsDuJour>

  return {
    enfant,
    date,
    consultation: date,
    adresse,
    arretDomicile: domicileMatin.arret,
    arretEcole,
    distance: domicileMatin.distance,
    temps: domicileMatin.temps,
    marcheDirecte,
    ecoleTropLoinAPied,
    sansTransport: cycleSansBus(enfant.cycle),
    arretsParJour,
  }
}

/**
 * Le même contexte, calculé pour un autre jour. L'écran « Aujourd'hui » suit une date
 * simulée sans que le foyer ait été recalculé : sans cela, la simulation du 2027-01-04
 * afficherait les trajets d'avant le campus.
 */
export function contexteAu(ctx: ContexteEnfant, adresse: Adresse, date: string): ContexteEnfant {
  if (ctx.date === date) return ctx
  const autre = contexteEnfant(ctx.enfant, adresse, date)
  return autre ? { ...autre, consultation: ctx.consultation } : ctx
}

type ContextesMemorises = Map<string, { plan: ReturnType<typeof planAu>; ctx: ContexteEnfant | null; corrections: number }>
const memoContextes = new WeakMap<Enfant, WeakMap<Adresse, ContextesMemorises>>()

/**
 * `contexteEnfant` mémorisé par enfant, adresse et date, pour la comparaison d'avant et
 * d'après la bascule : elle recalcule les mêmes deux contextes pour chaque jour de chaque
 * semaine, et c'est ce qui rendait le balayage de toutes les adresses plus lent que le
 * reste du moteur. L'entrée porte son plan et la version des corrections d'arrêts : un plan
 * remplacé ou un arrêt déplacé en place invalide le contexte.
 */
function contexteMemorise(enfant: Enfant, adresse: Adresse, date: string): ContexteEnfant | null {
  let parAdresse = memoContextes.get(enfant)
  if (!parAdresse) memoContextes.set(enfant, (parAdresse = new WeakMap()))
  let parDate = parAdresse.get(adresse)
  if (!parDate) parAdresse.set(adresse, (parDate = new Map()))
  const plan = planAu(date)
  const connu = parDate.get(date)
  const corrections = versionCorrectionsArrets()
  if (connu && connu.plan === plan && connu.corrections === corrections) return connu.ctx
  const ctx = contexteEnfant(enfant, adresse, date)
  parDate.set(date, { plan, ctx, corrections })
  return ctx
}

/**
 * Cet enfant n'a aucun bus, quelle qu'en soit la raison.
 *
 * Deux causes, deux messages différents à l'écran — l'école au coin de la rue, ou un
 * cycle que le transport scolaire ne dessert pas — mais la même conséquence partout
 * ailleurs : pas d'horaire, pas d'export agenda, rien à régler.
 */
export function aucunBus(ctx: ContexteEnfant): boolean {
  return ctx.marcheDirecte || ctx.sansTransport
}

/**
 * L'incertitude `id` pèse-t-elle sur ce jour ?
 *
 * Une course circule lundi, mercredi et vendredi, mais l'ambiguïté du hall sportif ne
 * concerne que le vendredi : sans ce filtre, deux parents sur trois recevraient un
 * avertissement pour un jour qui n'est pas le leur. Sans `jours` déclarés, l'incertitude
 * vaut pour tous les jours de la course — c'est le cas le plus sûr.
 */
function incertitudePorteSur(id: string, jour: Jour, date: string): boolean {
  const jours = incertitude(id, date)?.jours
  return !jours || jours.includes(jour)
}

/** Y a-t-il cours ce jour-là, matin ou après-midi ? Indépendant du bus que prend l'enfant :
 *  un jour sans bus reste un jour d'école, et le dire autrement ferait lire « Départ »
 *  comme valable pour ce jour-là aussi. */
export function coursCeJour(jour: Jour, date: string): boolean {
  const { matin, apresMidi } = planAu(date).horairesEcole.jours
  return matin.includes(jour) || apresMidi.includes(jour)
}

/** Y a-t-il cours l'après-midi ce jour-là ? Les jours sont les mêmes pour tous les
 *  cycles, seules les heures diffèrent d'un site à l'autre. */
export function coursApresMidi(jour: Jour, date: string): boolean {
  return planAu(date).horairesEcole.jours.apresMidi.includes(jour)
}

/** Idem pour ce jour de la semaine AFFICHÉE à partir du jour consulté : le samedi
 *  2027-01-02, la semaine montrée est celle du campus, et son lundi n'a pas le plan de la veille. */
export function coursApresMidiAffiche(jour: Jour, consultation: string): boolean {
  return coursApresMidi(jour, isoDate(datesDeLaSemaine(depuisIso(consultation))[jour]))
}

/**
 * Les trajets d'un enfant pour un jour donné, dans l'ordre chronologique.
 *
 * Selon le jour et le repas de midi, il y en a de deux à quatre :
 *  — lundi/mercredi/vendredi + rentre manger : aller, retour midi, aller, retour soir
 *  — lundi/mercredi/vendredi + Dillendapp    : aller, navettes internes, retour soir
 *  — mardi/jeudi (pas de cours l'après-midi) : aller, retour midi
 */
function journeeBrute(ctx: ContexteEnfant, jour: Jour): JourneeEnfant {
  const { enfant, arretEcole, date } = ctx
  const apresMidi = coursApresMidi(jour, date)
  const maisonRelais = maisonRelaisAu(date)

  // Deux inscriptions distinctes : déjeuner au Dillendapp, et y être avant ou après la
  // classe. Sans elles, toute la mécanique disparaît — c'est le cas de la majorité des
  // familles. Elles sont absentes des configurations antérieures, d'où la déduction.
  const { midi: periscolaireMidi, horsMidi: periscolaireHorsMidi } = deduireInscriptions(enfant)
  const repas = periscolaireMidi ? enfant.repas[jour] : 'maison'

  // Une famille peut n'utiliser le bus qu'à moitié : déposer l'enfant en voiture le
  // matin et le laisser rentrer en bus, ou l'inverse. On ne propose alors que les
  // trajets réellement empruntés — et on ne signale surtout pas comme « non couvert »
  // un retour que le parent assure lui-même.
  const usage = enfant.bus?.[jour] ?? 'aller-retour'
  const prendAller = usage === 'aller-retour' || usage === 'aller'
  const prendRetour = usage === 'aller-retour' || usage === 'retour'

  // Présence à la maison relais AVANT la classe : c'est le parent qui dépose, donc
  // aucun bus depuis le domicile ce matin-là.
  const debutSaisi = periscolaireHorsMidi ? (enfant.dillendappDepuis?.[jour] ?? null) : null

  // Heure de fin de présence à la maison relais. Elle change la destination du soir :
  // l'enfant retourne bien en classe l'après-midi — l'école est obligatoire — mais le
  // bus du soir le dépose au Dillendapp au lieu de le ramener chez lui.
  //
  // Les jours SANS cours l'après-midi, y rester suppose d'y avoir déjeuné : la classe
  // s'arrête à 11:45 et il n'y a pas d'autre midi possible. Les autres jours, l'enfant
  // peut très bien déjeuner ailleurs puis rejoindre la maison relais après la classe.
  const finSaisie =
    periscolaireHorsMidi && (apresMidi || repas === 'dillendapp')
      ? (enfant.dillendappJusqua?.[jour] ?? null)
      : null

  // Les trois moments de la journée peuvent être des adresses différentes.
  const arretsJour = ctx.arretsParJour[jour]
  const departDuJour = arretsJour.matin ? [arretsJour.matin.arret.id] : []
  const midiDuJour = arretsJour.midi ? [arretsJour.midi.arret.id] : []
  const arriveeDuJour = arretsJour.soir ? [arretsJour.soir.arret.id] : []
  const derogationMatin = enfant.adresses?.[jour]?.matin ? ('matin' as const) : undefined
  const derogationMidi = enfant.adresses?.[jour]?.midi ? ('midi' as const) : undefined
  const derogationSoir = enfant.adresses?.[jour]?.soir ? ('soir' as const) : undefined

  const ecole = arretsEquivalents(arretEcole.id)
  const dillendapp = arretsEquivalents(maisonRelais.arret)
  // Pour les cycles scolarisés à Beckerich, la maison relais est à 90 m de l'école :
  // le même point d'embarquement. L'enfant y va à pied, il n'y a pas de navette.
  const dillendappAuPiedDeLEcole = dillendapp.includes(arretEcole.id)

  const trajets: Trajet[] = []
  const manquants: TypeTrajet[] = []
  const incertitudes: string[] = []

  if (ctx.sansTransport || ctx.marcheDirecte) {
    return { jour, trajets, manquants, incertitudes }
  }

  // Une heure saisie avant une bascule peut ne plus tenir après : le dernier bus du
  // matin a pu avancer, l'arrivée du soir reculer. Elle reste dans le stockage telle
  // que le parent l'a écrite ; on ne bâtit simplement aucun trajet dessus, et on le dit.
  const bornes = debutSaisi || finSaisie ? bornesDillendapp(ctx, jour) : null
  const horsLimites: PresenceHorsLimites[] = []
  const debutDillendapp =
    debutSaisi && bornes && !dansLaBorne(debutSaisi, bornes.depuis)
      ? null
      : debutSaisi
  const finDillendapp =
    finSaisie && bornes && !dansLaBorne(finSaisie, bornes.jusqua) ? null : finSaisie
  const matinInvalide = debutSaisi !== null && debutDillendapp === null
  const soirInvalide = finSaisie !== null && finDillendapp === null
  if (matinInvalide) {
    horsLimites.push({ moment: 'matin', heure: debutSaisi!, limite: bornes!.depuis?.max ?? null })
  }
  if (soirInvalide) {
    const borne = bornes!.jusqua
    const avant = borne && (enMinutes(finSaisie!) ?? 0) < (enMinutes(borne.min) ?? 0)
    horsLimites.push({
      moment: 'soir',
      heure: finSaisie!,
      limite: borne ? (avant ? borne.min : borne.max) : null,
    })
  }

  const base = {
    jour,
    enfant,
    date,
    villageDomicile: arretsJour.matin?.arret.village ?? ctx.arretDomicile.village,
    // Une desserte réservée aux inscrits reste ouverte à l'enfant qui n'est au
    // Dillendapp qu'en dehors du midi : c'est la même inscription.
    inscritDillendapp:
      repas === 'dillendapp' || debutDillendapp !== null || finDillendapp !== null,
  }

  const ajouter = (
    type: TypeTrajet,
    o: Omit<
      RechercheOptions,
      'jour' | 'enfant' | 'villageDomicile' | 'inscritDillendapp' | 'date'
    > & {
      /** Force la visibilité côté parent quand le trajet ne touche pas son arrêt. */
      concerneParent?: boolean
      derogation?: SensAdresse
    },
  ) => {
    const trouvees = liaisons({ ...base, ...o })
    if (!trouvees.length) {
      manquants.push(type)
      return
    }
    const [principal, ...reste] = trouvees
    // L'incertitude de la course retenue remonte au jour, et pas seulement au trajet :
    // c'est le seul canal PAR JOUR dont dispose l'application pour dire ce qu'elle ne
    // sait pas. Il était déclaré, rendu par `Trajets.tsx`, et jamais alimenté. R66.
    const doute = principal.service.incertitude
    if (doute && !incertitudes.includes(doute) && incertitudePorteSur(doute, jour, base.date)) {
      incertitudes.push(doute)
    }
    trajets.push({
      type,
      ligne: principal.ligne,
      serviceId: principal.service.id,
      depart: principal.depart,
      arrivee: principal.arrivee,
      notes: principal.notes,
      incertitude: principal.service.incertitude,
      concerneParent:
        o.concerneParent ??
        (departDuJour.includes(principal.depart.arret.id) ||
          arriveeDuJour.includes(principal.arrivee.arret.id)),
      ...(o.derogation ? { adresseDerogatoire: o.derogation } : {}),
      alternatives: reste.map((l) => ({ ligne: l.ligne, heureDepart: l.depart.heure })),
    })
  }

  // 1. Le matin, tout le monde va à l'école — mais pas forcément depuis chez lui.
  if (matinInvalide) {
    // Ni bus depuis le domicile, ni navette : aucune des deux ne correspond à ce que
    // le parent a saisi, et en choisir une reviendrait à deviner.
  } else if (debutDillendapp) {
    // Le parent dépose l'enfant à la maison relais avant la classe. Il n'y a donc pas
    // de bus depuis le domicile, et ce n'est pas un manque : c'est un choix.
    // Reste à le conduire de la maison relais à sa classe, ce que le plan couvre bien
    // — l'Aller 3 passe au Dillendapp à 07:38 puis à 07:52. Cette desserte-là, on ne
    // l'invente pas : on la cherche, et si elle n'existe pas pour ce cycle, on le dit.
    if (!dillendappAuPiedDeLEcole) {
      ajouter('navette-dillendapp-matin', {
        depuis: dillendapp,
        vers: ecole,
        periodes: ['matin'],
        directions: ['vers-ecole'],
        concerneParent: false,
        // Une course partie avant l'arrivée de l'enfant ne le conduit nulle part, et la
        // marge de sécurité vaut ici comme dans les bornes saisissables : déposé à
        // 07:45, il prend le passage de 07:52, pas celui de 07:38, ni de 07:46.
        apres: enHeure((enMinutes(debutDillendapp) ?? 0) + maisonRelais.horaires.margeAvantBusMinutes),
      })
    }
  } else if (prendAller) {
    ajouter('aller-matin', {
      depuis: departDuJour,
      vers: ecole,
      periodes: ['matin'],
      directions: ['vers-ecole'],
      derogation: derogationMatin,
    })
  }

  if (repas === 'maison') {
    // 2. Retour pour déjeuner — chez soi, ou chez qui héberge le repas ce jour-là.
    //    Les jours sans cours l'après-midi, ce retour est celui de la journée : c'est
    //    alors l'adresse du soir qui vaut, et l'adresse de midi n'est pas proposée.
    const versLeRepas = apresMidi ? midiDuJour : arriveeDuJour
    const derogationRepas = apresMidi ? derogationMidi : derogationSoir
    if (prendRetour) {
      ajouter('retour-midi', {
        depuis: ecole,
        vers: versLeRepas,
        periodes: ['midi'],
        directions: ['vers-domicile'],
        derogation: derogationRepas,
      })
    }
    // 3. Retour en classe, uniquement les jours où il y a cours l'après-midi. On
    //    repart d'où l'enfant a déjeuné.
    if (apresMidi && prendAller) {
      ajouter('aller-apres-midi', {
        depuis: versLeRepas,
        vers: ecole,
        periodes: ['apres-midi'],
        directions: ['vers-ecole'],
        derogation: derogationRepas,
      })
    }
  } else if (!dillendappAuPiedDeLEcole) {
    // 2 bis. L'enfant rejoint la maison relais. Selon son cycle, c'est le bus
    // Dillendapp dédié (C2) ou le Retour 2 (C3 et autres), comme le précise le plan.
    // Les cycles dont l'école est au pied de la maison relais n'ont ici rien à prendre :
    // proposer un bus reviendrait à faire 86 m en 31 minutes, et l'annoncer manquant
    // reviendrait à inquiéter pour une navette qui n'a pas lieu d'être. R64.
    ajouter('navette-dillendapp-midi', {
      depuis: ecole,
      vers: dillendapp,
      periodes: ['midi'],
      directions: ['vers-domicile', 'vers-dillendapp'],
    })
    if (apresMidi) {
      ajouter('navette-dillendapp-retour', {
        depuis: dillendapp,
        vers: ecole,
        periodes: ['apres-midi'],
        directions: ['vers-ecole'],
      })
    }
  }

  // 4. Le soir. Trois cas, selon que l'enfant rentre, reste à la maison relais, ou
  //    n'a tout simplement pas de bus ce jour-là.
  if (apresMidi) {
    if (prendRetour && !soirInvalide) {
      if (finDillendapp) {
        // L'enfant reste au Dillendapp après la classe : le bus du soir l'y dépose.
        // Le parent ne l'attend donc pas à son arrêt, il vient le chercher sur place.
        // Sauf si la maison relais est au pied de l'école : il s'y rend à pied, et
        // `recuperation` dit déjà au parent où le prendre. R64.
        if (!dillendappAuPiedDeLEcole) {
          ajouter('retour-soir-dillendapp', {
            depuis: ecole,
            vers: dillendapp,
            periodes: ['soir'],
            directions: ['vers-domicile'],
            concerneParent: true,
          })
        }
      } else {
        ajouter('retour-soir', {
          depuis: ecole,
          vers: arriveeDuJour,
          periodes: ['soir'],
          directions: ['vers-domicile'],
          derogation: derogationSoir,
        })
      }
    }
  } else if (repas === 'dillendapp' && prendRetour && !finDillendapp && !soirInvalide) {
    // Pas de cours l'après-midi, et les retours de fin de journée ne circulent pas ces
    // jours-là — confirmé auprès de la commune. Un enfant resté à la maison relais
    // doit donc être récupéré sur place : ce n'est pas une incertitude du plan, c'est
    // une absence de desserte, et le parent doit le savoir clairement.
    manquants.push('retour-soir')
  }

  // Le silence sur la marge entre l'arrivée du bus et la sonnerie est délibéré. Il
  // reposait sur une sonnerie unique à 07:55 : les horaires de cours passant par cycle
  // (rentrée 2026/2027), c1 et c2 commencent à 08:00, et les mêmes bus arrivent
  // désormais 07:58 et 08:00 — juste à l'heure plutôt qu'en retard. La conclusion ne
  // change pas, sa raison si : le signaler chaque jour à presque toutes les familles
  // de ces deux cycles ferait du bruit, pas de l'information. R70.

  trajets.sort((a, b) => {
    const ha = enMinutes(a.depart.heure)
    const hb = enMinutes(b.depart.heure)
    if (ha === null) return 1
    if (hb === null) return -1
    return ha - hb
  })

  return {
    jour,
    trajets,
    manquants,
    incertitudes,
    // Symétrique de `recuperation` : le parent dépose l'enfant, l'application le
    // rappelle plutôt que de signaler un aller manquant.
    ...(horsLimites.length ? { horsLimites } : {}),
    ...(debutDillendapp ? { depose: { lieu: 'dillendapp' as const, heure: debutDillendapp } } : {}),
    // Dès que le parent a indiqué une heure de fin de présence, l'absence de bus
    // n'est plus un manque : c'est lui qui vient chercher l'enfant, et l'application
    // le rappelle au lieu de l'alerter.
    ...(finDillendapp ? { recuperation: { lieu: 'dillendapp' as const, heure: finDillendapp } } : {}),
  }
}

function dansLaBorne(heure: string, borne: BorneHeure | null): boolean {
  if (!borne) return false
  const h = enMinutes(heure)
  const min = enMinutes(borne.min)
  const max = enMinutes(borne.max)
  if (h === null || min === null || max === null) return true
  return h >= min && h <= max
}

const veille = (iso: string): string => {
  const d = depuisIso(iso)
  d.setDate(d.getDate() - 1)
  return isoDate(d)
}

const modeDeDeplacement = (ctx: ContexteEnfant): ModeDeplacement =>
  ctx.marcheDirecte ? 'pied' : ctx.sansTransport ? 'sans' : 'bus'

const enMinutesOuNull = (h: string | null) => (h === null ? null : enMinutes(h))

const RETOURS: ReadonlySet<TypeTrajet> = new Set([
  'retour-midi',
  'retour-soir',
  'retour-soir-dillendapp',
  'navette-dillendapp-retour',
])

/** Le point où le parent accompagne ou attend l'enfant : le départ le matin, l'arrivée au
 *  retour. C'est le seul que la famille lit, donc le seul que l'avis compare. */
const coteDeLaFamille = (t: Trajet): 'depart' | 'arrivee' => (RETOURS.has(t.type) ? 'arrivee' : 'depart')

const coteFamille = (t: Trajet): CoteFamille => {
  const etape = t[coteDeLaFamille(t)]
  return { arret: etape.arret, heure: etape.heure }
}

/**
 * Ce que la bascule change à ce jour de la semaine : la même journée calculée la veille
 * du premier jour du nouveau plan et le jour même, comparées. Le résultat ne dépend pas
 * de la date regardée, pour qu'un parent qui consulte la semaine d'avant lise déjà ce
 * qui l'attend.
 *
 * Seul le côté famille d'un trajet compte : un trajet change quand le parent monte ou
 * attend à un autre arrêt, quand il apparaît ou disparaît, ou quand l'heure à cet arrêt
 * bouge d'au moins la marge de sécurité que le moteur laisse déjà avant un bus — en deçà,
 * la différence ne change rien à ce que le parent doit faire. Une navette interne entre
 * l'école et la maison relais ne le concerne pas.
 */
function changementDuJour(
  ctx: ContexteEnfant,
  jour: Jour,
  bascule: { du: string; jusquau: string },
): { changement?: ChangementBascule; jourDEcole: boolean } {
  const jourDEcole = coursCeJour(jour, bascule.du)
  const veilleDuChangement = veille(bascule.du)
  const ctxAvant = contexteMemorise(ctx.enfant, ctx.adresse, veilleDuChangement)
  const ctxApres = contexteMemorise(ctx.enfant, ctx.adresse, bascule.du)
  if (!ctxAvant || !ctxApres) return { jourDEcole }
  const avant = journeeBrute(ctxAvant, jour)
  const apres = journeeBrute(ctxApres, jour)
  const marge = maisonRelaisAu(bascule.du).horaires.margeAvantBusMinutes

  const indexer = (j: JourneeEnfant) => {
    const vus = new Map<TypeTrajet, number>()
    return new Map(
      j.trajets
        .filter((t) => t.concerneParent)
        .map((t) => {
          const n = vus.get(t.type) ?? 0
          vus.set(t.type, n + 1)
          return [`${t.type}#${n}`, t] as const
        }),
    )
  }
  const avantParCle = indexer(avant)
  const apresParCle = indexer(apres)

  const trajets: TrajetAvantApres[] = []
  for (const cle of new Set([...avantParCle.keys(), ...apresParCle.keys()])) {
    const a = avantParCle.get(cle)
    const b = apresParCle.get(cle)
    const ca = a ? coteFamille(a) : null
    const cb = b ? coteFamille(b) : null
    const minA = ca ? enMinutesOuNull(ca.heure) : null
    const minB = cb ? enMinutesOuNull(cb.heure) : null
    const bouge =
      !ca ||
      !cb ||
      ca.arret.id !== cb.arret.id ||
      (minA !== null && minB !== null && Math.abs(minA - minB) >= marge)
    if (bouge) trajets.push({ type: (a ?? b)!.type, cote: coteDeLaFamille((a ?? b)!), avant: ca, apres: cb })
  }

  const modes = { avant: modeDeDeplacement(ctxAvant), apres: modeDeDeplacement(ctxApres) }
  const mode = modes.avant !== modes.apres ? modes : null
  const ecole =
    ctxAvant.arretEcole.id !== ctxApres.arretEcole.id
      ? { avant: ctxAvant.arretEcole, apres: ctxApres.arretEcole }
      : null
  const manquantsDesormais = apres.manquants.filter((m) => !avant.manquants.includes(m))

  if (!mode && !ecole && !trajets.length && !manquantsDesormais.length) return { jourDEcole }
  return {
    jourDEcole,
    changement: {
      du: bascule.du,
      jusquau: bascule.jusquau,
      avantJusquau: planAu(veilleDuChangement).valideAu,
      modes,
      mode,
      ecole,
      trajets,
      manquants: manquantsDesormais.map((type) => ({ type })),
    },
  }
}

/** Les trajets d'un enfant pour un jour donné, avec ce que le parent doit encore savoir
 *  de la date : la bascule qui le concerne, un plan qui ne couvre plus ce jour. */
export function trajetsDuJour(ctx: ContexteEnfant, jour: Jour): JourneeEnfant {
  const journee = journeeBrute(ctx, jour)
  const bascule = basculeASignaler(ctx.consultation)
  const { changement, jourDEcole } = bascule ? changementDuJour(ctx, jour, bascule) : { changement: undefined, jourDEcole: false }
  if (bascule) journee.jourDEcoleDuCampus = jourDEcole
  if (bascule && changement) {
    journee.changement = changement
    if (!journee.incertitudes.includes(bascule.incertitude)) {
      journee.incertitudes.push(bascule.incertitude)
    }
  }
  const max = ecoleAPiedMaxMinutes(ctx.date)
  const matin = ctx.arretsParJour[jour].matin
  const adresseDuMatin = ctx.enfant.adresses?.[jour]?.matin ?? ctx.adresse
  const minutesAPied = matin ? ecoleTropLoin(adresseDuMatin.coord, matin.arret, ctx.enfant, ctx.date) : null
  if (minutesAPied !== null && max !== undefined) {
    journee.ecoleTropLoinAPied = { minutes: minutesAPied, max }
    journee.incertitudes.push('marche-a-pied-limite')
  }
  if (!planCouvre(ctx.date) && etatDuJour(depuisIso(ctx.date)).ecole) {
    journee.incertitudes.push('plan-hors-validite')
  }
  return journee
}

/** Les heures saisissables pour un moment de présence, et celle proposée par défaut. */
export interface BorneHeure {
  min: string
  max: string
  defaut: string
}

/** Ce qu'un parent peut déclarer comme présence au Dillendapp, un jour donné. */
export interface BornesDillendapp {
  /** Arrivée avant la classe. `null` si aucune présence n'est possible ce matin-là. */
  depuis: BorneHeure | null
  /** Départ après la classe. `null` si l'enfant ne peut pas y être ce jour-là. */
  jusqua: BorneHeure | null
}

/**
 * Les bornes d'une présence déclarée au Dillendapp, cycle par cycle et jour par jour.
 *
 * Une heure saisie hors de ces bornes décrit une présence qui n'existe pas : la maison
 * relais est fermée, ou le dernier bus qui conduit l'enfant en classe est déjà parti.
 * Le plafond du matin se lit donc dans le plan de bus du cycle, pas dans une constante :
 * un enfant de Noerdange et un enfant de Beckerich n'ont pas la même dernière minute
 * utile, et le changement de cycle doit tout recalculer.
 */
export function bornesDillendapp(ctx: ContexteEnfant, jour: Jour): BornesDillendapp {
  const maisonRelais = maisonRelaisAu(ctx.date)
  const { ouverture, fermeture, margeAvantBusMinutes } = maisonRelais.horaires
  const apresMidi = coursApresMidi(jour, ctx.date)

  const ecole = arretsEquivalents(ctx.arretEcole.id)
  const dillendapp = arretsEquivalents(maisonRelais.arret)
  // Maison relais au pied de l'école : aucune navette à attraper, c'est la sonnerie
  // qui fait la limite.
  const auPiedDeLEcole = dillendapp.includes(ctx.arretEcole.id)

  const base = {
    jour,
    enfant: ctx.enfant,
    date: ctx.date,
    villageDomicile: ctx.arretDomicile.village,
    inscritDillendapp: true,
  }

  // Matin : la dernière course qui part encore du Dillendapp vers l'école, moins la
  // marge de sécurité. Sans navette, le début des cours joue le même rôle.
  const matinales = auPiedDeLEcole
    ? []
    : liaisons({
        ...base,
        depuis: dillendapp,
        vers: ecole,
        periodes: ['matin'],
        directions: ['vers-ecole'],
      })
  const dernierDepart = matinales.reduce<number | null>((tard, l) => {
    const h = enMinutes(l.depart.heure)
    return h !== null && (tard === null || h > tard) ? h : tard
  }, null)

  const horaires = horairesDuCycle(ctx.enfant.cycle, ctx.date)
  const ouvre = enMinutes(ouverture) ?? 0
  const limiteMatin = (dernierDepart ?? enMinutes(horaires.matin.debut) ?? 0) -
    margeAvantBusMinutes
  // Une heure d'arrivée reste une heure d'arrivée : au-delà d'une heure après
  // l'ouverture, ce n'est plus un accueil du matin.
  const maxMatin = Math.min(limiteMatin, ouvre + 60)

  // Soir : l'enfant ne peut pas être récupéré avant d'être arrivé. C'est la course
  // qu'il prend réellement — la première du tri, comme dans `trajetsDuJour`.
  const versLaMaisonRelais = auPiedDeLEcole
    ? []
    : liaisons({
        ...base,
        depuis: ecole,
        vers: dillendapp,
        periodes: [apresMidi ? 'soir' : 'midi'],
        directions: ['vers-domicile', 'vers-dillendapp'],
      })
  const finDesCours = apresMidi ? horaires.apresMidi.fin : horaires.matin.fin
  const arriveeSurPlace =
    enMinutes(versLaMaisonRelais[0]?.arrivee.heure ?? null) ?? enMinutes(finDesCours) ?? 0
  const ferme = enMinutes(fermeture) ?? 24 * 60 - 1

  return {
    depuis:
      maxMatin > ouvre
        ? { min: ouverture, max: enHeure(maxMatin), defaut: ouverture }
        : null,
    jusqua:
      ferme > arriveeSurPlace
        ? {
            min: enHeure(arriveeSurPlace),
            max: fermeture,
            // Le parent qui vient chercher son enfant vient le plus souvent aussitôt
            // possible ; c'est aussi la seule heure dont on sait qu'elle est valable.
            defaut: enHeure(arriveeSurPlace),
          }
        : null,
  }
}

/**
 * Ramène les heures Dillendapp déjà saisies dans les bornes du cycle courant.
 *
 * Appelée au changement de cycle : un enfant qui passe de Noerdange à Beckerich n'a plus
 * la même dernière navette du matin, et une heure devenue impossible doit être corrigée
 * plutôt que laissée à décrire un dépôt que personne n'assurera.
 */
export function ajusterDillendapp(enfant: Enfant, adresse: Adresse, date: string): Enfant {
  const ctx = contexteEnfant(enfant, adresse, date)
  if (!ctx) return enfant

  let modifie = false
  const depuis = { ...enfant.dillendappDepuis } as Record<Jour, string | null>
  const jusqua = { ...enfant.dillendappJusqua } as Record<Jour, string | null>

  const ecreter = (heure: string | null | undefined, borne: BorneHeure | null): string | null => {
    if (!heure) return null
    if (!borne) return null
    const h = enMinutes(heure)
    const min = enMinutes(borne.min)
    const max = enMinutes(borne.max)
    if (h === null || min === null || max === null) return heure
    return enHeure(Math.min(Math.max(h, min), max))
  }

  for (const jour of JOURS) {
    const bornes = bornesDillendapp(contexteDesLimites(ctx, jour), jour)
    const d = ecreter(enfant.dillendappDepuis?.[jour], bornes.depuis)
    const j = ecreter(enfant.dillendappJusqua?.[jour], bornes.jusqua)
    if (d !== (enfant.dillendappDepuis?.[jour] ?? null)) modifie = true
    if (j !== (enfant.dillendappJusqua?.[jour] ?? null)) modifie = true
    depuis[jour] = d
    jusqua[jour] = j
  }

  return modifie ? { ...enfant, dillendappDepuis: depuis, dillendappJusqua: jusqua } : enfant
}

/** Une heure Dillendapp que `ajusterDillendapp` a changée, jours identiques regroupés. */
export interface AjustementDillendapp {
  sens: 'depuis' | 'jusqua'
  jours: Jour[]
  avant: string
  /** `null` : plus aucune heure n'est possible dans ce cycle, la valeur a été retirée. */
  apres: string | null
}

/**
 * Ce que l'ajustement a changé, pour le dire au parent plutôt que de le laisser
 * découvrir une autre heure dans le champ.
 *
 * Les jours qui passent de la même heure à la même heure sont regroupés : un enfant
 * dont les cinq jours disent 07:50 n'a pas besoin de cinq lignes.
 */
export function ajustementsDillendapp(avant: Enfant, apres: Enfant): AjustementDillendapp[] {
  const regroupes = new Map<string, AjustementDillendapp>()
  for (const sens of ['depuis', 'jusqua'] as const) {
    const cle = sens === 'depuis' ? 'dillendappDepuis' : 'dillendappJusqua'
    for (const jour of JOURS) {
      const ancienne = avant[cle]?.[jour] ?? null
      const nouvelle = apres[cle]?.[jour] ?? null
      if (!ancienne || ancienne === nouvelle) continue
      const regroupement = `${sens}|${ancienne}|${nouvelle}`
      const existant = regroupes.get(regroupement)
      if (existant) existant.jours.push(jour)
      else regroupes.set(regroupement, { sens, jours: [jour], avant: ancienne, apres: nouvelle })
    }
  }
  return [...regroupes.values()]
}

/**
 * La semaine complète d'un enfant, chaque jour calculé à SA date.
 *
 * Le contexte porte le jour où l'on consulte, pas ceux de la semaine affichée : le
 * samedi 2027-01-02, la fiche de la semaine du 4 est celle du campus, et la calculer
 * avec le plan de la veille enverrait un enfant de C1 à l'ancienne école. Le week-end,
 * la semaine est la suivante, comme partout ailleurs.
 */
export function semaineEnfant(ctx: ContexteEnfant): JourneeEnfant[] {
  return JOURS.map((jour) => trajetsDuJour(contexteDuJour(ctx, jour), jour))
}

/** Le contexte à la date réelle de ce jour de la semaine affichée : ses heures permises
 *  sont celles du plan et de la maison relais de CE jour, pas d'aujourd'hui. */
export function contexteDuJour(ctx: ContexteEnfant, jour: Jour): ContexteEnfant {
  const dates = datesDeLaSemaine(depuisIso(ctx.date))
  return contexteAu(ctx, ctx.adresse, isoDate(dates[jour]))
}

/**
 * Le contexte dont on tire les heures permises à un jour : celui de la semaine affichée,
 * ou de la prochaine semaine d'école quand celle-ci est entièrement en vacances. Le
 * 2026-12-22, un parent règle le premier jour de la reprise : les limites d'une semaine
 * sans classe n'existent pas, celles d'une semaine d'avant le campus seraient fausses.
 */
export function contexteDesLimites(ctx: ContexteEnfant, jour: Jour): ContexteEnfant {
  const reference = depuisIso(ctx.date)
  for (let semaines = 0; semaines < SEMAINES_MAX_SANS_ECOLE; semaines++) {
    const debut = new Date(reference)
    debut.setDate(debut.getDate() + 7 * semaines)
    const dates = datesDeLaSemaine(debut)
    if (JOURS.some((j) => etatDuJour(dates[j]).ecole)) return contexteAu(ctx, ctx.adresse, isoDate(dates[jour]))
  }
  return contexteDuJour(ctx, jour)
}

const SEMAINES_MAX_SANS_ECOLE = 10

/**
 * Le contexte du premier jour d'école de la semaine affichée, ou de son lundi quand
 * aucun jour ne l'est. L'en-tête d'une fiche (à pied ou en bus, arrêt, école) est un
 * propos sur la semaine : le calculer à la date d'aujourd'hui, c'est dire le samedi
 * 2027-01-02 « à pied, sans horaire » d'un enfant qui prendra le bus le lundi.
 */
export function contexteDeLaSemaine(ctx: ContexteEnfant): ContexteEnfant {
  const dates = datesDeLaSemaine(depuisIso(ctx.date))
  const jour = JOURS.find((j) => etatDuJour(dates[j]).ecole) ?? JOURS[0]
  return contexteAu(ctx, ctx.adresse, isoDate(dates[jour]))
}
