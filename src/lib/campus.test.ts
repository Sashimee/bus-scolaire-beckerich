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
  appliquerCorrectionsArrets,
  arrets,
  arretEcoleDuCycle,
  basculeASignaler,
  horairesDuCycle,
  maisonRelaisAu,
  planAu,
  planCouvre,
  remplacerPlan,
  repartitionAu,
  repartitionsPendant,
  restaurerPlansEmbarques,
  siteDuCycle,
  vacances,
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
  ajusterDillendapp,
  arretsProches,
  aucunBus,
  bornesDillendapp,
  contexteAu,
  contexteEnfant,
  coursApresMidi,
  enMinutes,
  semaineEnfant,
  trajetsDuJour,
} from './plan'
import { changementDeLaSemaine } from './affichage'
import { heureUtile } from './aujourdhui'
import { borneMatin } from './moments'
import { decoderFoyer, encoderFoyer } from './partage'
import { chargerFoyer, enregistrerFoyer } from './stockage'
import { JOURS } from './types'
import type { Adresse, Cycle, Enfant, Jour, JourneeEnfant, RepasMidi, UsageBus } from './types'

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

afterEach(() => {
  restaurerPlansEmbarques()
  appliquerCorrectionsArrets([])
})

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

  it('les modes changent en nombre connu, et un cycle 2 ou 3 ne gagne jamais la marche', () => {
    const bilan: Record<string, number> = {}
    for (const cycle of CYCLES) {
      for (const l of parCycle.get(cycle)!) {
        if (mode(l.avant) === mode(l.apres)) continue
        const k = `${cycle} ${mode(l.avant)}->${mode(l.apres)}`
        bilan[k] = (bilan[k] ?? 0) + 1
      }
    }
    expect(Object.keys(bilan).filter((k) => /^c[23] .*->pied$/.test(k))).toEqual([])
    // Mesuré le 2026-12-22 sous la règle bornée à 10 minutes. Les 8 cycles 2 de
    // Dikrecherstrooss (11 minutes de l'école de Noerdange) prennent le bus au lieu de marcher.
    expect(bilan).toEqual({
      'precoce pied->sans': 70,
      'precoce sans->pied': 11,
      'c1 pied->bus': 73,
      'c1 bus->pied': 11,
      'c2 pied->bus': 8,
      'c4 bus->pied': 122,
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

  it('au campus, on ne prend le bus que pour un arrêt plus proche que l’école, ou quand l’école est trop loin à pied', () => {
    const max = planAu(APRES_CAMPUS).marche!.ecoleAPiedMaxMinutes
    for (const cycle of CYCLES) {
      for (const a of adresses) {
        const c = contexte(enfant(cycle), a, APRES_CAMPUS)
        const proches = arretsProches(a.coord)
        const rangEcole = proches.findIndex((p) => p.arret.id === c.arretEcole.id)
        if (c.marcheDirecte) {
          expect(proches[rangEcole].temps, `${cycle} ${a.libelle} à pied`).toBeLessThanOrEqual(max)
          continue
        }
        if (c.sansTransport) continue
        const rangChoisi = proches.findIndex((p) => p.arret.id === c.arretDomicile.id)
        if (rangEcole !== -1 && rangEcole < rangChoisi) {
          expect(c.ecoleTropLoinAPied, `${cycle} ${a.libelle}`).toBe(proches[rangEcole].temps)
          expect(c.ecoleTropLoinAPied, `${cycle} ${a.libelle}`).toBeGreaterThan(max)
        } else {
          expect(c.ecoleTropLoinAPied, `${cycle} ${a.libelle}`).toBeNull()
        }
      }
    }
  })

  it('avant le campus, la règle d’origine tient : à pied seulement si l’école est l’arrêt le plus proche', () => {
    for (const date of ['2026-10-05', AVANT_CAMPUS]) {
      for (const cycle of CYCLES) {
        for (const a of adresses) {
          const c = contexte(enfant(cycle), a, date)
          const regleOrigine = arretsProches(a.coord)[0].arret.id === c.arretEcole.id
          expect(c.marcheDirecte, `${cycle} ${a.libelle} ${date}`).toBe(regleOrigine)
          expect(c.ecoleTropLoinAPied, `${cycle} ${a.libelle} ${date}`).toBeNull()
        }
      }
    }
  })

  it('combien de foyers marchent faute d’un arrêt plus proche que l’école, et jamais plus de T minutes', () => {
    const max = planAu(APRES_CAMPUS).marche!.ecoleAPiedMaxMinutes
    const bilan: Record<string, number> = {}
    let pire = 0
    for (const cycle of ['c1', 'c2', 'c3', 'c4'] as Cycle[]) {
      for (const a of adresses) {
        const c = contexte(enfant(cycle), a, APRES_CAMPUS)
        if (!c.marcheDirecte) continue
        pire = Math.max(pire, c.temps)
        if (arretsProches(a.coord)[0].arret.id !== c.arretEcole.id) bilan[cycle] = (bilan[cycle] ?? 0) + 1
      }
    }
    expect(pire).toBeLessThanOrEqual(max)
    expect({ bilan, pire }).toEqual({ bilan: { c1: 10, c4: 122 }, pire: 10 })
  })

  it('« 1, Leitrengerhaff » en cycle 1 garde son bus au campus : l’école est trop loin à pied', () => {
    const a = adresses.find((x) => x.libelle === '1, Leitrengerhaff')!
    const c = contexte(enfant('c1'), a, APRES_CAMPUS)
    expect(c.marcheDirecte).toBe(false)
    expect(c.ecoleTropLoinAPied).toBeGreaterThan(planAu(APRES_CAMPUS).marche!.ecoleAPiedMaxMinutes)
    expect(trajetsDuJour(c, 'lundi').trajets.length).toBeGreaterThan(0)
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
  const signale = (j: JourneeEnfant) => j.changement !== undefined
  const jourDe = (cycle: Cycle, a: Adresse, date: string, jour: Jour, e = enfant(cycle)) => {
    const c = contexte(e, a, date)
    return { c, j: trajetsDuJour(c, jour) }
  }
  const jourDuContexte = (c: ReturnType<typeof contexte>, jour: Jour) => ({ c, j: trajetsDuJour(c, jour) })

  // Un balayage exhaustif exprès : 1159 adresses x 5 cycles x 5 jours, chacun calculé de
  // part et d'autre de la bascule. Le délai de 5 s par défaut mesure un test, pas ce
  // balayage ; il ne cache pas un moteur lent (le contexte d'un jour est mémorisé).
  it('toute journée dont le mode ou l’arrêt change le 4 janvier porte l’avis, et seule une heure déplacée l’ajoute', { timeout: 60_000 }, () => {
    const bilan: Record<string, { changees: number; signalees: number }> = {}
    const manques: string[] = []
    const enTrop: string[] = []
    for (const cycle of CYCLES) {
      const e = enfant(cycle)
      for (const a of TOUTES_LES_ADRESSES) {
        const ctxAvant = contexte(e, a, AVANT_CAMPUS)
        const ctxApres = contexte(e, a, APRES_CAMPUS)
        for (const jour of JOURS_ECOLE) {
          const avant = jourDuContexte(ctxAvant, jour)
          const apres = jourDuContexte(ctxApres, jour)
          const change = empreinte(avant.j, avant.c) !== empreinte(apres.j, apres.c)
          const b = (bilan[cycle] ??= { changees: 0, signalees: 0 })
          if (change) b.changees++
          if (signale(apres.j)) b.signalees++
          if (change && !signale(apres.j)) manques.push(`${cycle} ${a.libelle} ${jour}`)
          const heureSeule = apres.j.changement?.trajets.every(
            (t) => t.avant && t.apres && t.avant.arret.id === t.apres.arret.id,
          )
          if (!change && signale(apres.j) && !heureSeule) enTrop.push(`${cycle} ${a.libelle} ${jour}`)
        }
      }
    }
    expect({ manques: manques.slice(0, 5), enTrop: enTrop.slice(0, 5) }).toEqual({ manques: [], enTrop: [] })
    // Mesuré le 2026-12-22, sur 1159 adresses x 5 jours : tout le cycle 1 change d'école, donc
    // chaque jour est signalé, comme le précoce (l'école change aussi) ; les cycles 2 à 4 ne le sont que là où l'arrêt, le mode ou une heure d'au moins 5 minutes a bougé.
    const signalees = Object.fromEntries(Object.entries(bilan).map(([c, b]) => [c, b.signalees]))
    expect(signalees).toEqual({ precoce: 5795, c1: 5795, c2: 1430, c3: 2065, c4: 1930 })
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

  it('l’avis court dès 14 jours avant la bascule, pas avant', () => {
    const avis = (date: string) => signale(jourDe('c1', AM_KIEM, date, 'lundi').j)
    expect(avis('2026-12-20')).toBe(false)
    expect(avis('2026-12-21')).toBe(true)
    expect(avis('2027-01-03')).toBe(true)
  })

  it('le plan du campus déclare la marche bornée et l’ouverture sous réserve', () => {
    const ids = planAu(APRES_CAMPUS).incertitudes.map((i) => i.id)
    expect(ids).toContain('marche-a-pied-limite')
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

describe('l’avis de bascule suit aussi les heures, et se dit avant la date', () => {
  const HUTTANGE: Adresse = { libelle: 'Huttange', localite: 'Huttange', coord: [49.7355, 5.898] }
  const changement = (cycle: Cycle, a: Adresse, date: string, jour: Jour = 'lundi') =>
    trajetsDuJour(contexte(enfant(cycle), a, date), jour).changement

  it('un cycle 2 d’Huttange qui part 30 minutes plus tôt est prévenu, à arrêt identique', () => {
    const c = changement('c2', HUTTANGE, APRES_CAMPUS)!
    const aller = c.trajets.find((t) => t.type === 'aller-matin')!
    expect(aller.avant!.arret.id).toBe(aller.apres!.arret.id)
    expect({ avant: aller.avant!.heure, apres: aller.apres!.heure }).toEqual({ avant: '07:55', apres: '07:25' })
  })

  it('un trajet qui garde son arrêt n’est signalé que si son heure bouge d’au moins la marge', { timeout: 60_000 }, () => {
    const marge = maisonRelaisAu(APRES_CAMPUS).horaires.margeAvantBusMinutes
    expect(marge).toBe(5)
    for (const cycle of CYCLES) {
      const e = enfant(cycle)
      for (const a of TOUTES_LES_ADRESSES) {
        const c = contexte(e, a, APRES_CAMPUS)
        for (const jour of JOURS) {
          for (const t of trajetsDuJour(c, jour).changement?.trajets ?? []) {
            if (!t.avant || !t.apres) continue
            const memeArrets = t.avant.arret.id === t.apres.arret.id
            if (!memeArrets || !t.avant.heure || !t.apres.heure) continue
            const ecart = Math.abs(enMinutes(t.avant.heure)! - enMinutes(t.apres.heure)!)
            expect(ecart, `${cycle} ${a.libelle} ${jour}`).toBeGreaterThanOrEqual(marge)
          }
        }
      }
    }
  })

  it('l’ouverture sous réserve se lit sur une journée changée, avant comme après la bascule', () => {
    for (const date of ['2026-12-28', AVANT_CAMPUS, APRES_CAMPUS]) {
      const j = trajetsDuJour(contexte(enfant('c1'), AM_KIEM, date), 'lundi')
      expect(j.changement, date).toBeDefined()
      expect(j.incertitudes, date).toContain('campus-ouverture-sous-reserve')
    }
  })

  it('le même avis se lit à l’identique avant et après la bascule', () => {
    const avant = trajetsDuJour(contexte(enfant('c1'), AM_KIEM, AVANT_CAMPUS), 'lundi').changement
    const apres = trajetsDuJour(contexte(enfant('c1'), AM_KIEM, APRES_CAMPUS), 'lundi').changement
    expect(avant).toEqual(apres)
  })

  it('la fenêtre déclarée se borne : ni avant 14 jours, ni après le 31 janvier', () => {
    expect(basculeASignaler('2026-12-20')).toBeNull()
    expect(basculeASignaler('2026-12-21')).toMatchObject({ du: '2027-01-04', jusquau: '2027-01-31' })
    expect(basculeASignaler('2027-01-31')).not.toBeNull()
    expect(basculeASignaler('2027-02-01')).toBeNull()
  })
})

describe('une heure hors des limites ne fait jamais calculer le trajet qu’elle gouverne', () => {
  const journee = (e: Enfant, jour: Jour) => trajetsDuJour(contexte(e, KIERCHEWEE, APRES_CAMPUS), jour)

  it('un soir trop tôt : ni retour du soir, ni récupération, ni retour manquant, quel que soit le jour', () => {
    for (const jour of JOURS) {
      const j = journee(enSea('c2', null, '05:00'), jour)
      if (!j.horsLimites?.some((h) => h.moment === 'soir')) continue
      expect(j.trajets.some((t) => t.type === 'retour-soir' || t.type === 'retour-soir-dillendapp'), jour).toBe(false)
      expect(j.recuperation, jour).toBeUndefined()
      expect(j.manquants, jour).not.toContain('retour-soir')
    }
  })

  it('au moins un jour de la semaine est effectivement hors limites le soir', () => {
    const nb = JOURS.filter((jour) =>
      journee(enSea('c2', null, '05:00'), jour).horsLimites?.some((h) => h.moment === 'soir'),
    ).length
    expect(nb).toBeGreaterThan(0)
  })

  it('la valeur saisie reste telle quelle dans le stockage local et dans un lien de partage', () => {
    const e = enSea('c4', '07:45')
    const foyer = { adresse: KIERCHEWEE, enfants: [e] }
    enregistrerFoyer(foyer)
    expect(semaineEnfant(contexte(e, KIERCHEWEE, APRES_CAMPUS)).some((j) => j.horsLimites?.length)).toBe(true)
    expect(chargerFoyer().enfants[0].dillendappDepuis?.lundi).toBe('07:45')
    expect(decoderFoyer(encoderFoyer(foyer))!.enfants[0].dillendappDepuis?.lundi).toBe('07:45')
    localStorage.clear()
  })
})

describe('l’école trop loin pour la marche se dit, avec ses minutes, jour par jour', () => {
  const trouver = (libelle: string) => TOUTES_LES_ADRESSES.find((x) => x.libelle === libelle)!
  const LEITRENGERHAFF = trouver('1, Leitrengerhaff')
  const TONTELERWEE = trouver('1, Tontelerwee')

  it('« 1, Leitrengerhaff » en cycle 1, le 2027-01-05 : 28 minutes pour une limite de 10', () => {
    const j = trajetsDuJour(contexte(enfant('c1'), LEITRENGERHAFF, '2027-01-05'), 'lundi')
    expect(j.ecoleTropLoinAPied).toEqual({ minutes: 28, max: 10 })
    expect(j.incertitudes).toContain('marche-a-pied-limite')
  })

  it('rien de tel avant le campus : l’ancien plan ne borne pas la marche', () => {
    const j = trajetsDuJour(contexte(enfant('c1'), LEITRENGERHAFF, '2026-10-05'), 'lundi')
    expect(j.ecoleTropLoinAPied).toBeUndefined()
    expect(j.incertitudes).not.toContain('marche-a-pied-limite')
  })

  it('se calcule depuis l’adresse du jour : chez la nounou le mardi, pas depuis le domicile', () => {
    const e = enfant('c1', { adresses: { mardi: { matin: TONTELERWEE } } })
    const c = contexte(e, LEITRENGERHAFF, '2027-01-05')
    const chezLaNounou = trajetsDuJour(contexte(enfant('c1'), TONTELERWEE, '2027-01-05'), 'mardi')
    expect(trajetsDuJour(c, 'lundi').ecoleTropLoinAPied).toEqual({ minutes: 28, max: 10 })
    expect(trajetsDuJour(c, 'mardi').ecoleTropLoinAPied).toEqual(chezLaNounou.ecoleTropLoinAPied)
    expect(trajetsDuJour(c, 'mardi').ecoleTropLoinAPied?.minutes).not.toBe(28)
  })
})

describe('l’avis dit le côté famille du trajet, et se juge sur le jour où l’on consulte', () => {
  const HUTTANGE: Adresse = { libelle: 'Huttange', localite: 'Huttange', coord: [49.7355, 5.898] }

  it('un retour se compare à l’heure d’arrivée à l’arrêt de la famille, pas à celle du départ', () => {
    const e = enfant('c2')
    const avant = trajetsDuJour(contexte(e, HUTTANGE, AVANT_CAMPUS), 'lundi')
    const apres = trajetsDuJour(contexte(e, HUTTANGE, APRES_CAMPUS), 'lundi')
    const retour = trajetsDuJour(contexte(e, HUTTANGE, APRES_CAMPUS), 'lundi').changement!.trajets.find(
      (t) => t.type === 'retour-midi',
    )!
    expect(retour.cote).toBe('arrivee')
    expect(retour.avant!.heure).toBe(avant.trajets.find((t) => t.type === 'retour-midi')!.arrivee.heure)
    expect(retour.apres!.heure).toBe(apres.trajets.find((t) => t.type === 'retour-midi')!.arrivee.heure)
    expect({ avant: retour.avant!.heure, apres: retour.apres!.heure }).toEqual({ avant: '12:29', apres: '12:36' })
  })

  it('un aller se compare à l’heure de départ de l’arrêt de la famille', () => {
    const aller = trajetsDuJour(contexte(enfant('c2'), HUTTANGE, APRES_CAMPUS), 'lundi').changement!.trajets.find(
      (t) => t.type === 'aller-matin',
    )!
    expect(aller.cote).toBe('depart')
  })

  it('l’avis dit jusqu’à quel jour l’ancien plan court', () => {
    const c = trajetsDuJour(contexte(enfant('c2'), HUTTANGE, APRES_CAMPUS), 'lundi').changement!
    expect(c.avantJusquau).toBe(planAu(AVANT_CAMPUS).valideAu)
  })

  it('la fenêtre se juge sur le jour de consultation, non sur la semaine affichée', () => {
    const lundi = (date: string) => semaineEnfant(contexte(enfant('c1'), AM_KIEM, date))[0].changement
    expect(lundi('2026-12-20'), 'la veille de la fenêtre, une semaine qui la dépasse').toBeUndefined()
    expect(lundi('2026-12-21')).toBeDefined()
    expect(lundi('2027-01-30'), 'le samedi, pour une semaine qui commence après la fenêtre').toBeDefined()
    expect(lundi('2027-02-01')).toBeUndefined()
  })
})

describe('les limites d’une heure saisie sont celles de la semaine affichée', () => {
  const e = enSea('c4', '07:45')
  const limiteDuCampus = bornesDillendapp(contexte(e, KIERCHEWEE, APRES_CAMPUS), 'lundi').depuis!.max

  it('le samedi 2027-01-02, le sélecteur propose les heures de la semaine du campus', () => {
    expect(limiteDuCampus).toBe('07:41')
    expect(borneMatin(contexte(e, KIERCHEWEE, '2027-01-02'), 'lundi')!.max).toBe(limiteDuCampus)
    expect(borneMatin(contexte(e, KIERCHEWEE, '2026-10-05'), 'lundi')!.max).not.toBe(limiteDuCampus)
  })

  it('en semaine de vacances, ce sont les limites de la prochaine semaine d’école', () => {
    const vacances = '2026-12-22'
    expect(etatDuJour(depuisIso(vacances)).ecole).toBe(false)
    expect(borneMatin(contexte(e, KIERCHEWEE, vacances), 'lundi')!.max).toBe('07:41')
    expect(ajusterDillendapp(e, KIERCHEWEE, vacances).dillendappDepuis!.lundi).toBe('07:41')
  })

  it('ajusterDillendapp ramène l’heure dans les limites de cette même semaine', () => {
    expect(ajusterDillendapp(e, KIERCHEWEE, '2027-01-02').dillendappDepuis!.lundi).toBe(limiteDuCampus)
    expect(ajusterDillendapp(e, KIERCHEWEE, '2026-10-05').dillendappDepuis!.lundi).not.toBe(limiteDuCampus)
  })
})

describe('l’avis ne garde pas un arrêt que la commune a corrigé depuis', () => {
  const HUTTANGE: Adresse = { libelle: 'Huttange', localite: 'Huttange', coord: [49.7355, 5.898] }
  const CORRECTION = [{ arret: 'huttange', coord: [49.8, 6.1] as [number, number] }]
  const avis = (e: Enfant, a: Adresse) => trajetsDuJour(contexte(e, a, APRES_CAMPUS), 'lundi').changement

  it('le même enfant et la même adresse, relus après une correction de position', () => {
    const e = enfant('c2')
    expect(avis(e, HUTTANGE)!.trajets[0].avant!.arret.id).toBe('huttange')

    appliquerCorrectionsArrets(CORRECTION)
    expect(contexte(e, HUTTANGE, AVANT_CAMPUS).arretDomicile.id).toBe('beckerich-fraiheetsbam')
    expect(avis(e, HUTTANGE)).toBeUndefined()

    appliquerCorrectionsArrets([])
    expect(avis(e, HUTTANGE)!.trajets[0].avant!.arret.id).toBe('huttange')
  })
})

describe('l’avis de la semaine dit les jours quand un trajet change autrement selon eux', () => {
  const TONTELERWEE = TOUTES_LES_ADRESSES.find((x) => x.libelle === '1, Tontelerwee')!
  const DIKRECHERSTROOSS = TOUTES_LES_ADRESSES.find((x) => x.libelle === '45, Dikrecherstrooss')!
  const avisDeLaSemaine = (e: Enfant, a: Adresse) =>
    changementDeLaSemaine(semaineEnfant(contexte(e, a, APRES_CAMPUS)))!

  it('« 1, Tontelerwee » en cycle 1 : le retour de midi est à 12:05 deux jours et à 12:39 les trois autres', () => {
    const midis = avisDeLaSemaine(enfant('c1'), TONTELERWEE).trajets.filter((t) => t.type === 'retour-midi')
    const parHeure = Object.fromEntries(midis.map((t) => [t.apres!.heure, t.jours]))
    expect(parHeure).toEqual({ '12:39': ['lundi', 'mercredi', 'vendredi'], '12:05': ['mardi', 'jeudi'] })
  })

  it('un trajet identique tous les jours ne porte pas de jours', () => {
    const trajets = avisDeLaSemaine(enfant('c1'), TONTELERWEE).trajets.filter((t) => t.type === 'aller-matin')
    expect(trajets).toHaveLength(1)
    expect(trajets[0].jours).toBeUndefined()
  })

  it('« 45, Dikrecherstrooss » en cycle 2 au Dillendapp : l’avis nomme le retour du soir à assurer', () => {
    const e = enfant('c2', { repas: semaine<RepasMidi>('dillendapp'), periscolaireMidi: true, periscolaireHorsMidi: true })
    const avis = avisDeLaSemaine(e, DIKRECHERSTROOSS)
    expect(avis.manquants).toEqual([{ type: 'retour-soir', jours: ['mardi', 'jeudi'] }])
    const soir = avis.trajets.find((t) => t.type === 'retour-soir')!
    expect(soir.jours).toEqual(['lundi', 'mercredi', 'vendredi'])
    expect(avis.trajets.find((t) => t.type === 'aller-matin')!.jours).toBeUndefined()
  })

  it('les variantes d’un même trajet restent côte à côte, dans l’ordre des types', () => {
    const types = avisDeLaSemaine(enfant('c1'), TONTELERWEE).trajets.map((t) => t.type)
    expect(types).toEqual(['aller-matin', 'retour-midi', 'retour-midi', 'aller-apres-midi', 'retour-soir'])
  })

  it('un retour déjà manquant avant la bascule et toujours manquant après n’est pas annoncé', () => {
    const e = enfant('c2', { repas: semaine<RepasMidi>('dillendapp'), periscolaireMidi: true, periscolaireHorsMidi: true })
    const avant = trajetsDuJour(contexte(e, TONTELERWEE, AVANT_CAMPUS), 'mardi')
    const apres = trajetsDuJour(contexte(e, TONTELERWEE, APRES_CAMPUS), 'mardi')
    expect(avant.manquants).toContain('retour-soir')
    expect(apres.manquants).toContain('retour-soir')
    expect(apres.changement?.manquants ?? []).toEqual([])
    expect(avisDeLaSemaine(e, TONTELERWEE).manquants).toEqual([])
  })
})

describe('l’avis du campus ne dépend pas de la semaine consultée', () => {
  const TONTELERWEE = TOUTES_LES_ADRESSES.find((x) => x.libelle === '1, Tontelerwee')!
  const sansBusLeMercredi = { ...enSea('c4', null), bus: semaine<UsageBus>('aller-retour', { mercredi: 'aucun' }) }
  const avisAu = (date: string) =>
    changementDeLaSemaine(semaineEnfant(contexte(sansBusLeMercredi, TONTELERWEE, date)))

  it('« 1, Tontelerwee », C4, SEA, pas de bus le mercredi : même avis le 2026-12-21, le 2027-01-02 et le 2027-01-04', () => {
    const [veille, samedi, jour] = ['2026-12-21', '2027-01-02', '2027-01-04'].map(avisAu)
    expect(veille).toBeDefined()
    expect(samedi).toEqual(veille)
    expect(jour).toEqual(veille)
  })
})

describe('jourDEcoleDuCampus : un jour de cours du plan du campus, quel que soit le bus', () => {
  const TONTELERWEE = TOUTES_LES_ADRESSES.find((x) => x.libelle === '1, Tontelerwee')!
  const bus = semaine<UsageBus>('aller-retour', { mercredi: 'aucun' })
  const enSeaSansBusLeMercredi = { ...enSea('c4', null), bus }
  const sansSeaSansBusLeMercredi = enfant('c4', { bus })

  const semaineAu = (e: Enfant, date: string) => semaineEnfant(contexte(e, TONTELERWEE, date))
  const valeurs = (journees: JourneeEnfant[]) => journees.map((j) => j.jourDEcoleDuCampus)
  const departs = (e: Enfant, date: string) =>
    changementDeLaSemaine(semaineAu(e, date))!.trajets.find((t) => t.type === 'aller-matin')!

  it('« 1, Tontelerwee », C4, SEA, pas de bus le mercredi : cinq jours d’école, départ lundi, mardi, jeudi, vendredi', () => {
    expect(valeurs(semaineAu(enSeaSansBusLeMercredi, APRES_CAMPUS))).toEqual([true, true, true, true, true])
    expect(departs(enSeaSansBusLeMercredi, APRES_CAMPUS).jours).toEqual(['lundi', 'mardi', 'jeudi', 'vendredi'])
  })

  it('« 1, Tontelerwee », C4 hors SEA, pas de bus le mercredi : le mercredi reste un jour d’école, le départ ne vaut pas pour lui', () => {
    expect(valeurs(semaineAu(sansSeaSansBusLeMercredi, APRES_CAMPUS))).toEqual([true, true, true, true, true])
    // Avant la règle, ce « Départ » était annoncé sans jours, donc lu comme valable aussi le mercredi.
    expect(departs(sansSeaSansBusLeMercredi, APRES_CAMPUS).jours).toEqual(['lundi', 'mardi', 'jeudi', 'vendredi'])
  })

  it('l’avis est le même qu’on consulte la semaine d’avant ou celle du campus', () => {
    expect(departs(sansSeaSansBusLeMercredi, '2026-12-21').jours).toEqual(['lundi', 'mardi', 'jeudi', 'vendredi'])
  })

  it('hors de la fenêtre de l’avis, la valeur n’est pas posée', () => {
    expect(valeurs(semaineAu(sansSeaSansBusLeMercredi, '2026-11-02'))).toEqual([
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
    ])
  })

  it('quand le campus ne dessert plus l’adresse, l’avis manque mais le jour reste un jour d’école', () => {
    // Décidé : « jour d'école » dit ce que le plan du campus prévoit pour le cycle, pas
    // ce que l'application sait calculer. Sans contexte de comparaison, aucun avis, et la
    // valeur reste posée plutôt que retombée sur « non posée ».
    const sansBus = structuredClone(planAu(APRES_CAMPUS))
    sansBus.lignes = []
    remplacerPlan(sansBus)

    const journees = semaineAu(sansSeaSansBusLeMercredi, '2026-12-21')
    expect(changementDeLaSemaine(journees)).toBeUndefined()
    expect(valeurs(journees)).toEqual([true, true, true, true, true])
  })

  it('un jour sans cours dans le plan du campus n’est pas un jour d’école, même avec des trajets', () => {
    const q = structuredClone(planAu(APRES_CAMPUS))
    q.horairesEcole.jours.matin = q.horairesEcole.jours.matin.filter((j) => j !== 'vendredi')
    q.horairesEcole.jours.apresMidi = q.horairesEcole.jours.apresMidi.filter((j) => j !== 'vendredi')
    remplacerPlan(q)

    const journees = semaineAu(sansSeaSansBusLeMercredi, APRES_CAMPUS)
    expect(trajetsDuJour(contexte(sansSeaSansBusLeMercredi, TONTELERWEE, APRES_CAMPUS), 'vendredi').trajets.length).toBeGreaterThan(0)
    expect(valeurs(journees)).toEqual([true, true, true, true, false])
  })

  it('un jour férié de la semaine compte comme un jour d’école : le départ des autres jours reste unique', () => {
    const annee = vacances.annees.find((a) => a.debut <= '2027-01-08' && '2027-01-08' <= a.fin)!
    annee.feries.push({ id: 'essai', date: '2027-01-08' })
    try {
      expect(etatDuJour(depuisIso('2027-01-08')).ecole).toBe(false)
      const e = enfant('c4')
      expect(valeurs(semaineAu(e, APRES_CAMPUS))).toEqual([true, true, true, true, true])
      expect(departs(e, APRES_CAMPUS).jours).toBeUndefined()
    } finally {
      annee.feries.pop()
    }
  })
})

describe('l’avis range les trajets dans l’ordre de la journée', () => {
  it('« 45, Dikrecherstrooss », C2, SEA le lundi et le mercredi : départ, midi, après-midi, soir', () => {
    const dikrecher = TOUTES_LES_ADRESSES.find((x) => x.libelle === '45, Dikrecherstrooss')!
    const e = enfant('c2', {
      repas: semaine<RepasMidi>('maison', { lundi: 'dillendapp', mercredi: 'dillendapp' }),
      periscolaireMidi: true,
      periscolaireHorsMidi: true,
    })
    const avis = changementDeLaSemaine(semaineEnfant(contexte(e, dikrecher, APRES_CAMPUS)))!
    expect(avis.trajets.map((t) => t.type)).toEqual([
      'aller-matin',
      'retour-midi',
      'aller-apres-midi',
      'retour-soir',
    ])
  })
})
