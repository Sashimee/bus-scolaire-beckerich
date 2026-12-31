/**
 * Une perturbation publiée contre un ancien plan peut citer un arrêt que le plan courant
 * ne connaît plus : le bandeau doit rester debout, sinon la barrière d'erreur remplace
 * toute l'application pour tous les parents.
 */
import { describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { BandeauUrgences, ResumePerturbation } from './BandeauUrgences'
import { FournisseurTraduction } from '../i18n'
import fr from '../i18n/fr.json'
import { URGENCES_VIDES, type Perturbation } from '../lib/urgences'

Object.defineProperty(navigator, 'languages', { value: ['fr'], configurable: true })
Object.defineProperty(navigator, 'language', { value: 'fr', configurable: true })

const deplacement = (reste: Partial<Perturbation>): Perturbation => ({
  id: 'p1',
  du: '2000-01-01',
  au: '2999-12-31',
  type: 'arret-deplace',
  message: { fr: 'L’arrêt est déplacé de quelques mètres.' },
  publieLe: '2026-12-20T08:00:00.000Z',
  publiePar: 'Commune',
  gravite: 'attention',
  ...reste,
})

const urgencesCourantes = vi.hoisted(() => ({ perturbations: [] as unknown[] }))
vi.mock('../urgences-contexte', () => ({
  useUrgences: () => ({
    urgences: { ...URGENCES_VIDES, perturbations: urgencesCourantes.perturbations },
    marquerVues: () => {},
  }),
}))

const habille = (enfants: React.ReactNode) =>
  render(
    <MemoryRouter>
      <FournisseurTraduction>{enfants}</FournisseurTraduction>
    </MemoryRouter>,
  )

describe('perturbation qui cite un arrêt inconnu', () => {
  it('le bandeau reste affiché, sans nom d’arrêt ni identifiant brut', () => {
    urgencesCourantes.perturbations = [
      deplacement({ arret: 'arret-qui-n-existe-pas', arretRemplacement: 'remplacant-disparu' }),
    ]
    habille(<BandeauUrgences />)

    expect(screen.getByText(fr.urgences.type['arret-deplace'])).toBeDefined()
    expect(screen.getByText('L’arrêt est déplacé de quelques mètres.')).toBeDefined()
    expect(screen.queryByText(/arret-qui-n-existe-pas/)).toBeNull()
    expect(screen.queryByText(/remplacant-disparu/)).toBeNull()
    expect(screen.queryByText(/Arrêt remplacé par/)).toBeNull()
  })

  it('le résumé (aussi celui de l’éditeur) tient avec un seul des deux arrêts inconnu', () => {
    habille(<ResumePerturbation p={deplacement({ arret: 'huttange', arretRemplacement: 'remplacant-disparu' })} />)

    expect(screen.getByText(/Huttange/)).toBeDefined()
    expect(screen.queryByText(/Arrêt remplacé par/)).toBeNull()
  })

  it('un arrêt connu garde son nom et sa ligne de remplacement', () => {
    habille(<ResumePerturbation p={deplacement({ arret: 'huttange', arretRemplacement: 'noerdange-gare' })} />)

    expect(screen.getByText(/Huttange/)).toBeDefined()
    expect(screen.getByText(/Arrêt remplacé par .*Noerdange/)).toBeDefined()
  })
})

describe('en luxembourgeois, sans données de la langue dans le navigateur', () => {
  it('date la publication avec les mots du dictionnaire', async () => {
    localStorage.setItem('bus-beckerich.langue', '"lb"')
    vi.spyOn(Intl.DateTimeFormat, 'supportedLocalesOf').mockReturnValue([])
    urgencesCourantes.perturbations = [
      deplacement({ publieLe: new Date(2026, 11, 31, 17, 42, 32).toISOString() }),
    ]
    habille(<BandeauUrgences />)

    expect(await screen.findByText(/31\. Dezember 2026 17:42/)).toBeTruthy()
    vi.restoreAllMocks()
    localStorage.clear()
  })
})
