/**
 * Représentation intermédiaire des rendez-vous d'un enfant.
 *
 * Séparée du format de sortie. `calendrier.ts` mélangeait le calendrier scolaire et la
 * fabrication du texte iCalendar : ajouter un second format — Google Agenda, au lot 13 —
 * aurait voulu dire réécrire le calcul, avec la certitude que les deux versions
 * divergeraient au premier changement de règle.
 *
 * Ici, on calcule une fois ce qui doit figurer dans un agenda, et chaque producteur
 * (`versIcs`, plus tard l'API Google) se contente de le mettre en forme.
 */
import { anneeAExporter, depuisIso, jourDeSemaine, datesSansEcole, isoDate } from '../calendrier'
import { maisonRelaisAu, planAu, plansConnus } from '../donnees'
import { aucunBus, contexteAu, trajetsDuJour, type ContexteEnfant } from '../plan'
import { JOURS, type Jour, type Trajet } from '../types'

/**
 * Un rendez-vous qui revient chaque semaine, jusqu'à la fin de sa période de plan.
 *
 * Volontairement sans notion de fuseau ni de format : une heure « 07:25 » et des jours
 * de semaine. C'est au producteur de savoir ce qu'il en fait.
 */
export interface EvenementRecurrent {
  /**
   * Identifiant stable, dérivé de ce que le rendez-vous EST (enfant, plan, type de trajet,
   * ligne, heure, arrêts, jours) et jamais d'un rang : un rang change dès qu'un autre
   * trajet apparaît ou disparaît, et l'identifiant se retrouvait alors sur un autre trajet.
   */
  id: string
  titre: string
  /** Nom de l'arrêt ou de la maison relais, tel qu'il s'affiche. */
  lieu: string
  /** « HH:MM », heure locale. */
  heure: string
  /** Durée en minutes. */
  duree: number
  jours: Jour[]
  /** Dates sans école à exclure de la série, au format AAAA-MM-JJ. */
  exclusions: string[]
  /** Minutes avant l'événement pour le rappel. `null` = pas de rappel. */
  rappel: number | null
  description: string
  /** Première date de la série, au format AAAA-MM-JJ. */
  debut: string
  /** Dernière date couverte, au format AAAA-MM-JJ. */
  fin: string
}

export interface OptionsAgenda {
  /** Libellé de chaque type de trajet, fourni par la couche i18n. */
  libelleTrajet: (t: Trajet) => string
  /** Nom d'un arrêt, fourni par la couche i18n. */
  nomArret: (idArret: string) => string
  libelleRecuperation: string
  libelleDepose: string
}

/** Première date à partir de `depuis` tombant l'un des jours demandés. */
function premiereOccurrence(depuis: string, jours: Jour[]): string {
  const d = depuisIso(depuis)
  for (let i = 0; i < 14; i++) {
    const jour = jourDeSemaine(d)
    if (jour && jours.includes(jour)) return isoDate(d)
    d.setDate(d.getDate() + 1)
  }
  return isoDate(d)
}

function veille(iso: string): string {
  const d = depuisIso(iso)
  d.setDate(d.getDate() - 1)
  return isoDate(d)
}

/** Une période de l'année exportée pendant laquelle un seul plan s'applique. */
export interface PeriodeDePlan {
  valideDu: string
  debut: string
  fin: string
}

/**
 * Découpe l'année exportée selon les débuts de validité des plans connus.
 *
 * Chaque période s'arrête la veille du début du plan suivant : c'est ce qui borne la série
 * de l'ancien plan (`UNTIL`) au lieu de la laisser courir avec d'anciens horaires. Un plan
 * dont la période ne rencontre pas l'année n'en produit aucune.
 */
export function periodesDePlan(debut: string, fin: string, valideDus: string[]): PeriodeDePlan[] {
  const tries = [...valideDus].sort()
  const periodes: PeriodeDePlan[] = []
  tries.forEach((valideDu, i) => {
    const suivant = tries[i + 1]
    const debutBorne = valideDu > debut ? valideDu : debut
    const finPlan = suivant ? veille(suivant) : fin
    const finBornee = finPlan < fin ? finPlan : fin
    if (debutBorne <= finBornee) periodes.push({ valideDu, debut: debutBorne, fin: finBornee })
  })
  return periodes
}

const abregerJours = (jours: Jour[]) => jours.map((j) => j.slice(0, 3)).join('')

/**
 * Tous les rendez-vous d'un enfant pour l'année scolaire à exporter.
 *
 * L'année est découpée à chaque changement de plan (`periodesDePlan`) et la semaine est
 * recalculée pour chaque période avec les horaires de SON plan : un parent qui exporte en
 * décembre reçoit donc, dans le même fichier, la série qui s'arrête la veille de la
 * rentrée du campus et celle qui la prend.
 *
 * Les trajets varient d'un jour à l'autre : on n'émet donc pas un événement
 * hebdomadaire unique mais un événement par trajet distinct, limité aux jours
 * concernés. Deux trajets ne sont regroupés que s'ils partagent ligne, heure et arrêts
 * — l'arrêt compte, car une adresse dérogatoire change le lieu du rendez-vous ce
 * jour-là, et un agenda qui annoncerait le mauvais arrêt serait pire qu'aucun agenda.
 */
export function evenementsEnfant(
  ctx: ContexteEnfant,
  o: OptionsAgenda,
): EvenementRecurrent[] {
  const annee = anneeAExporter()
  if (!annee) return []

  const sansEcole = datesSansEcole(annee).map(isoDate)
  const periodes = periodesDePlan(
    annee.debut,
    annee.fin,
    plansConnus().map((p) => p.valideDu),
  )

  return periodes.flatMap((periode) => evenementsDeLaPeriode(ctx, o, periode, sansEcole))
}

function evenementsDeLaPeriode(
  ctx: ContexteEnfant,
  o: OptionsAgenda,
  periode: PeriodeDePlan,
  sansEcole: string[],
): EvenementRecurrent[] {
  const ctxPeriode = contexteAu(ctx, ctx.adresse, periode.debut)
  // Un enfant qui n'a plus de bus sous ce plan n'a plus de série : l'ancienne, bornée par
  // sa propre période, s'arrête d'elle-même la veille.
  if (aucunBus(ctxPeriode)) return []

  const marche = Math.max(5, ctxPeriode.temps)
  const plan = planAu(periode.debut)
  const idPlan = periode.valideDu.replace(/-/g, '')
  const exclusionsPour = (jours: Jour[]) =>
    sansEcole.filter((iso) => {
      if (iso < periode.debut || iso > periode.fin) return false
      const jour = jourDeSemaine(depuisIso(iso))
      return jour !== null && jours.includes(jour)
    })

  const groupes = new Map<string, { trajet: Trajet; jours: Jour[] }>()
  const deposes = new Map<string, Jour[]>()
  const recuperations = new Map<string, Jour[]>()

  for (const jour of JOURS) {
    // La date de ce jour DANS la période, et non celle de la semaine en cours : c'est elle
    // qui choisit le plan et la répartition des écoles.
    const date = premiereOccurrence(periode.debut, [jour])
    if (date > periode.fin) continue
    const journee = trajetsDuJour(contexteAu(ctx, ctx.adresse, date), jour)

    if (journee.depose) {
      const h = journee.depose.heure
      deposes.set(h, [...(deposes.get(h) ?? []), jour])
    }
    if (journee.recuperation) {
      const h = journee.recuperation.heure
      recuperations.set(h, [...(recuperations.get(h) ?? []), jour])
    }

    for (const t of journee.trajets) {
      if (!t.concerneParent || !t.depart.heure) continue
      // Le bus qui dépose l'enfant au Dillendapp ne demande rien au parent à un
      // arrêt : ce qui l'engage, c'est l'heure de récupération, ajoutée séparément.
      if (t.type === 'retour-soir-dillendapp') continue
      const cle = [t.type, t.ligne.id, t.depart.heure, t.depart.arret.id, t.arrivee.arret.id].join('|')
      const g = groupes.get(cle)
      if (g) g.jours.push(jour)
      else groupes.set(cle, { trajet: t, jours: [jour] })
    }
  }

  const evenements: EvenementRecurrent[] = []

  for (const { trajet, jours } of groupes.values()) {
    const heure = trajet.depart.heure!
    const lieu = o.nomArret(trajet.depart.arret.id)
    evenements.push({
      id: [
        ctx.enfant.id,
        idPlan,
        trajet.type,
        trajet.ligne.id,
        heure.replace(':', ''),
        trajet.depart.arret.id,
        trajet.arrivee.arret.id,
        abregerJours(jours),
      ].join('-'),
      titre: `${ctx.enfant.prenom} — ${o.libelleTrajet(trajet)}`,
      lieu,
      heure,
      duree: marche,
      jours,
      exclusions: exclusionsPour(jours),
      rappel: marche + 5,
      description:
        `${trajet.ligne.nom}\n${lieu} ${heure} → ` +
        `${o.nomArret(trajet.arrivee.arret.id)} ${trajet.arrivee.heure ?? ''}\n` +
        `Environ ${ctxPeriode.temps} min de marche jusqu'à l'arrêt (estimation).\n` +
        `Horaires non officiels — source : ${plan.source.url}`,
      debut: premiereOccurrence(periode.debut, jours),
      fin: periode.fin,
    })
  }

  // Les passages du parent à la maison relais : son engagement le plus concret, et le
  // seul que rien d'autre ne lui rappellera.
  const passage = (genre: 'depose' | 'recuperation', libelle: string) =>
    (heure: string, jours: Jour[]) => {
      evenements.push({
        id: [ctx.enfant.id, idPlan, genre, heure.replace(':', ''), abregerJours(jours)].join('-'),
        titre: `${ctx.enfant.prenom} — ${libelle}`,
        lieu: o.nomArret(maisonRelaisAu(periode.debut).arret),
        heure,
        duree: 15,
        jours,
        exclusions: exclusionsPour(jours),
        rappel: 20,
        description: libelle,
        debut: premiereOccurrence(periode.debut, jours),
        fin: periode.fin,
      })
    }

  for (const [heure, jours] of deposes) passage('depose', o.libelleDepose)(heure, jours)
  for (const [heure, jours] of recuperations) {
    passage('recuperation', o.libelleRecuperation)(heure, jours)
  }

  // Une série dont la première occurrence tombe après sa propre fin n'existe pas : la
  // période est trop courte pour ces jours-là.
  return evenements.filter((e) => e.debut <= e.fin)
}
