/**
 * Un onglet laissé ouvert la nuit du 3 au 4 janvier 2027 : le plan d'avant le campus
 * s'arrête le 2026-12-18, celui du campus commence le 2027-01-04. Le pied de page et la
 * page « Plan » lisaient un plan figé au chargement et gardaient l'ancien jusqu'au
 * rechargement ; un parent aurait lu les horaires de la veille au matin de la rentrée.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import App from './App'
import { FournisseurFoyer } from './etat'
import { FournisseurTraduction } from './i18n'
import { FournisseurUrgences } from './urgences-contexte'
import { FournisseurRechargement } from './rechargement-contexte'
import { FournisseurInstallation } from './installation-contexte'
import { planAu } from './lib/donnees'
import fr from './i18n/fr.json'

Object.defineProperty(navigator, 'languages', { value: ['fr'], configurable: true })
Object.defineProperty(navigator, 'language', { value: 'fr', configurable: true })

// jsdom ne connaît pas `matchMedia`, dont le contexte d'installation a besoin.
Object.defineProperty(window, 'matchMedia', {
  configurable: true,
  value: () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} }),
})

// Heure de Luxembourg (UTC+1 en hiver), écrite en UTC pour ne rien devoir au fuseau de la machine.
const AVANT_MINUIT = new Date('2027-01-03T22:59:30Z')

const AVANT = planAu('2027-01-03')
const APRES = planAu('2027-01-04')

const piedDePage = () => document.querySelector('footer')!.textContent ?? ''
const anneePlan = (annees: string[]) =>
  fr.plan.anneeScolaire.replace('{annee}', annees.join(' · '))

function monter() {
  vi.useFakeTimers()
  vi.setSystemTime(AVANT_MINUIT)
  return render(
    <MemoryRouter initialEntries={['/plan']}>
      <FournisseurTraduction>
        <FournisseurRechargement>
          <FournisseurUrgences>
            <FournisseurFoyer>
                <FournisseurInstallation>
                  <App />
                </FournisseurInstallation>
            </FournisseurFoyer>
          </FournisseurUrgences>
        </FournisseurRechargement>
      </FournisseurTraduction>
    </MemoryRouter>,
  )
}

beforeEach(() => localStorage.clear())
afterEach(() => vi.useRealTimers())

describe('passage de minuit sans rechargement', () => {
  it('les deux plans se distinguent à l’écran, sans quoi le test ne prouverait rien', () => {
    expect(AVANT.valideAu).not.toBe(APRES.valideAu)
    expect(AVANT.anneesCouvertes).not.toEqual(APRES.anneesCouvertes)
  })

  it('le pied de page et la page Plan passent au plan du campus à 00:00 heure locale', async () => {
    monter()
    await act(async () => void vi.advanceTimersByTime(0))
    expect(screen.getByText(new RegExp(anneePlan(AVANT.anneesCouvertes)))).toBeDefined()
    expect(piedDePage()).toContain(AVANT.valideAu)
    expect(piedDePage()).not.toContain(APRES.valideAu)

    await act(async () => void vi.advanceTimersByTime(29_000))
    expect(piedDePage()).toContain(AVANT.valideAu)

    await act(async () => void vi.advanceTimersByTime(1_000))

    expect(piedDePage()).toContain(APRES.valideAu)
    expect(piedDePage()).not.toContain(AVANT.valideAu)
    expect(screen.getByText(new RegExp(`^${anneePlan(APRES.anneesCouvertes)} ·`))).toBeDefined()
    expect(screen.queryByText(new RegExp(anneePlan(AVANT.anneesCouvertes)))).toBeNull()
  })
})
