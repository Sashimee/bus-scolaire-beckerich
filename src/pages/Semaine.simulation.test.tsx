/**
 * La fiche d'un enfant sous une date simulée : ses colonnes de jours suivent la même date que
 * ses trajets, sans quoi une perturbation du mardi s'afficherait sur le mardi réel.
 */
import { useEffect, useRef } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { URGENCES_VIDES, type Perturbation } from '../lib/urgences'
import { render, screen, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { Semaine } from './Semaine'
import { FournisseurFoyer, useFoyer } from '../etat'
import { FournisseurTraduction } from '../i18n'
import { FournisseurRechargement } from '../rechargement-contexte'
import { FournisseurInstallation } from '../installation-contexte'
import fr from '../i18n/fr.json'
import { definirSimulationActive, definirValeurSimulee } from '../lib/simulation'
import { JOURS } from '../lib/types'
import type { Adresse, Cycle, Enfant, Foyer, Jour, RepasMidi } from '../lib/types'

Object.defineProperty(navigator, 'languages', { value: ['fr'], configurable: true })
Object.defineProperty(navigator, 'language', { value: 'fr', configurable: true })

// jsdom ne connaît pas `matchMedia`, dont le contexte d'installation se sert pour savoir
// si l'application tourne depuis l'écran d'accueil. Ici, elle tourne dans un navigateur.
Object.defineProperty(window, 'matchMedia', {
  configurable: true,
  value: () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} }),
})

const memoire = new Map<string, string>()
Object.defineProperty(globalThis, 'localStorage', {
  configurable: true,
  value: {
    getItem: (c: string) => memoire.get(c) ?? null,
    setItem: (c: string, v: string) => void memoire.set(c, v),
    removeItem: (c: string) => void memoire.delete(c),
    clear: () => memoire.clear(),
  },
})

const HOVELANGE: Adresse = {
  libelle: 'Hovelange 1',
  localite: 'Hovelange',
  coord: [49.7228, 5.9049],
}

function enfant(id: string, prenom: string, cycle: Cycle): Enfant {
  return {
    id,
    prenom,
    cycle,
    repas: Object.fromEntries(JOURS.map((j) => [j, 'maison'])) as Record<Jour, RepasMidi>,
    periscolaireMidi: false,
    periscolaireHorsMidi: false,
    adresses: {},
  }
}

function Amorce({ foyer }: { foyer: Foyer }) {
  const { remplacerFoyer } = useFoyer()
  const pose = useRef(false)
  useEffect(() => {
    if (pose.current) return
    pose.current = true
    remplacerFoyer(foyer)
  }, [foyer, remplacerFoyer])
  return null
}

function monter(foyer: Foyer, id: string) {
  return render(
    <MemoryRouter initialEntries={[`/enfant/${id}`]}>
      <FournisseurTraduction>
        <FournisseurRechargement>
          
            <FournisseurFoyer>
              <FournisseurInstallation>
                <Amorce foyer={foyer} />
                <Routes>
                  <Route path="/enfant/:id" element={<Semaine />} />
                </Routes>
              </FournisseurInstallation>
            </FournisseurFoyer>
          
        </FournisseurRechargement>
      </FournisseurTraduction>
    </MemoryRouter>,
  )
}

/** La carte d'un jour à l'écran. La fiche à imprimer, elle, n'a pas de titres. */
const carteDuJour = (jour: string) =>
  screen.getByRole('heading', { level: 3, name: jour }).closest('section')!

const perturbationsCourantes = vi.hoisted(() => ({ liste: [] as unknown[] }))
vi.mock('../urgences-contexte', () => ({
  useUrgences: () => ({
    urgences: { ...URGENCES_VIDES, perturbations: perturbationsCourantes.liste },
    versionArrets: 0,
    marquerVues: () => {},
    rafraichir: () => {},
  }),
}))

const MESSAGE = 'Route barrée ce mardi-là.'
const perturbation: Perturbation = {
  id: 'p1',
  du: '2027-01-12',
  au: '2027-01-12',
  type: 'message',
  message: { fr: MESSAGE },
  publieLe: '2026-12-20T08:00:00.000Z',
  publiePar: 'Commune',
  gravite: 'info',
}

describe('la fiche sous une date simulée', () => {
  afterEach(() => {
    vi.useRealTimers()
    localStorage.clear()
  })

  it('rattache les perturbations aux jours de la semaine simulée, pas à ceux de la semaine réelle', () => {
    perturbationsCourantes.liste = [perturbation]
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date(2026, 11, 22, 9, 0))
    definirSimulationActive(true)
    definirValeurSimulee('2027-01-12T08:00')
    monter({ adresse: HOVELANGE, enfants: [enfant('mia', 'Mia', 'c2')] }, 'mia')

    expect(within(carteDuJour(fr.jours.mardi)).queryAllByText(MESSAGE).length).toBeGreaterThan(0)
    expect(within(carteDuJour(fr.jours.lundi)).queryAllByText(MESSAGE)).toHaveLength(0)
  })
})
