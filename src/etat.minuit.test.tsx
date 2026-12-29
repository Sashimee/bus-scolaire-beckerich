/**
 * La date du foyer passe minuit sans rechargement : c'est elle qui choisit le plan de tous
 * les trajets. Figée au montage, un onglet ouvert la nuit du 3 au 4 janvier 2027 aurait
 * continué de calculer les trajets d'un enfant avec les horaires d'avant le campus.
 */
import { useEffect, useRef } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, render, screen } from '@testing-library/react'
import { FournisseurFoyer, useFoyer } from './etat'
import { FournisseurUrgences } from './urgences-contexte'
import { contexteEnfant, trajetsDuJour } from './lib/plan'
import { semaine } from './lib/fixtures-etat/foyers'
import type { Adresse, Enfant, Foyer, RepasMidi } from './lib/types'

const TONTELERWEE: Adresse = { libelle: '1, Tontelerwee', localite: 'Oberpallen', coord: [49.73004, 5.84092] }

const LEA: Enfant = {
  id: 'lea',
  prenom: 'Léa',
  cycle: 'c1',
  repas: semaine<RepasMidi>('maison'),
  bus: semaine('aller-retour'),
  periscolaireMidi: false,
  periscolaireHorsMidi: false,
  dillendappDepuis: semaine<string | null>(null),
  dillendappJusqua: semaine<string | null>(null),
  adresses: {},
}

const FOYER: Foyer = { adresse: TONTELERWEE, enfants: [LEA] }

const premierDepart = (date: string) => {
  const ctx = contexteEnfant(LEA, TONTELERWEE, date)!
  return trajetsDuJour(ctx, 'lundi').trajets.find((t) => t.concerneParent)?.depart.heure ?? 'aucun'
}

function Sonde() {
  const { date, contextes, remplacerFoyer } = useFoyer()
  const pose = useRef(false)
  useEffect(() => {
    if (pose.current) return
    pose.current = true
    remplacerFoyer(FOYER)
  }, [remplacerFoyer])
  const ctx = contextes.get('lea')
  const depart = ctx
    ? (trajetsDuJour(ctx, 'lundi').trajets.find((t) => t.concerneParent)?.depart.heure ?? 'aucun')
    : 'sans contexte'
  return (
    <>
      <span data-testid="date">{date}</span>
      <span data-testid="depart">{depart}</span>
    </>
  )
}

const lu = (id: string) => screen.getByTestId(id).textContent

beforeEach(() => {
  localStorage.clear()
  vi.useFakeTimers()
  // Heure de Luxembourg (UTC+1 en hiver), écrite en UTC pour ne rien devoir au fuseau de la machine.
  vi.setSystemTime(new Date('2027-01-03T22:59:30Z'))
})
afterEach(() => vi.useRealTimers())

describe('FournisseurFoyer à minuit', () => {
  it('les deux jours donnent des départs différents à cette adresse, sans quoi le test ne prouverait rien', () => {
    expect(premierDepart('2027-01-03')).not.toBe(premierDepart('2027-01-04'))
  })

  it('la date du foyer avance et les trajets passent au plan du campus', async () => {
    render(
      <FournisseurUrgences>
        <FournisseurFoyer>
          <Sonde />
        </FournisseurFoyer>
      </FournisseurUrgences>,
    )
    await act(async () => void vi.advanceTimersByTime(0))
    expect(lu('date')).toBe('2027-01-03')
    expect(lu('depart')).toBe(premierDepart('2027-01-03'))

    await act(async () => void vi.advanceTimersByTime(30_000))

    expect(lu('date')).toBe('2027-01-04')
    expect(lu('depart')).toBe(premierDepart('2027-01-04'))
  })
})
