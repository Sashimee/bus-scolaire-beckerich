/**
 * Un lien `#partage=` de chaque version du format, tel que l'application de l'époque
 * l'a produit.
 *
 * Les chaînes ne sont pas écrites à la main : elles sortent de l'`encoderFoyer` de
 * chaque commit cité, exécuté tel quel sur le foyer fictif placé à côté. Un lien
 * envoyé en août dort encore dans une conversation familiale ; il doit s'ouvrir
 * aujourd'hui sur les mêmes enfants.
 *
 * `foyer` est ce que l'expéditeur avait à l'écran ; `inscriptions`, ce que la version
 * actuelle doit en relire. Les coordonnées y sont déjà arrondies à cinq décimales,
 * comme tout encodeur l'a toujours fait.
 */
import type { Adresse, Cycle, Jour, RepasMidi, UsageBus } from '../types'
import {
  AM_KIEM,
  ARELERSTROOSS,
  DIKRECHERSTROOSS,
  HAAPTSTROOSS,
  KIERCHEWEE,
  SELLERSTROOSS,
} from './adresses'
import { semaine } from './foyers'

export interface EnfantPartage {
  prenom: string
  cycle: Cycle
  repas: Record<Jour, RepasMidi>
  bus: Record<Jour, UsageBus>
  dillendappDepuis: Record<Jour, string | null>
  dillendappJusqua: Record<Jour, string | null>
  adresses: Partial<Record<Jour, { matin?: Adresse; midi?: Adresse; soir?: Adresse }>>
  inscriptions: { midi: boolean; horsMidi: boolean }
}

export interface LienHistorique {
  version: number
  commit: string
  code: string
  adresse: Adresse
  enfants: EnfantPartage[]
}

const aucuneHeure = semaine<string | null>(null)
const tousLesBus = semaine<UsageBus>('aller-retour')

export const LIENS_HISTORIQUES: readonly LienHistorique[] = [
  {
    version: 1,
    commit: 'e34695b',
    code: 'WzEsIjc3LCBBbSBLaWVtIiwiSG92ZWxhbmdlIiw0OS43MjQ3OCw1LjkwMDM4LFtbIk1pbGEiLDIsImRtbWRtIl0sWyJOb2FoIiw0LCJtbW1tbSJdXV0',
    adresse: AM_KIEM,
    enfants: [
      {
        prenom: 'Mila',
        cycle: 'c2',
        repas: semaine<RepasMidi>('maison', { lundi: 'dillendapp', jeudi: 'dillendapp' }),
        bus: tousLesBus,
        dillendappDepuis: aucuneHeure,
        dillendappJusqua: aucuneHeure,
        adresses: {},
        inscriptions: { midi: true, horsMidi: false },
      },
      {
        prenom: 'Noah',
        cycle: 'c4',
        repas: semaine<RepasMidi>('maison'),
        bus: tousLesBus,
        dillendappDepuis: aucuneHeure,
        dillendappJusqua: aucuneHeure,
        adresses: {},
        inscriptions: { midi: false, horsMidi: false },
      },
    ],
  },
  {
    version: 2,
    commit: '4896397',
    code: 'WzIsIjE2RCwgQXJlbGVyc3Ryb29zcyIsIk5vZXJkYW5nZSIsNDkuNzQxNTgsNS45MjE2MyxbWyJMaW5hIiwzLCJtZG1tbSIsImJiYWJuIl0sWyJUaW1vIiwwLCJtbW1tbSIsImJiYmJiIl1dXQ',
    adresse: ARELERSTROOSS,
    enfants: [
      {
        prenom: 'Lina',
        cycle: 'c3',
        repas: semaine<RepasMidi>('maison', { mardi: 'dillendapp' }),
        bus: semaine<UsageBus>('aller-retour', { mercredi: 'aller', vendredi: 'aucun' }),
        dillendappDepuis: aucuneHeure,
        dillendappJusqua: aucuneHeure,
        adresses: {},
        inscriptions: { midi: true, horsMidi: false },
      },
      {
        prenom: 'Timo',
        cycle: 'precoce',
        repas: semaine<RepasMidi>('maison'),
        bus: tousLesBus,
        dillendappDepuis: aucuneHeure,
        dillendappJusqua: aucuneHeure,
        adresses: {},
        inscriptions: { midi: false, horsMidi: false },
      },
    ],
  },
  {
    version: 3,
    commit: '013633a',
    code: 'WzMsIjc0LCBIYWFwdHN0cm9vc3MiLCJFbHZhbmdlIiw0OS43MjQzNiw1LjkxNzM2LFtbIkVsaW8iLDEsIm1kbWRtIiwicmJiYmIiLFtudWxsLCIxNjozMCIsbnVsbCwiMTc6MDAiLG51bGxdXV1d',
    adresse: HAAPTSTROOSS,
    enfants: [
      {
        prenom: 'Elio',
        cycle: 'c1',
        repas: semaine<RepasMidi>('maison', { mardi: 'dillendapp', jeudi: 'dillendapp' }),
        bus: semaine<UsageBus>('aller-retour', { lundi: 'retour' }),
        dillendappDepuis: aucuneHeure,
        dillendappJusqua: semaine<string | null>(null, { mardi: '16:30', jeudi: '17:00' }),
        adresses: {},
        inscriptions: { midi: true, horsMidi: true },
      },
    ],
  },
  {
    // Le format 4 est aussi celui que deba430 (lot 11) a durci sans le changer.
    version: 4,
    commit: '546df1e',
    code: 'WzQsIjIsIFPDq2xsZXJzdHJvb3NzIiwiU2Nod2VpY2giLDQ5LjcyMDkzLDUuOTIxNzcsW1siTm9yYSIsMiwiZG1tbW0iLCJiYmJiYiIsWyIxNzozMCIsbnVsbCxudWxsLG51bGwsbnVsbF0sMSxbIjA3OjE1IixudWxsLG51bGwsbnVsbCxudWxsXSxbbnVsbCxbWyJIb3ZlbGFuZ2UgwrcgT3AgZGVyIEhhbHRlIiwiSG92ZWxhbmdlIiw0OS43MjUsNS45MDAwOV0sbnVsbF0sbnVsbCxbbnVsbCxbIjI4LCBLaWVyY2hld2VlIiwiT2JlcnBhbGxlbiIsNDkuNzMwNzgsNS44NDAyMl1dLG51bGxdXSxbIkpvbmEiLDQsIm1tbW1tIiwiYmJiYmEiLFtudWxsLG51bGwsbnVsbCxudWxsLG51bGxdLDAsW251bGwsbnVsbCxudWxsLG51bGwsbnVsbF0sbnVsbF1dXQ',
    adresse: SELLERSTROOSS,
    enfants: [
      {
        prenom: 'Nora',
        cycle: 'c2',
        repas: semaine<RepasMidi>('maison', { lundi: 'dillendapp' }),
        bus: tousLesBus,
        dillendappDepuis: semaine<string | null>(null, { lundi: '07:15' }),
        dillendappJusqua: semaine<string | null>(null, { lundi: '17:30' }),
        adresses: {
          mardi: {
            matin: {
              libelle: 'Hovelange · Op der Halte',
              localite: 'Hovelange',
              coord: [49.725, 5.90009],
            },
          },
          jeudi: { soir: KIERCHEWEE },
        },
        inscriptions: { midi: true, horsMidi: true },
      },
      {
        prenom: 'Jona',
        cycle: 'c4',
        repas: semaine<RepasMidi>('maison'),
        bus: semaine<UsageBus>('aller-retour', { vendredi: 'aller' }),
        dillendappDepuis: aucuneHeure,
        dillendappJusqua: aucuneHeure,
        adresses: {},
        inscriptions: { midi: false, horsMidi: false },
      },
    ],
  },
  {
    version: 5,
    commit: '3929ee0',
    code: 'WzUsIjNBLCBEaWtyZWNoZXJzdHJvb3NzIiwiQmVja2VyaWNoIiw0OS43MzE4Miw1Ljg4MjgyLFtbIkVsbGEiLDMsIm1tbW1tIiwiYmJuYmIiLFtudWxsLG51bGwsbnVsbCwiMTY6NDUiLG51bGxdLDAsW251bGwsIjA3OjAwIixudWxsLG51bGwsbnVsbF0sW1tbIjc3LCBBbSBLaWVtIiwiSG92ZWxhbmdlIiw0OS43MjQ3OCw1LjkwMDM4XSxudWxsLG51bGxdLG51bGwsbnVsbCxudWxsLFtudWxsLFsiNzQsIEhhYXB0c3Ryb29zcyIsIkVsdmFuZ2UiLDQ5LjcyNDM2LDUuOTE3MzZdLFsiNzQsIEhhYXB0c3Ryb29zcyIsIkVsdmFuZ2UiLDQ5LjcyNDM2LDUuOTE3MzZdXV0sMV0sWyJMZW8iLDEsImRkZGRkIiwiYmJiYmIiLFtudWxsLG51bGwsbnVsbCxudWxsLG51bGxdLDEsW251bGwsbnVsbCxudWxsLG51bGwsbnVsbF0sbnVsbCwwXV1d',
    adresse: DIKRECHERSTROOSS,
    enfants: [
      {
        prenom: 'Ella',
        cycle: 'c3',
        repas: semaine<RepasMidi>('maison'),
        bus: semaine<UsageBus>('aller-retour', { mercredi: 'aucun' }),
        dillendappDepuis: semaine<string | null>(null, { mardi: '07:00' }),
        dillendappJusqua: semaine<string | null>(null, { jeudi: '16:45' }),
        adresses: {
          lundi: { matin: AM_KIEM },
          vendredi: { midi: HAAPTSTROOSS, soir: HAAPTSTROOSS },
        },
        inscriptions: { midi: false, horsMidi: true },
      },
      {
        prenom: 'Leo',
        cycle: 'c1',
        repas: semaine<RepasMidi>('dillendapp'),
        bus: tousLesBus,
        dillendappDepuis: aucuneHeure,
        dillendappJusqua: aucuneHeure,
        adresses: {},
        inscriptions: { midi: true, horsMidi: false },
      },
    ],
  },
]
