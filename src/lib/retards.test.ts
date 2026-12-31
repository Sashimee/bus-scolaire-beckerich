import { describe, expect, it } from 'vitest'
import {
  busCalcules,
  busProposes,
  choixDepuis,
  doitRenvoyer,
  heureSiRetard,
  lireSignalements,
  listeDesBus,
  peutSignaler,
  planDeReference,
  signalementDuService,
  type DemandeSignalement,
  type Signalement,
} from './retards'
import { arret } from './donnees'
import { contexteEnfant, trajetsDuJour } from './plan'
import { enfantVierge } from './stockage'
import { APRES_CAMPUS, AVANT_CAMPUS } from './dates-test'
import { JOURS, type Cycle, type Foyer, type Jour, type RepasMidi, type Trajet } from './types'

const adresse = { libelle: 'Huttange', localite: 'Huttange', coord: arret('huttange').coord }
const foyer = (...cycles: Cycle[]): Foyer => ({
  adresse,
  enfants: cycles.map((c, i) => enfantVierge(`e${i}`, 'Prénom', c)),
})
const plan = planDeReference(APRES_CAMPUS)
const toutes = <T>(v: T) => Object.fromEntries(JOURS.map((j) => [j, v])) as Record<Jour, T>

describe('la liste des bus', () => {
  it("vise le plan de la rentrée pendant les vacances qui précèdent son entrée en vigueur", () => {
    expect(planDeReference('2026-12-29').valideDu).toBe(APRES_CAMPUS)
    expect(planDeReference(AVANT_CAMPUS).valideDu).toBe(APRES_CAMPUS)
    expect(planDeReference('2026-12-18').valideDu).not.toBe(APRES_CAMPUS)
    expect(planDeReference('2030-01-01').valideDu).toBe(APRES_CAMPUS)
  })

  it('propose tous les bus du plan, avec leurs villages', () => {
    const proposes = busProposes(plan)
    expect(proposes.map((b) => b.id)).toEqual(['bus-1', 'bus-2', 'bus-3'])
    expect(proposes[0]).toMatchObject({ numero: '1' })
    expect(proposes[0].villages).toContain('Huttange')
  })

  it('suit le cycle de chaque enfant et l’adresse du domicile', () => {
    expect(busCalcules(foyer('c3'), plan)).toEqual(['bus-1', 'bus-2'])
    expect(busCalcules(foyer('c1'), plan)).toEqual(['bus-1', 'bus-2', 'bus-3'])
    expect(busCalcules(foyer('precoce'), plan)).toEqual([])
    expect(busCalcules({ ...foyer('c3'), adresse: null }, plan)).toEqual([])
  })

  it('ne dépend ni des repas, ni des jours de présence, ni des adresses d’un jour', () => {
    const base = foyer('c3')
    const regle: Foyer = {
      ...base,
      enfants: [
        {
          ...base.enfants[0],
          repas: toutes<RepasMidi>('dillendapp'),
          bus: toutes('aucun' as const),
          periscolaireHorsMidi: true,
          dillendappDepuis: toutes<string | null>('07:00'),
          dillendappJusqua: toutes<string | null>('18:00'),
          adresses: { lundi: { matin: { ...adresse, coord: arret('noerdange-gare').coord } } },
        },
      ],
    }
    expect(busCalcules(regle, plan)).toEqual(busCalcules(base, plan))
  })

  it('applique les bus cochés et décochés à la main par-dessus le calcul', () => {
    const choix = choixDepuis(['bus-1', 'bus-3'], ['bus-1', 'bus-2'])
    expect(choix).toEqual({ coches: ['bus-3'], decoches: ['bus-2'] })
    expect(listeDesBus(['bus-1', 'bus-2'], choix, plan)).toEqual(['bus-1', 'bus-3'])
    expect(listeDesBus(['bus-1'], { coches: ['bus-9'], decoches: [] }, plan)).toEqual(['bus-1'])
  })
})

describe('quand renvoyer la liste', () => {
  const envoi = { jour: '2027-01-04', plan: APRES_CAMPUS, bus: ['bus-1'] }

  it('renvoie une liste jamais envoyée, modifiée, ou sous un autre plan', () => {
    expect(doitRenvoyer(null, envoi)).toBe(true)
    expect(doitRenvoyer(envoi, { ...envoi, bus: ['bus-2'] })).toBe(true)
    expect(doitRenvoyer(envoi, { ...envoi, plan: '2027-09-01' })).toBe(true)
  })

  it('la confirme après plus de sept jours, pas avant', () => {
    expect(doitRenvoyer(envoi, { ...envoi, jour: '2027-01-11' })).toBe(false)
    expect(doitRenvoyer(envoi, { ...envoi, jour: '2027-01-12' })).toBe(true)
  })

  it('la renvoie quand l’écart de date ne prouve rien', () => {
    expect(doitRenvoyer(envoi, { ...envoi, jour: '2027-01-03' })).toBe(true)
    expect(doitRenvoyer({ ...envoi, jour: 'illisible' }, envoi)).toBe(true)
  })
})

describe('la fenêtre de signalement', () => {
  const lundi = '2027-01-11'
  const a = (heure: string, jour = lundi) => new Date(`${jour}T${heure}:00`)
  const ctx = contexteEnfant(enfantVierge('a', '', 'c3'), adresse, lundi)!
  const trajet = trajetsDuJour(ctx, 'lundi').trajets.find((t) => t.serviceId === 'aller-1-matin')!
  const demande = (autre: Partial<DemandeSignalement> = {}): DemandeSignalement => ({
    trajet,
    maintenant: a('07:30'),
    actif: true,
    busInscrits: ['bus-1'],
    perturbations: [],
    ...autre,
  })

  it('court de l’heure prévue à l’arrêt jusqu’à 45 minutes après', () => {
    expect(trajet.depart.heure).toBe('07:25')
    expect(peutSignaler(demande({ maintenant: a('07:24') }))).toBe(false)
    expect(peutSignaler(demande({ maintenant: a('07:25') }))).toBe(true)
    expect(peutSignaler(demande({ maintenant: a('08:09') }))).toBe(true)
    expect(peutSignaler(demande({ maintenant: a('08:10') }))).toBe(false)
  })

  it('exige l’interrupteur et un bus de la liste acceptée', () => {
    expect(peutSignaler(demande({ actif: false }))).toBe(false)
    expect(peutSignaler(demande({ busInscrits: ['bus-2'] }))).toBe(false)
  })

  it('ne s’ouvre ni le week-end ni en vacances', () => {
    expect(peutSignaler(demande({ maintenant: a('07:30', '2027-01-09') }))).toBe(false)
    expect(peutSignaler(demande({ maintenant: a('07:30', '2026-12-29') }))).toBe(false)
  })

  it('n’existe pas pour un service sans heure au terminus', () => {
    const sansTerminus: Trajet = {
      ...trajet,
      serviceId: 'aller-3-matin',
      ligne: plan.lignes.find((l) => l.id === 'aller-3')!,
    }
    expect(peutSignaler(demande({ trajet: sansTerminus, busInscrits: ['bus-3'] }))).toBe(false)
  })

  it('se ferme quand la commune a annulé ou déplacé un arrêt du service', () => {
    const p = { du: lundi, au: lundi, gravite: 'urgence', titre: {}, id: 'p' }
    const avec = (extra: object) =>
      peutSignaler(demande({ perturbations: [{ ...p, ...extra } as never] }))
    expect(avec({ type: 'annulation', ligne: trajet.ligne.id })).toBe(false)
    expect(avec({ type: 'arret-deplace', arret: 'huttange' })).toBe(false)
    expect(avec({ type: 'annulation', ligne: 'aller-2' })).toBe(true)
    expect(avec({ type: 'message', ligne: trajet.ligne.id })).toBe(true)
  })

  it('reste fermée une fois le signalement retiré par la commune', () => {
    const signalement = { statut: 'annule' } as Signalement
    expect(peutSignaler(demande({ signalement }))).toBe(false)
  })
})

describe('les signalements lus', () => {
  const bon: Signalement = {
    service: 'aller-1-matin',
    minutes: 15,
    plusieurs: false,
    a: '07:44',
    statut: 'actif',
    expire_le: '2027-01-11T08:30:00+01:00',
  }

  it('distingue « aucun retard » d’une réponse illisible', () => {
    expect(lireSignalements({ retards: [] })).toEqual([])
    expect(lireSignalements({ erreur: 'indisponible' })).toBeNull()
    expect(lireSignalements(null)).toBeNull()
  })

  it('écarte les entrées mal formées', () => {
    expect(lireSignalements({ retards: [bon, { ...bon, minutes: 17 }, { ...bon, a: 'x' }, null] }))
      .toEqual([bon])
  })

  it('n’affiche plus un signalement expiré', () => {
    const trouve = (h: string) =>
      signalementDuService([bon], bon.service, new Date(`2027-01-11T${h}:00+01:00`))
    expect(trouve('08:29')).toEqual(bon)
    expect(trouve('08:30')).toBeUndefined()
  })

  it('reporte le retard sur l’heure de l’arrêt, ou rien sans horaire', () => {
    expect(heureSiRetard('07:35', 15)).toBe('07:50')
    expect(heureSiRetard(null, 15)).toBeNull()
  })
})
