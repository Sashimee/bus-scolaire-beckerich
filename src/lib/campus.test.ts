/**
 * Le passage au plan du campus (2027-01-04), côté moteur.
 *
 * Avant cette date, chaque foyer calcule exactement comme avant ; à partir d'elle, le plan
 * du campus et la répartition datée des écoles s'appliquent ensemble. Une erreur ici fait
 * rater un bus à un enfant : on mesure donc aussi, sur les 1159 adresses embarquées, ce
 * que le changement fait à la marche et au bus.
 */
import { afterEach, describe, expect, it } from 'vitest'
import brut from '../data/adresses-beckerich.json'
import { depuisIso, etatDuJour } from './calendrier'
import { APRES_CAMPUS, AVANT_CAMPUS } from './dates-test'
import {
  arrets,
  arretEcoleDuCycle,
  horairesDuCycle,
  maisonRelaisAu,
  planAu,
  planCouvre,
  remplacerPlan,
  repartitionAu,
  repartitionsPendant,
  restaurerPlansEmbarques,
  siteDuCycle,
} from './donnees'
import { FOYERS_ARRETS_RETIRES } from './fixtures-etat/arrets-retires'
import {
  AM_KIEM,
  DIKRECHERSTROOSS,
  HAAPTSTROOSS,
  KIERCHEWEE,
} from './fixtures-etat/adresses'
import { semaine } from './fixtures-etat/foyers'
import {
  arretsProches,
  aucunBus,
  bornesDillendapp,
  contexteAu,
  contexteEnfant,
  coursApresMidi,
  semaineEnfant,
  trajetsDuJour,
} from './plan'
import { heureUtile } from './aujourdhui'
import { JOURS } from './types'
import type { Adresse, Cycle, Enfant, Jour, JourneeEnfant, RepasMidi } from './types'

const CYCLES: Cycle[] = ['precoce', 'c1', 'c2', 'c3', 'c4']

interface JeuAdresses {
  rues: string[]
  localites: string[]
  adresses: [number, string, number, string, number, number][]
}
const jeu = brut as unknown as JeuAdresses
const TOUTES_LES_ADRESSES: Adresse[] = jeu.adresses.map(([iRue, numero, iLoc, , lat, lon]) => ({
  libelle: `${numero}, ${jeu.rues[iRue]}`,
  localite: jeu.localites[iLoc],
  coord: [lat, lon],
}))

const enfant = (cycle: Cycle, reste: Partial<Enfant> = {}): Enfant => ({
  id: 'e',
  prenom: 'Mia',
  cycle,
  repas: semaine<RepasMidi>('maison'),
  bus: semaine('aller-retour'),
  periscolaireMidi: false,
  periscolaireHorsMidi: false,
  dillendappDepuis: semaine<string | null>(null),
  dillendappJusqua: semaine<string | null>(null),
  adresses: {},
  ...reste,
})

const contexte = (e: Enfant, a: Adresse, date: string) => contexteEnfant(e, a, date)!

const enSea = (cycle: Cycle, depuis: string | null, jusqua: string | null = null): Enfant =>
  enfant(cycle, {
    repas: semaine<RepasMidi>('dillendapp'),
    periscolaireMidi: true,
    periscolaireHorsMidi: true,
    dillendappDepuis: semaine<string | null>(depuis),
    dillendappJusqua: semaine<string | null>(jusqua),
  })

const arretsTouches = (e: Enfant, a: Adresse, date: string, jour: Jour = 'lundi') =>
  trajetsDuJour(contexte(e, a, date), jour).trajets.flatMap((t) => [
    t.depart.arret.id,
    t.arrivee.arret.id,
  ])

afterEach(() => restaurerPlansEmbarques())

describe('le plan et la répartition suivent la date', () => {
  it('la veille du campus vaut le plan 2025/2026, le jour même le plan du campus', () => {
    expect(planAu(AVANT_CAMPUS).valideDu).toBe('2025-09-15')
    expect(planAu(APRES_CAMPUS).valideDu).toBe('2027-01-04')
  })

  it('la répartition des écoles change au même jour que le plan', () => {
    expect(arretEcoleDuCycle('c1', AVANT_CAMPUS).id).toBe('oberpallen-ecole')
    expect(arretEcoleDuCycle('c1', APRES_CAMPUS).id).toBe('beckerich-campus')
    expect(siteDuCycle('c1', APRES_CAMPUS).id).toBe('beckerich-campus')
    expect(siteDuCycle('precoce', APRES_CAMPUS).id).toBe('beckerich-campus')
    expect(arretEcoleDuCycle('c2', APRES_CAMPUS).id).toBe(arretEcoleDuCycle('c2', AVANT_CAMPUS).id)
  })

  it('la maison relais passe à l’arrêt du campus le même jour, sans toucher à ses heures', () => {
    expect(maisonRelaisAu(AVANT_CAMPUS).arret).toBe('beckerich-dillendapp')
    expect(maisonRelaisAu(APRES_CAMPUS).arret).toBe('beckerich-campus')
    expect(maisonRelaisAu(APRES_CAMPUS).horaires).toEqual(maisonRelaisAu(AVANT_CAMPUS).horaires)
  })

  it('compte les répartitions en vigueur pendant une période', () => {
    expect(repartitionsPendant('2026-09-01', '2026-12-18')).toHaveLength(1)
    expect(repartitionsPendant('2026-12-01', '2027-07-15')).toHaveLength(2)
    expect(repartitionsPendant('2027-01-04', '2027-07-15')).toHaveLength(1)
    expect(repartitionAu('2027-07-15').cycles.find((c) => c.id === 'c1')!.arretEcole).toBe(
      'beckerich-campus',
    )
  })

  it('le 4 janvier 2027 est un jour d’école, le 3 un dimanche', () => {
    expect(etatDuJour(new Date(2027, 0, 3)).ecole).toBe(false)
    expect(etatDuJour(new Date(2027, 0, 4)).ecole).toBe(true)
  })

  it('les jours de cours l’après-midi sont les mêmes avant et après : coursApresMidi se passe de date', () => {
    for (const j of JOURS) {
      expect(coursApresMidi(j, AVANT_CAMPUS), j).toBe(coursApresMidi(j, APRES_CAMPUS))
    }
    expect(coursApresMidi('mercredi', APRES_CAMPUS)).toBe(true)
    expect(coursApresMidi('mardi', APRES_CAMPUS)).toBe(false)
  })
})

describe('un publié 2025/2026 ne masque pas le plan du campus (#43)', () => {
  it('remplace le plan de même début de validité, pas l’autre', () => {
    const publie = { ...planAu(AVANT_CAMPUS), anneeScolaire: 'publie' }
    remplacerPlan(publie)
    expect(planAu(AVANT_CAMPUS)).toBe(publie)
    expect(planAu(APRES_CAMPUS).valideDu).toBe('2027-01-04')
  })

  it('un plan publié du campus remplace celui du paquet à sa date', () => {
    const publie = { ...planAu(APRES_CAMPUS), anneeScolaire: 'publie' }
    remplacerPlan(publie)
    expect(planAu(APRES_CAMPUS)).toBe(publie)
    expect(planAu(AVANT_CAMPUS).valideDu).toBe('2025-09-15')
  })

  it('restaure le paquet quand plus aucun plan n’est publié', () => {
    remplacerPlan({ ...planAu(APRES_CAMPUS), anneeScolaire: 'publie' })
    restaurerPlansEmbarques()
    expect(planAu(APRES_CAMPUS).anneeScolaire).not.toBe('publie')
  })
})

describe('la semaine se calcule à la date de chaque jour', () => {
  const arretsDeLaSemaine = (e: Enfant, a: Adresse, ouverte: string) =>
    semaineEnfant(contexte(e, a, ouverte)).flatMap((j) =>
      j.trajets.flatMap((t) => [t.depart.arret.id, t.arrivee.arret.id]),
    )
  const enBusAuCampus = TOUTES_LES_ADRESSES.filter((a) =>
    arretsTouches(enfant('c1'), a, APRES_CAMPUS).includes('beckerich-campus'),
  )

  it('le test a de quoi échouer : des foyers du cycle 1 prennent le bus jusqu’au campus', () => {
    expect(enBusAuCampus.length).toBeGreaterThan(0)
  })

  for (const ouverte of ['2027-01-02', '2027-01-03', '2027-01-04', '2027-01-06']) {
    it(`une fiche ouverte le ${ouverte} montre la semaine du campus`, () => {
      for (const a of enBusAuCampus) {
        const arretsSemaine = arretsDeLaSemaine(enfant('c1'), a, ouverte)
        expect(arretsSemaine, a.libelle).toContain('beckerich-campus')
        expect(arretsSemaine, a.libelle).not.toContain('oberpallen-ecole')
      }
    })
  }

  it('le samedi 2 janvier, l’enfant d’Am Kiem trouve son école au campus et non à Oberpallen', () => {
    const ouverte = contexte(enfant('c1'), AM_KIEM, '2027-01-02')
    expect(ouverte.arretEcole.id).toBe('oberpallen-ecole')
    expect(contexteAu(ouverte, AM_KIEM, '2027-01-04').arretEcole.id).toBe('beckerich-campus')
    expect(arretsDeLaSemaine(enfant('c1'), AM_KIEM, '2027-01-02')).toEqual([])
  })

  for (const ouverte of ['2026-12-28', '2027-01-01']) {
    it(`une fiche ouverte le ${ouverte}, dans la semaine d’avant, reste celle de 2025/2026`, () => {
      const arretsSemaine = arretsDeLaSemaine(enfant('c1'), AM_KIEM, ouverte)
      expect(arretsSemaine).toContain('oberpallen-ecole')
      expect(arretsSemaine).not.toContain('beckerich-campus')
    })
  }
})

describe('le cycle 1 et le précoce au campus', () => {
  it('le cycle 1 d’Hovelange va à l’école d’Oberpallen en bus avant, au campus à pied après', () => {
    const avant = contexte(enfant('c1'), AM_KIEM, AVANT_CAMPUS)
    const apres = contexte(enfant('c1'), AM_KIEM, APRES_CAMPUS)
    expect(avant.arretEcole.id).toBe('oberpallen-ecole')
    expect(arretsTouches(enfant('c1'), AM_KIEM, AVANT_CAMPUS)).toContain('oberpallen-ecole')
    expect(apres.arretEcole.id).toBe('beckerich-campus')
    // Le campus est plus près que tout arrêt qui le dessert : le bus ne gagne rien.
    expect(apres.marcheDirecte).toBe(true)
    expect(arretsTouches(enfant('c1'), AM_KIEM, APRES_CAMPUS)).toEqual([])
  })

  it('un cycle 1 qui prend le bus arrive au campus, jamais à l’école d’Oberpallen', () => {
    const enBus = TOUTES_LES_ADRESSES.filter((a) =>
      arretsTouches(enfant('c1'), a, APRES_CAMPUS).includes('beckerich-campus'),
    )
    expect(enBus.length).toBeGreaterThan(0)
    for (const a of enBus) {
      expect(arretsTouches(enfant('c1'), a, APRES_CAMPUS), a.libelle).not.toContain('oberpallen-ecole')
    }
  })

  it('le précoce n’a de bus ni avant ni après : il le dit au lieu de deviner', () => {
    for (const date of [AVANT_CAMPUS, APRES_CAMPUS]) {
      const ctx = contexte(enfant('precoce'), AM_KIEM, date)
      expect(ctx.sansTransport, date).toBe(true)
      expect(trajetsDuJour(ctx, 'lundi').trajets, date).toEqual([])
    }
  })

  it('la maison relais du campus n’a plus de navette vers le Dillendapp', () => {
    const e = enfant('c2', { repas: semaine<RepasMidi>('dillendapp'), periscolaireMidi: true })
    expect(arretsTouches(e, AM_KIEM, AVANT_CAMPUS)).toContain('beckerich-dillendapp')
    expect(arretsTouches(e, AM_KIEM, APRES_CAMPUS)).not.toContain('beckerich-dillendapp')
  })
})

describe('les services du plan du campus ne roulent que leurs jours', () => {
  const retour3 = (cycle: Cycle, jour: Jour) =>
    trajetsDuJour(contexte(enfant(cycle), KIERCHEWEE, APRES_CAMPUS), jour).trajets.filter(
      (t) => t.ligne.id === 'retour-3',
    )

  it('le retour 3 part à 12:00 le mardi et le jeudi, à 16:00 le lundi, le mercredi et le vendredi', () => {
    for (const jour of ['mardi', 'jeudi'] as Jour[]) {
      const [t] = retour3('c4', jour)
      expect(t.serviceId, jour).toBe('retour-3-midi')
      expect(t.depart.heure, jour).toBe('12:00')
    }
    for (const jour of ['lundi', 'mercredi', 'vendredi'] as Jour[]) {
      const soir = retour3('c4', jour).filter((t) => t.type === 'retour-soir')
      expect(soir.map((t) => [t.serviceId, t.depart.heure]), jour).toEqual([['retour-3-soir', '16:00']])
    }
  })

  it('le retour 3 du midi ne roule pas le lundi, le mercredi ni le vendredi', () => {
    for (const jour of ['lundi', 'mercredi', 'vendredi'] as Jour[]) {
      expect(retour3('c4', jour).some((t) => t.serviceId === 'retour-3-midi'), jour).toBe(false)
    }
  })

  describe('le retour 3 est réservé aux cycles 1 et 4', () => {
    // Aucun enfant de cycle 2 ou 3 ne peut y monter sur le plan réel : leur école n'est
    // pas sur son parcours. On l'y ajoute, et on vérifie que seule la réserve les retient.
    const avecDepartDeNoerdange = (sansReserve: boolean) => {
      const q = structuredClone(planAu(APRES_CAMPUS))
      const ligne = q.lignes.find((l) => l.id === 'retour-3')!
      if (sansReserve) delete ligne.reserve
      ligne.services
        .find((sv) => sv.id === 'retour-3-soir')!
        .arrets.unshift({ arret: 'noerdange-ecole', heure: '15:50' })
      return q
    }

    it('sans sa réserve, un enfant de cycle 2 le prendrait : le test sait échouer', () => {
      remplacerPlan(avecDepartDeNoerdange(true))
      expect(retour3('c2', 'lundi').length).toBeGreaterThan(0)
    })

    it('avec sa réserve, les cycles 2 et 3 n’y montent pas', () => {
      remplacerPlan(avecDepartDeNoerdange(false))
      for (const cycle of ['c2', 'c3'] as Cycle[]) {
        for (const jour of JOURS) expect(retour3(cycle, jour), `${cycle} ${jour}`).toEqual([])
      }
    })
  })
})

describe('aucun foyer ne tombe sur rien, avant comme après', () => {
  const cas = [
    ...FOYERS_ARRETS_RETIRES.map((f) => ({ nom: `${f.arret.id} (${f.lien})`, foyer: f.foyer })),
    { nom: 'haaptstrooss', foyer: { adresse: HAAPTSTROOSS, enfants: CYCLES.map((c) => enfant(c)) } },
    { nom: 'domicile au Dillendapp', foyer: { adresse: DIKRECHERSTROOSS, enfants: CYCLES.map((c) => enfant(c)) } },
  ]

  for (const { nom, foyer } of cas) {
    for (const date of [AVANT_CAMPUS, APRES_CAMPUS]) {
      it(`${nom}, ${date} : un trajet, ou « pas de bus » dit explicitement`, () => {
        for (const e of foyer.enfants) {
          const ctx = contexteEnfant(e, foyer.adresse!, date)
          expect(ctx, e.prenom).not.toBeNull()
          if (aucunBus(ctx!)) continue
          const journee = trajetsDuJour(ctx!, 'lundi')
          expect(journee.trajets.length + journee.manquants.length, `${e.prenom} ${e.cycle}`).toBeGreaterThan(0)
        }
      })
    }
  }

  it('les arrêts que le plan du campus ne dessert plus restent dans arrets.json', () => {
    const ids = new Set(arrets.map((a) => a.id))
    for (const retire of FOYERS_ARRETS_RETIRES) expect(ids.has(retire.arret.id), retire.arret.id).toBe(true)
  })

  it('le campus est proposé comme arrêt dans la saisie d’adresse', () => {
    expect(arrets.some((a) => a.id === 'beckerich-campus')).toBe(true)
  })
})

describe('1159 adresses : ce que le campus change à la marche et au bus', () => {
  const adresses = TOUTES_LES_ADRESSES

  const mode = (c: { marcheDirecte: boolean; sansTransport: boolean }) =>
    c.marcheDirecte ? 'pied' : c.sansTransport ? 'sans' : 'bus'

  const parCycle = new Map<Cycle, { avant: ReturnType<typeof contexte>; apres: ReturnType<typeof contexte>; a: Adresse }[]>()
  for (const cycle of CYCLES) {
    parCycle.set(
      cycle,
      adresses.map((a) => ({
        a,
        avant: contexte(enfant(cycle), a, AVANT_CAMPUS),
        apres: contexte(enfant(cycle), a, APRES_CAMPUS),
      })),
    )
  }

  it('couvre bien les 1159 adresses embarquées', () => {
    expect(adresses).toHaveLength(1159)
  })

  it('aucune adresse ne perd son contexte, quel que soit le cycle', () => {
    for (const lignes of parCycle.values()) {
      for (const l of lignes) {
        expect(l.avant, l.a.libelle).toBeTruthy()
        expect(l.apres, l.a.libelle).toBeTruthy()
      }
    }
  })

  it('les cycles 2 et 3 gardent leur façon d’aller à l’école : aucun ne perd la marche ni ne la gagne', () => {
    for (const cycle of ['c2', 'c3'] as Cycle[]) {
      for (const l of parCycle.get(cycle)!) {
        expect(mode(l.apres), `${cycle} ${l.a.libelle}`).toBe(mode(l.avant))
      }
    }
  })

  it('seuls le précoce, le cycle 1 et le cycle 4 changent de mode, en nombre connu', () => {
    const bilan: Record<string, number> = {}
    for (const cycle of ['precoce', 'c1', 'c4'] as Cycle[]) {
      for (const l of parCycle.get(cycle)!) {
        if (mode(l.avant) === mode(l.apres)) continue
        const k = `${cycle} ${mode(l.avant)}->${mode(l.apres)}`
        bilan[k] = (bilan[k] ?? 0) + 1
      }
    }
    // Mesuré le 2026-12-22. Le cycle 1 d'Oberpallen perd l'école au bout de la rue (son
    // école est désormais le campus). Le cycle 4 du Dillendapp et de ses abords marche : le
    // Dillendapp ne dessert plus son école, qui est à quelques pas. La répartition le dit ;
    // ce test empêche que le nombre bouge sans qu'on le lise.
    expect(bilan).toEqual({
      'precoce pied->sans': 133,
      'precoce sans->pied': 12,
      'c1 pied->bus': 180,
      'c1 bus->pied': 12,
      'c4 bus->pied': 61,
    })
  })

  it('un cycle 4 domicilié au Dillendapp marche jusqu’à son école une fois le campus ouvert', () => {
    const avant = contexte(enfant('c4'), DIKRECHERSTROOSS, AVANT_CAMPUS)
    const apres = contexte(enfant('c4'), DIKRECHERSTROOSS, APRES_CAMPUS)
    expect(avant.marcheDirecte).toBe(false)
    expect(apres.marcheDirecte).toBe(true)
    expect(apres.arretEcole.id).toBe('beckerich-ecole')
    expect(trajetsDuJour(apres, 'lundi').trajets).toEqual([])
  })

  it('on ne prend le bus que pour un arrêt strictement plus proche que l’école : sinon on y va à pied', () => {
    for (const date of [AVANT_CAMPUS, APRES_CAMPUS]) {
      for (const cycle of CYCLES) {
        for (const a of adresses) {
          const c = contexte(enfant(cycle), a, date)
          if (c.marcheDirecte || c.sansTransport) continue
          const proches = arretsProches(a.coord)
          const rangEcole = proches.findIndex((p) => p.arret.id === c.arretEcole.id)
          const rangChoisi = proches.findIndex((p) => p.arret.id === c.arretDomicile.id)
          expect(rangChoisi, `${cycle} ${a.libelle} ${date}`).toBeLessThan(rangEcole === -1 ? Infinity : rangEcole)
        }
      }
    }
  })

  it('combien de foyers marchent faute d’un arrêt plus proche que l’école, avant et après', () => {
    const marchent = (date: string) => {
      const bilan: Record<string, number> = {}
      for (const cycle of ['c1', 'c2', 'c3', 'c4'] as Cycle[]) {
        for (const a of adresses) {
          const c = contexte(enfant(cycle), a, date)
          if (!c.marcheDirecte) continue
          const proches = arretsProches(a.coord)
          if (proches[0].arret.id !== c.arretEcole.id) bilan[cycle] = (bilan[cycle] ?? 0) + 1
        }
      }
      return bilan
    }
    // Mesuré le 2026-12-22 : jusqu'à 13 minutes à pied pour le cycle 1 avant, 15 pour le
    // cycle 4 après. La règle vaut aussi avant le campus : c'est assumé, et écrit au plan.
    expect({ avant: marchent(AVANT_CAMPUS), apres: marchent(APRES_CAMPUS) }).toEqual({
      avant: { c1: 107, c4: 63 },
      apres: { c1: 10, c4: 124 },
    })
  })

  it('aucun trajet proposé ne repose sur une heure que le plan du campus ne publie pas', () => {
    // L'« Aller Bus 3 » n'a d'heure qu'à Huttange : le moteur lui préfère toute course
    // chiffrée. Si un jour il en retient une sans heure, l'écran « Aujourd'hui » la garde
    // et l'annonce (aujourdhui.test.ts) — mais il faut alors relire ce que voit le parent.
    const sansHeure: string[] = []
    for (const a of adresses) {
      for (const cycle of ['c1', 'c2', 'c3', 'c4'] as Cycle[]) {
        const e = enfant(cycle, {
          repas: semaine<RepasMidi>('dillendapp'),
          periscolaireMidi: true,
          periscolaireHorsMidi: true,
        })
        const ctx = contexte(e, a, APRES_CAMPUS)
        for (const j of JOURS) {
          for (const t of trajetsDuJour(ctx, j).trajets) {
            if (t.concerneParent && heureUtile(t) === null) sansHeure.push(`${a.libelle} ${cycle} ${j} ${t.type}`)
          }
        }
      }
    }
    expect(sansHeure).toEqual([])
  })

  it('un arrêt plus loin de plus de 5 minutes ne vient que d’un arrêt retiré du plan', () => {
    const desservis = new Set(
      planAu(APRES_CAMPUS).lignes.flatMap((l) => l.services.flatMap((s) => s.arrets.map((a) => a.arret))),
    )
    for (const [cycle, lignes] of parCycle) {
      for (const l of lignes) {
        if (mode(l.avant) !== 'bus' || mode(l.apres) !== 'bus') continue
        if (l.apres.temps - l.avant.temps <= 5) continue
        expect(desservis.has(l.avant.arretDomicile.id), `${cycle} ${l.a.libelle}`).toBe(false)
      }
    }
  })
})

describe('la bascule ne change rien en silence', () => {
  const JOURS_ECOLE: Jour[] = ['lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi']
  const empreinte = (j: JourneeEnfant, c: ReturnType<typeof contexte>) =>
    [
      c.marcheDirecte ? 'pied' : c.sansTransport ? 'sans' : 'bus',
      ...j.trajets.map((t) => `${t.type}:${t.depart.arret.id}>${t.arrivee.arret.id}`),
      ...j.manquants.map((m) => `manque:${m}`),
    ]
      .sort()
      .join('|')
  const signale = (j: JourneeEnfant) => j.incertitudes.includes('changement-campus')
  const jourDe = (cycle: Cycle, a: Adresse, date: string, jour: Jour, e = enfant(cycle)) => {
    const c = contexte(e, a, date)
    return { c, j: trajetsDuJour(c, jour) }
  }

  it('toute journée dont le mode ou l’arrêt change le 4 janvier porte l’avis, et elle seule', () => {
    const bilan: Record<string, { changees: number; signalees: number }> = {}
    const manques: string[] = []
    const enTrop: string[] = []
    for (const cycle of CYCLES) {
      for (const a of TOUTES_LES_ADRESSES) {
        for (const jour of JOURS_ECOLE) {
          const avant = jourDe(cycle, a, AVANT_CAMPUS, jour)
          const apres = jourDe(cycle, a, APRES_CAMPUS, jour)
          const change = empreinte(avant.j, avant.c) !== empreinte(apres.j, apres.c)
          const b = (bilan[cycle] ??= { changees: 0, signalees: 0 })
          if (change) b.changees++
          if (signale(apres.j)) b.signalees++
          if (change && !signale(apres.j)) manques.push(`${cycle} ${a.libelle} ${jour}`)
          if (!change && signale(apres.j)) enTrop.push(`${cycle} ${a.libelle} ${jour}`)
          expect(signale(avant.j), 'la veille ne porte pas l’avis').toBe(false)
        }
      }
    }
    expect({ manques: manques.slice(0, 5), enTrop: enTrop.slice(0, 5) }).toEqual({ manques: [], enTrop: [] })
    // Mesuré le 2026-12-22, sur 1159 adresses x 5 jours : tout le cycle 1 change d'école, donc
    // chaque jour est signalé ; le cycle 3 ne l'est que là où son arrêt de descente a bougé.
    const signalees = Object.fromEntries(Object.entries(bilan).map(([c, b]) => [c, b.signalees]))
    expect(signalees).toEqual({ precoce: 725, c1: 5795, c2: 775, c3: 410, c4: 825 })
    expect(Object.values(bilan).every((b) => b.changees === b.signalees)).toBe(true)
  })

  it('un cycle 4 qui marche désormais au lieu de prendre le Dillendapp est prévenu, chaque jour', () => {
    for (const jour of JOURS_ECOLE) {
      const { j } = jourDe('c4', DIKRECHERSTROOSS, APRES_CAMPUS, jour)
      expect(signale(j), jour).toBe(true)
    }
  })

  it('un cycle 1 d’Am Kiem, qui va désormais à pied au campus, est prévenu même sans trajet', () => {
    const { c, j } = jourDe('c1', AM_KIEM, APRES_CAMPUS, 'lundi')
    expect(c.marcheDirecte).toBe(true)
    expect(j.trajets).toEqual([])
    expect(signale(j)).toBe(true)
  })

  it('un cycle 1 qui prenait déjà le bus et le prend toujours au même arrêt n’est pas prévenu', () => {
    const e = enfant('c3')
    for (const jour of JOURS_ECOLE) {
      expect(signale(jourDe('c3', KIERCHEWEE, APRES_CAMPUS, jour, e).j), jour).toBe(false)
    }
  })

  it('l’avis vaut jusqu’au 31 janvier, pas au-delà', () => {
    const avis = (date: string) => signale(jourDe('c1', AM_KIEM, date, 'lundi').j)
    expect(avis('2027-01-04')).toBe(true)
    expect(avis('2027-01-29')).toBe(true)
    expect(avis('2027-02-01')).toBe(false)
  })

  it('le plan du campus déclare la bascule et l’ouverture sous réserve', () => {
    const ids = planAu(APRES_CAMPUS).incertitudes.map((i) => i.id)
    expect(ids).toContain('changement-campus')
    expect(ids).toContain('campus-ouverture-sous-reserve')
  })
})

describe('une heure de présence au Dillendapp hors des limites du jour', () => {
  const horsLimites = (e: Enfant, jour: Jour = 'lundi', a: Adresse = KIERCHEWEE, date = APRES_CAMPUS) =>
    trajetsDuJour(contexte(e, a, date), jour)

  it('est signalée, sans navette ni recalcul, et la valeur saisie reste intacte', () => {
    const c2 = enSea('c2', '07:36')
    expect(horsLimites(c2).horsLimites).toBeUndefined()
    expect(horsLimites(c2).trajets.some((t) => t.type === 'navette-dillendapp-matin')).toBe(true)

    for (const heure of ['07:37', '07:40', '07:45']) {
      const e = enSea('c2', heure)
      const j = horsLimites(e)
      expect(j.horsLimites, heure).toEqual([{ moment: 'matin', heure, limite: '07:36' }])
      expect(j.trajets.some((t) => t.type === 'navette-dillendapp-matin'), heure).toBe(false)
      expect(e.dillendappDepuis?.lundi, heure).toBe(heure)
    }
  })

  it('le cycle 4 a une limite plus tardive, parce que sa dernière course part plus tard', () => {
    expect(horsLimites(enSea('c4', '07:41'), 'lundi', KIERCHEWEE).horsLimites).toBeUndefined()
    expect(horsLimites(enSea('c4', '07:45'), 'lundi', KIERCHEWEE).horsLimites).toEqual([
      { moment: 'matin', heure: '07:45', limite: '07:41' },
    ])
  })

  it('laisse toujours la marge de 5 minutes avant le bus, à chaque minute saisie', () => {
    const marge = maisonRelaisAu(APRES_CAMPUS).horaires.margeAvantBusMinutes
    const enMinutes = (h: string) => Number(h.slice(0, 2)) * 60 + Number(h.slice(3))
    let dansLaBorne = 0
    for (let m = 7 * 60; m <= 8 * 60; m++) {
      const heure = `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`
      const j = horsLimites(enSea('c2', heure))
      const navette = j.trajets.find((t) => t.type === 'navette-dillendapp-matin')
      if (j.horsLimites?.some((h) => h.moment === 'matin')) {
        expect(navette, heure).toBeUndefined()
        continue
      }
      if (!navette) continue
      dansLaBorne++
      expect(enMinutes(navette.depart.heure!), heure).toBeGreaterThanOrEqual(enMinutes(heure) + marge)
    }
    expect(dansLaBorne).toBeGreaterThan(0)
  })

  it('une heure de sortie trop tôt le soir est signalée avec le premier retour possible', () => {
    const j = horsLimites(enSea('c2', null, '16:00'))
    expect(j.horsLimites).toEqual([{ moment: 'soir', heure: '16:00', limite: '16:27' }])
    expect(j.trajets.some((t) => t.type === 'retour-soir-dillendapp')).toBe(false)
    expect(j.recuperation).toBeUndefined()
    expect(horsLimites(enSea('c2', null, '16:27')).horsLimites).toBeUndefined()
  })

  it('les bornes du jour lisent le plan de la date : le cycle 2 perd sa course de 07:47 au campus', () => {
    const borne = (date: string) => bornesDillendapp(contexte(enSea('c2', null), KIERCHEWEE, date), 'lundi')
    expect(borne(AVANT_CAMPUS).depuis!.max).toBe('07:47')
    expect(borne(APRES_CAMPUS).depuis!.max).toBe('07:36')
  })
})

describe('les heures de cours et les jours de classe suivent la date', () => {
  const deuxPlans = () => {
    const ancien = structuredClone(planAu(AVANT_CAMPUS))
    const nouveau = structuredClone(planAu(APRES_CAMPUS))
    ancien.horairesEcole.parCycle.c1.matin.debut = '09:01'
    nouveau.horairesEcole.parCycle.c1.matin.debut = '09:02'
    ancien.horairesEcole.jours.apresMidi = ['lundi']
    nouveau.horairesEcole.jours.apresMidi = ['mardi']
    remplacerPlan(ancien)
    remplacerPlan(nouveau)
  }

  it('horairesDuCycle lit le plan en vigueur à la date demandée', () => {
    deuxPlans()
    expect(horairesDuCycle('c1', AVANT_CAMPUS).matin.debut).toBe('09:01')
    expect(horairesDuCycle('c1', APRES_CAMPUS).matin.debut).toBe('09:02')
  })

  it('coursApresMidi lit les jours du plan en vigueur à la date demandée', () => {
    deuxPlans()
    expect(coursApresMidi('lundi', AVANT_CAMPUS)).toBe(true)
    expect(coursApresMidi('lundi', APRES_CAMPUS)).toBe(false)
    expect(coursApresMidi('mardi', APRES_CAMPUS)).toBe(true)
  })
})

describe('une date que aucun plan ne couvre', () => {
  it('planCouvre borne la validité de chaque plan', () => {
    expect(planCouvre('2025-09-14')).toBe(false)
    expect(planCouvre('2025-09-15')).toBe(true)
    expect(planCouvre('2026-12-18')).toBe(true)
    expect(planCouvre('2026-12-19')).toBe(false)
    expect(planCouvre('2027-01-04')).toBe(true)
    expect(planCouvre('2027-07-15')).toBe(true)
    expect(planCouvre('2027-07-16')).toBe(false)
  })

  it('un jour d’école hors de tout plan porte l’avis, un jour couvert non', () => {
    const court = structuredClone(planAu(APRES_CAMPUS))
    court.valideAu = '2027-02-26'
    remplacerPlan(court)
    expect(etatDuJour(depuisIso('2027-03-01')).ecole).toBe(true)
    const hors = trajetsDuJour(contexte(enfant('c3'), KIERCHEWEE, '2027-03-01'), 'lundi')
    expect(hors.incertitudes).toContain('plan-hors-validite')
    const couvert = trajetsDuJour(contexte(enfant('c3'), KIERCHEWEE, '2027-02-22'), 'lundi')
    expect(couvert.incertitudes).not.toContain('plan-hors-validite')
  })
})
