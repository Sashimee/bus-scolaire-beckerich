/**
 * L'avis qui dit au parent qu'une heure du Dillendapp a été corrigée à sa place.
 *
 * Le moteur (`ajustementsDillendapp`) a ses propres tests ; ici on vérifie ce que
 * le parent voit : l'ancienne et la nouvelle heure, rien quand rien n'a bougé, et la
 * même parole quand l'enfant est ajouté plutôt que modifié.
 */
import { useEffect, useRef } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { AvisAjustement } from './AvisAjustement'
import { FournisseurFoyer, useFoyer } from '../etat'
import { FournisseurTraduction } from '../i18n'
import { FournisseurRechargement } from '../rechargement-contexte'
import { FournisseurUrgences } from '../urgences-contexte'
import fr from '../i18n/fr.json'
import { JOURS } from '../lib/types'
import { PLAN_ACTUEL } from '../lib/dates-test'
import type { Adresse, Enfant, Foyer, Jour, RepasMidi } from '../lib/types'

Object.defineProperty(navigator, 'languages', { value: ['fr'], configurable: true })
Object.defineProperty(navigator, 'language', { value: 'fr', configurable: true })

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

const parJour = <T,>(valeur: T) => Object.fromEntries(JOURS.map((j) => [j, valeur])) as Record<Jour, T>

/** Arrivée à 07:47 au Dillendapp : possible en C2, plus en C3 (dernier bus avant 07:29). */
const LEA: Enfant = {
  id: 'lea',
  prenom: 'Léa',
  cycle: 'c2',
  repas: parJour<RepasMidi>('dillendapp'),
  periscolaireMidi: true,
  periscolaireHorsMidi: true,
  dillendappDepuis: parJour<string | null>('07:47'),
  dillendappJusqua: parJour<string | null>('17:00'),
  adresses: {},
}

/** Le même foyer, sans heure hors des bornes du cycle suivant. */
const LEA_SANS_ECART: Enfant = { ...LEA, dillendappDepuis: parJour<string | null>('07:10') }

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

function Gestes() {
  const { modifierEnfant, ajouterEnfant } = useFoyer()
  return (
    <>
      <button onClick={() => modifierEnfant('lea', { cycle: 'c3' })}>vers-c3</button>
      <button onClick={() => modifierEnfant('lea', { prenom: 'Léa-Marie' })}>renommer</button>
      <button onClick={() => ajouterEnfant('Tom', 'c3', 'lea')}>ajouter-calque</button>
    </>
  )
}

function monter(foyer: Foyer) {
  memoire.clear()
  return render(
    <MemoryRouter>
      <FournisseurTraduction>
        <FournisseurRechargement>
          <FournisseurUrgences>
            <FournisseurFoyer>
              <Amorce foyer={foyer} />
              <AvisAjustement />
              <Gestes />
            </FournisseurFoyer>
          </FournisseurUrgences>
        </FournisseurRechargement>
      </FournisseurTraduction>
    </MemoryRouter>,
  )
}

const cliquer = (nom: string) => act(() => screen.getByRole('button', { name: nom }).click())

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date(`${PLAN_ACTUEL}T09:00:00`))
})
afterEach(() => vi.useRealTimers())

describe('avis d’ajustement des heures du Dillendapp', () => {
  it('dit l’ancienne et la nouvelle heure quand un changement de cycle corrige une heure', () => {
    monter({ adresse: HOVELANGE, enfants: [LEA] })
    expect(screen.queryByRole('status')).toBeNull()

    cliquer('vers-c3')

    const avis = screen.getByRole('status')
    expect(avis.textContent).toContain('Léa')
    expect(avis.textContent).toContain('07:47 → 07:29')
    expect(avis.textContent).toContain(fr.dillendapp.avisArrivee)
  })

  it('ne dit rien quand aucune heure ne bouge', () => {
    monter({ adresse: HOVELANGE, enfants: [LEA_SANS_ECART] })

    cliquer('vers-c3')

    expect(screen.queryByRole('status')).toBeNull()
  })

  it('ne dit rien d’un changement qui ne touche pas au cycle', () => {
    monter({ adresse: HOVELANGE, enfants: [LEA] })

    cliquer('renommer')

    expect(screen.queryByRole('status')).toBeNull()
  })

  it('dit aussi l’ajustement d’un enfant ajouté, calqué sur un autre cycle', () => {
    monter({ adresse: HOVELANGE, enfants: [LEA] })

    cliquer('ajouter-calque')

    const avis = screen.getByRole('status')
    expect(avis.textContent).toContain('Tom')
    expect(avis.textContent).toContain('07:47 → 07:29')
  })

  it('se ferme au bouton', () => {
    monter({ adresse: HOVELANGE, enfants: [LEA] })
    cliquer('vers-c3')

    cliquer(fr.commun.fermer)

    expect(screen.queryByRole('status')).toBeNull()
  })
})
