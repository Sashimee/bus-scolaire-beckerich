/**
 * Toutes les clés que l'application a rangées dans le navigateur, et ce qu'elles ont
 * contenu.
 *
 * `brut` est la chaîne exacte que `getItem` rend : certaines clés sont écrites en JSON
 * (`"de"`, `true`), d'autres en texte nu (`sombre`, `3`), et confondre les deux suffit
 * à perdre un réglage. Les jetons sont fictifs.
 *
 * Une clé ajoutée au code sans être inscrite ici fait échouer `stockage.test.ts` : c'est
 * le moment de se demander ce qu'une ancienne valeur deviendra.
 */
import { ETATS_FOYER } from './foyers'

export interface FormeStockee {
  commit: string
  brut: string
}

export interface CleStockage {
  cle: string
  /** `cache` : Cache Storage, le seul que le service worker sache lire. */
  stockage: 'local' | 'session' | 'cache'
  /** La clé porte-t-elle une donnée de famille, ou une mémoire de l'appareil ? */
  famille: boolean
  formes: readonly FormeStockee[]
}

export const CLES_STOCKAGE: readonly CleStockage[] = [
  {
    cle: 'bus-beckerich.foyer',
    stockage: 'local',
    famille: true,
    formes: ETATS_FOYER.map((e) => ({ commit: e.commit, brut: JSON.stringify(e.stocke) })),
  },
  {
    cle: 'bus-beckerich.langue',
    stockage: 'local',
    famille: true,
    // Les cinq langues existent depuis 8ce25ff ; la valeur a toujours été du JSON.
    formes: ['fr', 'de', 'lb', 'pt', 'en'].map((l) => ({ commit: '8ce25ff', brut: `"${l}"` })),
  },
  {
    cle: 'bus-beckerich.avertissement-accepte',
    stockage: 'local',
    famille: true,
    formes: [{ commit: 'e34695b', brut: 'true' }],
  },
  {
    cle: 'bus-beckerich.theme',
    stockage: 'local',
    famille: true,
    formes: ['auto', 'clair', 'sombre'].map((t) => ({ commit: '8ce25ff', brut: t })),
  },
  {
    cle: 'bus-beckerich.notifications-preference',
    stockage: 'local',
    famille: true,
    formes: ['urgences', 'urgences-rappels', 'tout'].map((p) => ({ commit: '600445d', brut: p })),
  },
  {
    // L'inscription acceptée en dernier par le serveur : elle porte un identifiant d'appareil.
    cle: 'bus-beckerich.notifications-inscrit',
    stockage: 'local',
    famille: true,
    formes: [
      { commit: '402149b', brut: 'https://push.exemple/abc' },
      {
        commit: '402149b',
        brut: JSON.stringify({ endpoint: 'https://push.exemple/abc', jour: '2026-12-31' }),
      },
    ],
  },
  {
    cle: 'bus-beckerich.retards-actif',
    stockage: 'local',
    famille: true,
    formes: [{ commit: '8910bdb', brut: 'true' }],
  },
  {
    cle: 'bus-beckerich.retards-choix',
    stockage: 'local',
    famille: true,
    formes: [{ commit: '8910bdb', brut: JSON.stringify({ coches: ['bus-2'], decoches: [] }) }],
  },
  {
    cle: 'bus-beckerich.retards-envoi',
    stockage: 'local',
    famille: true,
    formes: [
      {
        commit: '8910bdb',
        brut: JSON.stringify({ jour: '2027-01-04', plan: '2027-01-04', bus: ['bus-1'] }),
      },
      {
        commit: 'e479b4c',
        brut: JSON.stringify({
          jour: '2027-01-04',
          plan: '2027-01-04',
          bus: ['bus-1'],
          endpoint: 'https://push.exemple/abc',
        }),
      },
      {
        commit: 'e479b4c',
        brut: JSON.stringify({ jour: '', plan: '', bus: [], supprimee: true }),
      },
    ],
  },
  {
    // Les endpoints à désabonner : elle doit survivre à « Tout effacer », qui l'écrit.
    cle: 'bus-beckerich.retards-retrait',
    stockage: 'local',
    famille: false,
    formes: [{ commit: '8910bdb', brut: JSON.stringify(['https://push.exemple/ancien']) }],
  },
  {
    cle: 'bus-beckerich.retards-perdu',
    stockage: 'local',
    famille: true,
    formes: [{ commit: 'e479b4c', brut: JSON.stringify('2027-01-04') }],
  },
  { cle: 'bus-beckerich.sw', stockage: 'cache', famille: true, formes: [] },
  {
    cle: 'bus-beckerich.visites',
    stockage: 'local',
    famille: false,
    formes: [{ commit: '88be801', brut: '4' }],
  },
  {
    cle: 'bus-beckerich.fiche-vue',
    stockage: 'local',
    famille: false,
    formes: [{ commit: '88be801', brut: '1' }],
  },
  {
    cle: 'bus-beckerich.installation-reportee',
    stockage: 'local',
    famille: false,
    formes: [{ commit: '88be801', brut: '1786608000000' }],
  },
  {
    cle: 'bus-beckerich.google-session',
    stockage: 'local',
    famille: true,
    // Avant b6b345a, le jeton vivait en `sessionStorage` sous `google-jeton` : il mourait
    // avec l'onglet, il n'y a donc aucune forme antérieure à relire.
    formes: [
      {
        commit: 'b6b345a',
        brut: JSON.stringify({
          jeton: 'jeton-acces-fictif',
          expire: 1786611600,
          rafraichissement: 'jeton-rafraichissement-fictif',
        }),
      },
      {
        commit: 'b6b345a',
        brut: JSON.stringify({ jeton: 'jeton-acces-fictif', expire: 1786611600 }),
      },
    ],
  },
  {
    cle: 'bus-beckerich.google-agendas',
    stockage: 'local',
    famille: true,
    formes: [
      {
        commit: '1734361',
        brut: JSON.stringify({
          'Bus scolaire — Mila': 'agenda-fictif-mila@group.calendar.google.com',
        }),
      },
    ],
  },
  {
    cle: 'bus-beckerich.horaires',
    stockage: 'local',
    famille: false,
    // Le plan publié lui-même est éprouvé par `horaires.test.ts` ; seule l'enveloppe
    // compte ici.
    formes: [{ commit: 'ee2b29c', brut: JSON.stringify({ version: 'v-fictive', plan: {} }) }],
  },
  {
    cle: 'bus-beckerich.urgences',
    stockage: 'local',
    famille: false,
    formes: [
      {
        commit: 'c05b022',
        brut: JSON.stringify({
          version: 1,
          misAJour: '2026-09-15T06:30:00.000Z',
          perturbations: [],
          correctionsArrets: [],
        }),
      },
    ],
  },
  {
    cle: 'bus-beckerich.urgences-vues',
    stockage: 'local',
    famille: false,
    formes: [{ commit: 'c05b022', brut: JSON.stringify(['perturbation-fictive-1']) }],
  },
  {
    cle: 'bus-beckerich.simulation',
    stockage: 'local',
    famille: false,
    formes: [{ commit: '49452ab', brut: 'oui' }],
  },
  {
    cle: 'bus-beckerich.simulation-date',
    stockage: 'local',
    famille: false,
    formes: [{ commit: '49452ab', brut: '2027-02-15T07:12' }],
  },
  {
    cle: 'bus-beckerich.session-compte',
    stockage: 'local',
    famille: false,
    formes: [
      {
        commit: 'bb4a78c',
        brut: JSON.stringify({
          jeton: 'jeton-agent-fictif',
          courriel: 'agent@exemple.invalid',
          nom: 'Agent fictif',
          capacites: ['perturbations'],
          service: 'Service fictif',
          langue: 'fr',
          expire: 1786611600,
        }),
      },
    ],
  },
  { cle: 'bus-beckerich.google-verificateur', stockage: 'session', famille: false, formes: [] },
  { cle: 'bus-beckerich.rechargement-auto', stockage: 'session', famille: false, formes: [] },
]
