import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  alignerServices,
  borneLisible,
  momentLisible,
  avisDuFoyer,
  changementDeLaSemaine,
  dateLisible,
  destinationTrajet,
  distanceLisible,
  nomArret,
  nomArretAvecAlias,
  planPerime,
  sensTrajet,
} from './affichage'
import { arret, planAu, plansConnus, remplacerPlan, restaurerPlansEmbarques } from './donnees'
import fr from '../i18n/fr.json'
import lb from '../i18n/lb.json'
import { chercher } from '../i18n/dictionnaires'
import { PLAN_ACTUEL } from './dates-test'
import { contexteEnfant } from './plan'
import { AM_KIEM } from './fixtures-etat/adresses'
import { semaine } from './fixtures-etat/foyers'
import type { ChangementBascule, Jour, JourneeEnfant, TrajetAvantApres, TypeTrajet } from './types'
import { JOURS } from './types'

const ligne = (id: string) => planAu(PLAN_ACTUEL).lignes.find((l) => l.id === id)!

describe('alignement des tableaux du plan officiel', () => {
  it("aligne les courses sur l'arrêt et non sur la position", () => {
    // Sur l'Aller 1, la course de l'après-midi part de Beckerich, celle du matin
    // commence à Huttange. Un alignement par index décalerait toute la colonne du
    // matin d'un cran et l'afficherait vide.
    const { reference, colonnes } = alignerServices(ligne('aller-1'))
    const matin = colonnes.find((c) => c.service.periode === 'matin')!
    const apresMidi = colonnes.find((c) => c.service.periode === 'apres-midi')!

    expect(reference[0].arret).toBe('beckerich-village')
    expect(matin.cases[0]).toBeNull() // pas de course du matin depuis Beckerich
    expect(apresMidi.cases[0]?.heure).toBe('13:25')

    expect(reference[1].arret).toBe('huttange')
    expect(matin.cases[1]?.heure).toBe('07:25')
    expect(apresMidi.cases[1]?.heure).toBe('13:27')
  })

  it('remplit toute la colonne du matin de l’Aller 1', () => {
    const { colonnes } = alignerServices(ligne('aller-1'))
    const matin = colonnes.find((c) => c.service.periode === 'matin')!
    const remplies = matin.cases.filter((c) => c?.heure).length
    // Les 14 arrêts du matin doivent tous porter une heure ; seule la première
    // ligne, propre à l'après-midi, reste vide.
    expect(remplies).toBe(14)
  })

  it('garde chaque arrêt sur sa propre ligne quand les courses sont identiques', () => {
    const { reference, colonnes } = alignerServices(ligne('retour-1'))
    for (const { cases } of colonnes) {
      expect(cases.filter(Boolean)).toHaveLength(reference.length)
      cases.forEach((c, i) => expect(c?.arret).toBe(reference[i].arret))
    }
  })

  it('gère une ligne qui dessert deux fois le même arrêt', () => {
    // L'Aller 3 passe deux fois par le Dillendapp et par Huttange.
    const { reference, colonnes } = alignerServices(ligne('aller-3'))
    expect(reference.filter((a) => a.arret === 'beckerich-dillendapp')).toHaveLength(2)
    const heures = colonnes[0].cases.map((c) => c?.heure)
    expect(heures).toEqual(['07:30', '07:32', '07:34', '07:38', '07:45', '07:52', '07:55', '07:58'])
  })
})

describe('sens et destination d’un trajet', () => {
  // Liste exhaustive : un type de trajet ajouté sans être classé ici fera échouer ce
  // test plutôt que de s'afficher au hasard.
  const attendu: Record<TypeTrajet, ['aller' | 'retour', 'ecole' | 'maison' | 'dillendapp']> = {
    'aller-matin': ['aller', 'ecole'],
    'aller-apres-midi': ['aller', 'ecole'],
    'navette-dillendapp-matin': ['aller', 'ecole'],
    'navette-dillendapp-retour': ['aller', 'ecole'],
    'retour-midi': ['retour', 'maison'],
    'retour-soir': ['retour', 'maison'],
    'retour-soir-dillendapp': ['retour', 'dillendapp'],
    'navette-dillendapp-midi': ['retour', 'dillendapp'],
  }

  for (const [type, [sens, destination]] of Object.entries(attendu) as [
    TypeTrajet,
    ['aller' | 'retour', 'ecole' | 'maison' | 'dillendapp'],
  ][]) {
    it(`classe ${type}`, () => {
      expect(sensTrajet(type)).toBe(sens)
      expect(destinationTrajet(type)).toBe(destination)
    })
  }

  it('couvre tous les types de trajet du domaine', () => {
    // Le nombre est écrit en clair : ajouter un type sans le classer casse le test.
    expect(Object.keys(attendu)).toHaveLength(8)
  })
})

describe('distances lisibles', () => {
  it('arrondit les mètres à la dizaine', () => {
    expect(distanceLisible(643)).toBe('640 m')
  })

  it('passe en kilomètres au-delà du kilomètre', () => {
    expect(distanceLisible(1240)).toBe('1,2 km')
  })
})

describe('fin de validité du plan', () => {
  // R66 : `planPerime` comparait `toISOString()` — une date UTC — à `valideAu`, qui
  // est une date locale. À Luxembourg, le plan se disait encore valable pendant les
  // deux premières heures du lendemain de son échéance. Le dernier plan connu, parce
  // qu'aucun plan ne le suit : son lendemain est périmé quel que soit le calendrier.
  const [annee, mois, jour] = plansConnus().at(-1)!.valideAu.split('-').map(Number)

  it('tient jusqu’au dernier instant du jour d’échéance', () => {
    expect(planPerime(new Date(annee, mois - 1, jour, 23, 59))).toBe(false)
  })

  it('se déclare périmé dès la première minute du lendemain, heure locale', () => {
    expect(planPerime(new Date(annee, mois - 1, jour + 1, 0, 30))).toBe(true)
  })
})

describe('fin de validité du plan, à la date demandée', () => {
  afterEach(() => vi.useRealTimers())

  it('juge le plan en vigueur à CETTE date, pas celui du jour où l’application s’est ouverte', () => {
    // Le 2026-12-22, le plan 2025/2026 a expiré ; celui du campus commence le 2027-01-04.
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date(2026, 11, 22, 9, 0))
    expect(planPerime(new Date(2027, 0, 4, 0, 0))).toBe(false)
    expect(planPerime(new Date(2027, 6, 15, 12, 0))).toBe(false)
    expect(planPerime(new Date(2027, 6, 16, 0, 30))).toBe(true)
  })
})

describe('nom d’un arrêt dans un choix d’arrêt', () => {
  /** Le vrai dictionnaire français : une clé absente ferait tomber ces tests. */
  const t = (chemin: string, params?: Record<string, string | number>): string => {
    const valeur = chemin
      .split('.')
      .reduce<unknown>((n, c) => (n as Record<string, unknown>)?.[c], fr)
    if (typeof valeur !== 'string') throw new Error(`clé absente du dictionnaire : ${chemin}`)
    return valeur.replace(/\{(\w+)\}/g, (brut, cle: string) =>
      params && cle in params ? String(params[cle]) : brut,
    )
  }

  it('ajoute le nom que la brochure donne à l’arrêt', () => {
    // Le parent lit « Liewelerwee » sur la brochure ; l'application écrit
    // « Leewelerwee ». Sans l'alias, il ne reconnaît pas son arrêt dans la liste.
    expect(nomArretAvecAlias(arret('beckerich-leewelerwee'), t)).toBe(
      'Beckerich · Leewelerwee — aussi « Liewelerwee »',
    )
  })

  it('énumère les alias quand la brochure en donne plusieurs', () => {
    expect(nomArretAvecAlias(arret('hovelange-op-der-halte'), t)).toBe(
      'Hovelange · Op der Halte — aussi « Sportshal/Op der Halte, Op der Halte/Sportshal »',
    )
  })

  it('laisse le nom nu quand la brochure n’en donne aucun', () => {
    // Quatorze des dix-sept arrêts sont dans ce cas : la mention ne doit pas
    // apparaître, même vide, sans quoi chaque ligne traînerait un tiret orphelin.
    const sansAlias = arret('huttange')
    expect(sansAlias.aliases).toBeUndefined()
    expect(nomArretAvecAlias(sansAlias, t)).toBe(nomArret(sansAlias, t))
    expect(nomArretAvecAlias(sansAlias, t)).toBe('Huttange')
  })

  it('garde le nom canonique hors du choix d’arrêt', () => {
    // `nomArret` sert les horaires, les fiches et l'agenda : y faire entrer les alias
    // alourdirait chaque ligne. C'est la raison d'être des deux fonctions.
    expect(nomArret(arret('beckerich-leewelerwee'), t)).toBe('Beckerich · Leewelerwee')
  })
})

describe('l’avis de la semaine', () => {
  const avis = (reste: Partial<ChangementBascule>): ChangementBascule => ({
    du: '2027-01-04',
    jusquau: '2027-01-29',
    avantJusquau: '2026-12-18',
    modes: { avant: 'bus', apres: 'bus' },
    mode: null,
    ecole: null,
    trajets: [],
    manquants: [],
    ...reste,
  })
  const journee = (jour: Jour, jourDEcole: boolean, changement?: Partial<ChangementBascule>): JourneeEnfant => ({
    jour,
    trajets: [],
    manquants: [],
    incertitudes: [],
    jourDEcoleDuCampus: jourDEcole,
    changement: changement ? avis(changement) : undefined,
  })
  const trajet = (type: TypeTrajet, heure: string): TrajetAvantApres => ({
    type,
    cote: 'depart',
    avant: null,
    apres: { arret: arret('huttange'), heure },
  })
  const semaineComplete = (par: (jour: Jour) => JourneeEnfant) => JOURS.map(par)

  it('un déplacement à assurer tous les jours d’école ne porte pas de jours', () => {
    const journees = semaineComplete((j) => journee(j, true, { manquants: [{ type: 'retour-soir' }] }))
    expect(changementDeLaSemaine(journees)!.manquants).toEqual([{ type: 'retour-soir' }])
  })

  it('un déplacement à assurer certains jours seulement les nomme', () => {
    const journees = semaineComplete((j) =>
      journee(j, true, j === 'mardi' || j === 'jeudi' ? { manquants: [{ type: 'retour-soir' }] } : { trajets: [trajet('aller-matin', '07:00')] }),
    )
    expect(changementDeLaSemaine(journees)!.manquants).toEqual([{ type: 'retour-soir', jours: ['mardi', 'jeudi'] }])
  })

  it('un jour sans cours dans le plan du campus n’est pas un jour d’école', () => {
    const journees = semaineComplete((j) =>
      j === 'mercredi' ? journee(j, false) : journee(j, true, { trajets: [trajet('aller-matin', '07:00')] }),
    )
    expect(changementDeLaSemaine(journees)!.trajets[0].jours).toBeUndefined()
  })

  it('un jour porteur d’un changement compte comme jour d’école même si le moteur ne l’a pas marqué', () => {
    const journees = semaineComplete((j) =>
      j === 'vendredi'
        ? { ...journee(j, false, { trajets: [trajet('retour-soir', '16:00')] }), jourDEcoleDuCampus: undefined }
        : journee(j, true, { trajets: [trajet('aller-matin', '07:00')] }),
    )
    expect(changementDeLaSemaine(journees)!.trajets.find((t) => t.type === 'aller-matin')!.jours).toEqual([
      'lundi',
      'mardi',
      'mercredi',
      'jeudi',
    ])
  })

  it('un jour d’école sans changement ce jour-là compte : le trajet des autres jours est partiel', () => {
    const journees = semaineComplete((j) =>
      j === 'vendredi' ? journee(j, true) : journee(j, true, { trajets: [trajet('aller-matin', '07:00')] }),
    )
    expect(changementDeLaSemaine(journees)!.trajets[0].jours).toEqual(['lundi', 'mardi', 'mercredi', 'jeudi'])
  })

  it('range trajets et déplacements à assurer dans l’ordre de la journée, variantes côte à côte', () => {
    const journees = [
      journee('lundi', true, {
        trajets: [trajet('retour-soir', '16:00'), trajet('retour-midi', '12:00'), trajet('aller-matin', '07:00')],
        manquants: [{ type: 'retour-soir' }, { type: 'retour-midi' }],
      }),
      journee('mardi', true, {
        trajets: [trajet('retour-midi', '12:30'), trajet('aller-apres-midi', '13:00')],
      }),
    ]
    const resultat = changementDeLaSemaine(journees)!
    expect(resultat.trajets.map((t) => `${t.type} ${t.apres!.heure}`)).toEqual([
      'aller-matin 07:00',
      'retour-midi 12:00',
      'retour-midi 12:30',
      'aller-apres-midi 13:00',
      'retour-soir 16:00',
    ])
    expect(resultat.manquants.map((m) => m.type)).toEqual(['retour-midi', 'retour-soir'])
  })
})

describe('avisDuFoyer', () => {
  const enfant = (id: string, cycle: 'c1' | 'c4') => ({
    id,
    prenom: id,
    cycle,
    repas: semaine('maison' as const),
    bus: semaine('aller-retour' as const),
    periscolaireMidi: false,
    periscolaireHorsMidi: false,
    dillendappDepuis: semaine<string | null>(null),
    dillendappJusqua: semaine<string | null>(null),
    adresses: {},
  })
  const contextes = (date: string) =>
    [enfant('lea', 'c1'), enfant('tom', 'c4')].map((e) => contexteEnfant(e, AM_KIEM, date)!)

  it('nomme les enfants concernés, avec la date de bascule', () => {
    const avis = avisDuFoyer(contextes('2027-01-05'))
    expect(avis?.du).toBe('2027-01-04')
    expect(avis?.prenoms.length).toBeGreaterThan(0)
  })

  it('ne dit rien hors de la fenêtre, avant comme après', () => {
    expect(avisDuFoyer(contextes('2026-10-05'))).toBeUndefined()
    expect(avisDuFoyer(contextes('2027-02-02'))).toBeUndefined()
  })

  it('ne dit rien d’un foyer sans enfant', () => {
    expect(avisDuFoyer([])).toBeUndefined()
  })
})

describe('fin de validité du plan, entre deux plans (#98)', () => {
  // Le plan 2025/2026 finit le 2026-12-18, celui du campus commence le 2027-01-04 : le
  // trou est exactement les vacances de Noël, aucun bus n'y manque.
  it('ne se dit pas périmé pendant des vacances qui séparent deux plans', () => {
    expect(planPerime(new Date(2026, 11, 19, 0, 30))).toBe(false)
    expect(planPerime(new Date(2026, 11, 23, 9, 0))).toBe(false)
    expect(planPerime(new Date(2027, 0, 3, 23, 59))).toBe(false)
  })

  describe('quand un jour d’école tombe dans le trou', () => {
    const [ancien, campus] = plansConnus()
    afterEach(() => restaurerPlansEmbarques())

    it('se dit périmé dès le lendemain de l’échéance', () => {
      // Le même ancien plan, arrêté une semaine plus tôt : du 2026-12-14 au 2026-12-18,
      // l'école a lieu sans plan.
      remplacerPlan({ ...ancien, valideAu: '2026-12-11' })
      expect(planPerime(new Date(2026, 11, 12, 9, 0))).toBe(true)
      expect(planPerime(new Date(2026, 11, 23, 9, 0))).toBe(false)
      expect(campus.valideDu).toBe('2027-01-04')
    })
  })
})

describe('date lisible', () => {
  // Node embarque le luxembourgeois, contrairement à certains navigateurs : on simule le manque.
  const sansDonnees = () => {
    vi.spyOn(Intl.DateTimeFormat, 'supportedLocalesOf').mockReturnValue([])
    vi.spyOn(Date.prototype, 'toLocaleDateString').mockReturnValue('January 4, 2027')
  }
  const tLb = (cle: string, params: Record<string, string | number> = {}) =>
    String(chercher(lb, cle)).replace(/\{(\w+)\}/g, (_, nom) => String(params[nom]))

  afterEach(() => vi.restoreAllMocks())

  it('écrit la date avec les mots du dictionnaire quand le navigateur ignore la langue', () => {
    sansDonnees()
    expect(dateLisible('2027-01-04', 'lb', tLb)).toBe('4. Januar 2027')
    expect(dateLisible('2027-03-31', 'lb', tLb)).toBe('31. Mäerz 2027')
    expect(dateLisible('2026-12-01', 'lb', tLb)).toBe('1. Dezember 2026')
  })

  it('écrit l’instant d’une publication avec les mots du dictionnaire', () => {
    sansDonnees()
    const instant = new Date(2026, 11, 31, 17, 42, 32).toISOString()
    expect(momentLisible(instant, 'lb', tLb)).toBe('31. Dezember 2026 17:42')
    expect(momentLisible('pas une date', 'lb', tLb)).toBe('pas une date')
  })

  it('laisse l’instant au navigateur qui connaît la langue', () => {
    const instant = '2026-12-31T16:42:32.000Z'
    expect(momentLisible(instant, 'fr', vi.fn())).toBe(new Date(instant).toLocaleString('fr'))
  })

  it('n’écrit les bornes en toutes lettres qu’en luxembourgeois', () => {
    sansDonnees()
    expect(borneLisible('2027-03-03', 'lb', tLb)).toBe('3. Mäerz 2027')
    expect(borneLisible('2027-03-03', 'fr', vi.fn())).toBe('2027-03-03')
  })

  it('laisse le navigateur écrire la date d’une langue qu’il connaît', () => {
    const t = vi.fn()
    expect(dateLisible('2027-01-04', 'fr', t)).toBe('4 janvier 2027')
    expect(t).not.toHaveBeenCalled()
  })
})
