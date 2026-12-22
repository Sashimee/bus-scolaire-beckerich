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
import { etatDuJour } from './calendrier'
import { APRES_CAMPUS, AVANT_CAMPUS } from './dates-test'
import {
  arrets,
  arretEcoleDuCycle,
  maisonRelaisAu,
  planAu,
  remplacerPlan,
  repartitionAu,
  repartitionsPendant,
  restaurerPlansEmbarques,
  siteDuCycle,
} from './donnees'
import { FOYERS_ARRETS_RETIRES } from './fixtures-etat/arrets-retires'
import { AM_KIEM, DIKRECHERSTROOSS, HAAPTSTROOSS, KIERCHEWEE } from './fixtures-etat/adresses'
import { semaine } from './fixtures-etat/foyers'
import { aucunBus, contexteEnfant, coursApresMidi, trajetsDuJour } from './plan'
import { heureUtile } from './aujourdhui'
import { JOURS } from './types'
import type { Adresse, Cycle, Enfant, Jour, RepasMidi } from './types'

const CYCLES: Cycle[] = ['precoce', 'c1', 'c2', 'c3', 'c4']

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

describe('le cycle 1 et le précoce au campus', () => {
  it('le cycle 1 d’Hovelange arrive à l’école d’Oberpallen avant, au campus après', () => {
    const avant = arretsTouches(enfant('c1'), AM_KIEM, AVANT_CAMPUS)
    const apres = arretsTouches(enfant('c1'), AM_KIEM, APRES_CAMPUS)
    expect(avant).toContain('oberpallen-ecole')
    expect(avant).not.toContain('beckerich-campus')
    expect(apres).toContain('beckerich-campus')
    expect(apres).not.toContain('oberpallen-ecole')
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

  it('le retour 3 est réservé aux cycles 1 et 4', () => {
    for (const cycle of ['c2', 'c3'] as Cycle[]) {
      for (const jour of JOURS) expect(retour3(cycle, jour), `${cycle} ${jour}`).toEqual([])
    }
  })

  it('l’« Aller Bus 3 », réservé au SEA au-delà du campus, n’est jamais proposé à un enfant', () => {
    for (const cycle of CYCLES) {
      for (const jour of JOURS) {
        const e = enfant(cycle, { periscolaireMidi: true, periscolaireHorsMidi: true })
        const lignes = trajetsDuJour(contexte(e, KIERCHEWEE, APRES_CAMPUS), jour).trajets.map((t) => t.ligne.id)
        expect(lignes, `${cycle} ${jour}`).not.toContain('aller-3')
      }
    }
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
  interface JeuAdresses {
    rues: string[]
    localites: string[]
    adresses: [number, string, number, string, number, number][]
  }
  const jeu = brut as unknown as JeuAdresses
  const adresses: Adresse[] = jeu.adresses.map(([iRue, numero, iLoc, , lat, lon]) => ({
    libelle: `${numero}, ${jeu.rues[iRue]}`,
    localite: jeu.localites[iLoc],
    coord: [lat, lon],
  }))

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

  it('les cycles 2 à 4 gardent leur façon d’aller à l’école : aucun ne perd la marche ni ne la gagne', () => {
    for (const cycle of ['c2', 'c3', 'c4'] as Cycle[]) {
      for (const l of parCycle.get(cycle)!) {
        expect(mode(l.apres), `${cycle} ${l.a.libelle}`).toBe(mode(l.avant))
      }
    }
  })

  it('seuls le précoce et le cycle 1 changent de mode, en nombre connu', () => {
    const bilan: Record<string, number> = {}
    for (const cycle of ['precoce', 'c1'] as Cycle[]) {
      for (const l of parCycle.get(cycle)!) {
        if (mode(l.avant) === mode(l.apres)) continue
        const k = `${cycle} ${mode(l.avant)}->${mode(l.apres)}`
        bilan[k] = (bilan[k] ?? 0) + 1
      }
    }
    // Mesuré le 2026-12-22 : le cycle 1 d'Oberpallen perd l'école au bout de la rue, parce
    // que son école est désormais le campus. La répartition le dit ; ce test empêche que
    // le nombre bouge sans qu'on le lise.
    expect(bilan).toEqual({
      'precoce pied->sans': 70,
      'precoce sans->pied': 2,
      'c1 pied->bus': 73,
      'c1 bus->pied': 2,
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
