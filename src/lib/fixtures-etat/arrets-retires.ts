/**
 * Des foyers qui dépendent des trois arrêts que le plan du campus 2027 retire.
 *
 * L'état local ne porte aucun identifiant d'arrêt : l'arrêt se déduit du domicile (le
 * plus proche), du cycle (l'arrêt de son école, `ecoles.json`) et de la maison relais.
 * « Référencer » un arrêt, pour une famille, c'est donc habiter à côté, avoir un enfant
 * dans le cycle qui y va à l'école, ou le déposer au Dillendapp — et, depuis c2513d4,
 * avoir enregistré l'arrêt lui-même comme adresse.
 *
 * `arret.coord` est recopiée d'`arrets.json` au moment d'écrire ces fixtures : elle
 * doit survivre au retrait de l'arrêt, puisque c'est précisément ce cas qu'on éprouve.
 */
import type { Coord, Cycle, Enfant, Foyer, RepasMidi, UsageBus } from '../types'
import {
  AM_KIEM,
  ARRET_OP_DER_HALTE_COMME_ADRESSE,
  DIKRECHERSTROOSS,
  KIERCHEWEE,
} from './adresses'
import { semaine } from './foyers'

export interface FoyerArretRetire {
  arret: { id: string; coord: Coord }
  /** Par où le foyer dépend de l'arrêt. */
  lien: string
  foyer: Foyer
}

const enfant = (id: string, prenom: string, cycle: Cycle, reste: Partial<Enfant> = {}): Enfant => ({
  id,
  prenom,
  cycle,
  repas: semaine<RepasMidi>('maison'),
  bus: semaine<UsageBus>('aller-retour'),
  periscolaireMidi: false,
  periscolaireHorsMidi: false,
  dillendappDepuis: semaine<string | null>(null),
  dillendappJusqua: semaine<string | null>(null),
  adresses: {},
  ...reste,
})

export const FOYERS_ARRETS_RETIRES: readonly FoyerArretRetire[] = [
  {
    arret: { id: 'hovelange-op-der-halte', coord: [49.725, 5.900091] },
    lien: 'domicile voisin, et l’arrêt enregistré comme adresse du mardi matin',
    foyer: {
      adresse: AM_KIEM,
      enfants: [
        enfant('mf0a1b2c-0', 'Mila', 'c2'),
        enfant('mf0a3d4e-1', 'Noah', 'c4', {
          adresses: { mardi: { matin: ARRET_OP_DER_HALTE_COMME_ADRESSE } },
        }),
      ],
    },
  },
  {
    arret: { id: 'oberpallen-ecole', coord: [49.730741, 5.840259] },
    lien: 'arrêt de l’école du cycle 1, et domicile à côté',
    foyer: {
      adresse: KIERCHEWEE,
      enfants: [enfant('mf0b1c2d-0', 'Elio', 'c1'), enfant('mf0b3e4f-1', 'Lou', 'c3')],
    },
  },
  {
    arret: { id: 'beckerich-dillendapp', coord: [49.731842, 5.882778] },
    lien: 'maison relais : repas, dépôt du matin et reprise du soir au Dillendapp',
    foyer: {
      adresse: DIKRECHERSTROOSS,
      enfants: [
        enfant('mf0c1d2e-0', 'Leo', 'c1', {
          repas: semaine<RepasMidi>('dillendapp'),
          periscolaireMidi: true,
        }),
        enfant('mf0c3f4a-1', 'Ella', 'c3', {
          periscolaireHorsMidi: true,
          dillendappDepuis: semaine<string | null>(null, { mardi: '07:00' }),
          dillendappJusqua: semaine<string | null>(null, { jeudi: '16:45' }),
        }),
      ],
    },
  },
]
