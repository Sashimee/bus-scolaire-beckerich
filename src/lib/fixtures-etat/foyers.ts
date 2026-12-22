/**
 * Les formes successives de `bus-beckerich.foyer`, telles que chaque version de
 * l'application les a ÉCRITES — pas telles que le type actuel les décrit.
 *
 * Une famille qui n'a pas rouvert l'application depuis août garde sur son téléphone la
 * forme de l'époque, et la version suivante doit la relire sans rien perdre. Chaque
 * fixture cite le commit dont le code a produit cette forme ; les prénoms sont
 * fictifs, les adresses tirées du jeu embarqué (voir `adresses.ts`).
 *
 * Les identifiants imitent celui que l'application forge depuis 8ce25ff :
 * `Date.now().toString(36)` suivi du rang de l'enfant.
 */
import type { Jour } from '../types'
import { JOURS } from '../types'
import {
  AM_KIEM,
  ARELERSTROOSS,
  ARRET_OP_DER_HALTE_COMME_ADRESSE,
  DIKRECHERSTROOSS,
  HAAPTSTROOSS,
  KIERCHEWEE,
  SELLERSTROOSS,
} from './adresses'

/** Une grille de cinq jours, complète comme l'application l'a toujours écrite. */
export const semaine = <T>(valeur: T, exceptions: Partial<Record<Jour, T>> = {}) =>
  Object.fromEntries(JOURS.map((j) => [j, exceptions[j] ?? valeur])) as Record<Jour, T>

export interface EtatFoyerHistorique {
  /** Commit dont le code a écrit cette forme. */
  commit: string
  forme: string
  /** La valeur rangée sous `bus-beckerich.foyer`, avant `JSON.stringify`. */
  stocke: { adresse: unknown; enfants: Record<string, unknown>[] }
  /**
   * Les inscriptions que la version actuelle doit en déduire, enfant par enfant. Elles
   * n'existaient pas toutes : c'est là que la relecture risque de « désinscrire » un
   * enfant qui allait au Dillendapp.
   */
  inscriptions: { midi: boolean; horsMidi: boolean }[]
}

export const ETATS_FOYER: readonly EtatFoyerHistorique[] = [
  {
    commit: '8ce25ff',
    forme: 'premier lancement : le foyer vide est écrit dès le montage',
    stocke: { adresse: null, enfants: [] },
    inscriptions: [],
  },
  {
    commit: '8ce25ff',
    forme: 'enfant = id, prénom, cycle, repas (types de e34695b) ; le précoce se choisissait',
    stocke: {
      adresse: AM_KIEM,
      enfants: [
        {
          id: 'mdzq3k1a-0',
          prenom: 'Mila',
          cycle: 'c2',
          repas: semaine('maison', { lundi: 'dillendapp', jeudi: 'dillendapp' }),
        },
        { id: 'mdzq4b7c-1', prenom: 'Timo', cycle: 'precoce', repas: semaine('maison') },
      ],
    },
    inscriptions: [
      { midi: true, horsMidi: false },
      { midi: false, horsMidi: false },
    ],
  },
  {
    commit: '4896397',
    forme: '+ bus : usage du bus jour par jour',
    stocke: {
      adresse: ARELERSTROOSS,
      enfants: [
        {
          id: 'me01x9p2-0',
          prenom: 'Lina',
          cycle: 'c3',
          repas: semaine('maison', { mardi: 'dillendapp' }),
          bus: semaine('aller-retour', { mercredi: 'aller', vendredi: 'aucun' }),
        },
        {
          id: 'me01y2d4-1',
          prenom: 'Noah',
          cycle: 'c4',
          repas: semaine('maison'),
          bus: semaine('aller-retour'),
        },
      ],
    },
    inscriptions: [
      { midi: true, horsMidi: false },
      { midi: false, horsMidi: false },
    ],
  },
  {
    commit: '013633a',
    forme: '+ dillendappJusqua : présence au Dillendapp après la classe',
    stocke: {
      adresse: HAAPTSTROOSS,
      enfants: [
        {
          id: 'me02a4k8-0',
          prenom: 'Elio',
          cycle: 'c1',
          repas: semaine('maison', { mardi: 'dillendapp', jeudi: 'dillendapp' }),
          bus: semaine('aller-retour', { lundi: 'retour' }),
          dillendappJusqua: semaine<string | null>(null, { mardi: '16:30', jeudi: '17:00' }),
        },
      ],
    },
    // Ni case d'inscription ni heure du matin : tout se déduit des repas et des heures.
    inscriptions: [{ midi: true, horsMidi: true }],
  },
  {
    commit: '546df1e',
    forme: '+ periscolaire (une seule case), dillendappDepuis, adresses { matin?, soir? }',
    stocke: {
      adresse: SELLERSTROOSS,
      enfants: [
        {
          id: 'me03c1v5-0',
          prenom: 'Nora',
          cycle: 'c2',
          repas: semaine('maison', { lundi: 'dillendapp' }),
          bus: semaine('aller-retour'),
          periscolaire: true,
          dillendappDepuis: semaine<string | null>(null, { lundi: '07:15' }),
          dillendappJusqua: semaine<string | null>(null, { lundi: '17:30' }),
          adresses: { mardi: { matin: AM_KIEM } },
        },
        {
          id: 'me03d8w1-1',
          prenom: 'Jona',
          cycle: 'c4',
          repas: semaine('maison'),
          bus: semaine('aller-retour', { vendredi: 'aller' }),
          periscolaire: false,
          dillendappDepuis: semaine(null),
          dillendappJusqua: semaine(null),
          adresses: {},
        },
      ],
    },
    inscriptions: [
      { midi: true, horsMidi: true },
      { midi: false, horsMidi: false },
    ],
  },
  {
    commit: 'c2513d4',
    forme: 'l’arrêt choisi comme adresse ; un sens revenu au domicile reste écrit `null`',
    stocke: {
      adresse: DIKRECHERSTROOSS,
      enfants: [
        {
          id: 'me04f2h6-0',
          prenom: 'Lou',
          cycle: 'c3',
          repas: semaine('maison'),
          bus: semaine('aller-retour'),
          periscolaire: false,
          dillendappDepuis: semaine(null),
          dillendappJusqua: semaine(null),
          adresses: {
            mardi: { matin: ARRET_OP_DER_HALTE_COMME_ADRESSE },
            jeudi: { matin: null, soir: KIERCHEWEE },
          },
        },
      ],
    },
    inscriptions: [{ midi: false, horsMidi: false }],
  },
  {
    commit: '3929ee0',
    forme: 'état de 546df1e relu puis réécrit : la case périmée côtoie les deux nouvelles',
    stocke: {
      adresse: SELLERSTROOSS,
      enfants: [
        {
          id: 'me03c1v5-0',
          prenom: 'Nora',
          cycle: 'c2',
          repas: semaine('maison', { lundi: 'dillendapp' }),
          bus: semaine('aller-retour'),
          periscolaire: true,
          dillendappDepuis: semaine<string | null>(null, { lundi: '07:15' }),
          dillendappJusqua: semaine<string | null>(null, { lundi: '17:30' }),
          adresses: { mardi: { matin: AM_KIEM } },
          periscolaireMidi: true,
          periscolaireHorsMidi: true,
        },
      ],
    },
    inscriptions: [{ midi: true, horsMidi: true }],
  },
  {
    commit: '3929ee0',
    forme: 'forme actuelle : periscolaireMidi, periscolaireHorsMidi, adresse du midi',
    stocke: {
      adresse: DIKRECHERSTROOSS,
      enfants: [
        {
          id: 'me05k7r3-0',
          prenom: 'Ella',
          cycle: 'c3',
          repas: semaine('maison'),
          bus: semaine('aller-retour', { mercredi: 'aucun' }),
          periscolaireMidi: false,
          periscolaireHorsMidi: true,
          dillendappDepuis: semaine<string | null>(null, { mardi: '07:00' }),
          dillendappJusqua: semaine<string | null>(null, { jeudi: '16:45' }),
          adresses: {
            lundi: { matin: AM_KIEM },
            vendredi: { midi: HAAPTSTROOSS, soir: HAAPTSTROOSS },
          },
        },
        {
          id: 'me05m0s9-1',
          prenom: 'Leo',
          cycle: 'c1',
          repas: semaine('dillendapp'),
          bus: semaine('aller-retour'),
          periscolaireMidi: true,
          periscolaireHorsMidi: false,
          dillendappDepuis: semaine(null),
          dillendappJusqua: semaine(null),
          adresses: {},
        },
      ],
    },
    inscriptions: [
      { midi: false, horsMidi: true },
      { midi: true, horsMidi: false },
    ],
  },
]
