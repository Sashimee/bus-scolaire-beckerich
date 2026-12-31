/**
 * Chaque écran qui lit le plan le relit à minuit : un onglet laissé ouvert la nuit du 3 au
 * 4 janvier 2027 passe du plan d'avant le campus à celui du campus sans rechargement.
 *
 * Les deux plans embarqués se distinguent par leur durée (`anneesCouvertes`, `valideAu`),
 * leur document source, leur PDF et leurs lignes (le Dillendapp n'existe qu'avant). Chaque
 * cas dit ce qui change à l'écran ; figer le plan d'un écran fait échouer le sien.
 * `EditeurHoraires` est l'exception voulue : il garde le plan du chargement.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import type { ReactNode } from 'react'
import { PileBandeaux } from './composants/Bandeaux'
import { ResumePerturbation } from './composants/BandeauUrgences'
import { EditeurHoraires } from './composants/EditeurHoraires'
import { EditeurPerturbations } from './composants/EditeurPerturbations'
import { FicheFoyer } from './composants/FicheFoyer'
import { FicheImprimable } from './composants/FicheImprimable'
import { Independance, Limites } from './pages/Infos'
import { FournisseurFoyer } from './etat'
import { FournisseurTraduction } from './i18n'
import { FournisseurUrgences } from './urgences-contexte'
import { FournisseurRechargement } from './rechargement-contexte'
import { FournisseurInstallation } from './installation-contexte'
import { planAu, remplacerPlan, restaurerPlansEmbarques } from './lib/donnees'
import { contexteEnfant } from './lib/plan'
import { definirSimulationActive, definirValeurSimulee } from './lib/simulation'
import { semaine } from './lib/fixtures-etat/foyers'
import type { SessionCompte } from './lib/comptes'
import type { Perturbation } from './lib/urgences'
import type { Adresse, Enfant, RepasMidi } from './lib/types'
import fr from './i18n/fr.json'

Object.defineProperty(navigator, 'languages', { value: ['fr'], configurable: true })
Object.defineProperty(navigator, 'language', { value: 'fr', configurable: true })

Object.defineProperty(window, 'matchMedia', {
  configurable: true,
  value: () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} }),
})

// Heure de Luxembourg (UTC+1 en hiver), écrite en UTC pour ne rien devoir au fuseau de la machine.
const AVANT_MINUIT = new Date('2027-01-03T22:59:30Z')

const AVANT = planAu('2027-01-03')
const APRES = planAu('2027-01-04')
const DILLENDAPP = AVANT.lignes.find((l) => l.id === 'aller-dillendapp')!.nom

const TONTELERWEE: Adresse = { libelle: '1, Tontelerwee', localite: 'Oberpallen', coord: [49.73004, 5.84092] }
const LEA: Enfant = {
  id: 'lea',
  prenom: 'Léa',
  cycle: 'c2',
  repas: semaine<RepasMidi>('maison'),
  bus: semaine('aller-retour'),
  periscolaireMidi: false,
  periscolaireHorsMidi: false,
  dillendappDepuis: semaine<string | null>(null),
  dillendappJusqua: semaine<string | null>(null),
  adresses: {},
}

const session = { jeton: 'j', capacites: ['perturbations', 'horaires'] } as unknown as SessionCompte

const perturbationDillendapp: Perturbation = {
  id: 'p1',
  du: '2000-01-01',
  au: '2999-12-31',
  type: 'retard',
  ligne: 'aller-dillendapp',
  minutes: 10,
  message: { fr: 'Retard.' },
  publieLe: '2026-12-20T08:00:00.000Z',
  publiePar: 'Commune',
  gravite: 'attention',
}

const jamaisPublie = () => Promise.resolve({ version: 'embarque', plan: null })

const anneePlan = (annees: string[]) => fr.plan.anneeScolaire.replace('{annee}', annees.join(' · '))
const texte = () => document.body.textContent ?? ''
const contientLien = (fin: string) => document.querySelector(`a[href$="${fin}"]`) !== null

interface Cas {
  nom: string
  ecran: () => ReactNode
  /** Geste qui amène l'écran à l'endroit où le plan se lit. */
  preparer?: () => Promise<void>
  avant: () => void
  apres: () => void
}

const CAS: Cas[] = [
  {
    nom: 'le résumé d’une perturbation (nom de la ligne)',
    ecran: () => <ResumePerturbation p={perturbationDillendapp} />,
    avant: () => expect(texte()).toContain(DILLENDAPP),
    apres: () => expect(texte()).not.toContain(DILLENDAPP),
  },
  {
    nom: 'la fiche du foyer',
    ecran: () => <FicheFoyer contextes={[contexteEnfant(LEA, TONTELERWEE, '2027-01-04')!]} />,
    avant: () => expect(texte()).toContain(anneePlan(AVANT.anneesCouvertes)),
    apres: () => {
      expect(texte()).not.toContain(anneePlan(AVANT.anneesCouvertes))
      expect(texte()).toContain(anneePlan(APRES.anneesCouvertes))
    },
  },
  {
    nom: 'la fiche imprimable',
    ecran: () => <FicheImprimable ctx={contexteEnfant(LEA, TONTELERWEE, '2027-01-04')!} />,
    avant: () => expect(texte()).toContain(anneePlan(AVANT.anneesCouvertes)),
    apres: () => {
      expect(texte()).not.toContain(anneePlan(AVANT.anneesCouvertes))
      expect(texte()).toContain(anneePlan(APRES.anneesCouvertes))
    },
  },
  {
    nom: 'la page Limites (document source)',
    ecran: () => <Limites />,
    avant: () => expect(texte()).toContain(AVANT.source.document),
    apres: () => {
      expect(texte()).not.toContain(AVANT.source.document)
      expect(texte()).toContain(APRES.source.document)
    },
  },
  {
    nom: 'la page Indépendance (PDF joint)',
    ecran: () => <Independance />,
    avant: () => expect(contientLien(AVANT.source.pdf!)).toBe(true),
    apres: () => {
      expect(contientLien(AVANT.source.pdf!)).toBe(false)
      expect(contientLien(APRES.source.pdf!)).toBe(true)
    },
  },
  {
    nom: 'l’éditeur de perturbations (lignes proposées)',
    ecran: () => <EditeurPerturbations session={session} />,
    preparer: () => act(async () => screen.getByRole('button', { name: fr.onboarding.suivant }).click()),
    avant: () => expect(texte()).toContain(DILLENDAPP),
    apres: () => expect(texte()).not.toContain(DILLENDAPP),
  },
  {
    nom: 'l’éditeur d’horaires, qui garde le plan du montage',
    ecran: () => <EditeurHoraires session={session} lire={jamaisPublie} />,
    avant: () => expect(texte()).toContain(DILLENDAPP),
    apres: () => expect(texte()).toContain(DILLENDAPP),
  },
]

function habiller(enfants: ReactNode) {
  return (
    <MemoryRouter>
      <FournisseurTraduction>
        <FournisseurRechargement>
          <FournisseurUrgences>
            <FournisseurFoyer>
              <FournisseurInstallation>{enfants}</FournisseurInstallation>
            </FournisseurFoyer>
          </FournisseurUrgences>
        </FournisseurRechargement>
      </FournisseurTraduction>
    </MemoryRouter>
  )
}

const avancer = (ms: number) => act(async () => void vi.advanceTimersByTime(ms))

beforeEach(() => {
  localStorage.clear()
  vi.useFakeTimers()
  vi.setSystemTime(AVANT_MINUIT)
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
  restaurerPlansEmbarques()
})

describe('passage de minuit, écran par écran', () => {
  it('les deux plans se distinguent par tout ce que ces cas lisent, sans quoi ils ne prouveraient rien', () => {
    expect(AVANT.anneesCouvertes).not.toEqual(APRES.anneesCouvertes)
    expect(AVANT.source.document).not.toBe(APRES.source.document)
    expect(AVANT.source.pdf).not.toBe(APRES.source.pdf)
    expect(APRES.lignes.some((l) => l.id === 'aller-dillendapp')).toBe(false)
    expect(AVANT.valideAu < '2027-01-03').toBe(true)
  })

  it.each(CAS)('$nom', async ({ ecran, preparer, avant, apres }) => {
    render(habiller(ecran()))
    await avancer(0)
    await preparer?.()
    avant()

    await avancer(29_000)
    avant()

    await avancer(1_000)
    apres()
  })

  it('les bandeaux suivent la date simulée, pour le plan comme pour sa péremption', async () => {
    // Le trou réel entre les deux plans n'est fait que des vacances de Noël, qui ne
    // périment rien (#98) : l'ancien plan est arrêté une semaine plus tôt pour que des
    // jours d'école tombent dans le trou. L'horloge réelle dit le 2027-01-03 : seule la
    // simulation place l'écran avant ou après la fin du plan.
    remplacerPlan({ ...AVANT, valideAu: '2026-12-11' })
    definirSimulationActive(true)
    definirValeurSimulee('2027-01-04T08:00')
    render(habiller(<PileBandeaux />))
    await avancer(0)
    expect(texte()).not.toContain(fr.validite.perime.replace('{fin}', APRES.valideAu))

    definirValeurSimulee('2026-12-14T08:00')
    await avancer(60_000)
    expect(texte()).toContain(fr.validite.perime.replace('{fin}', '2026-12-11'))

    definirValeurSimulee('2026-12-23T08:00')
    await avancer(60_000)
    expect(texte()).not.toContain(fr.validite.perime.replace('{fin}', '2026-12-11'))
  })
})
