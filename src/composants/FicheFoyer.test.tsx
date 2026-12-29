/**
 * La feuille du foyer : ce que le parent imprime pour le frigo.
 *
 * Elle doit dire autant que l'écran de ce qui change au campus et de ce qu'une heure saisie
 * ne permet pas : un parent qui ne lit que la feuille ne doit pas rater un bus.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { FicheFoyer } from './FicheFoyer'
import { FournisseurFoyer } from '../etat'
import { FournisseurTraduction } from '../i18n'
import { FournisseurRechargement } from '../rechargement-contexte'
import { FournisseurUrgences } from '../urgences-contexte'
import fr from '../i18n/fr.json'
import { AM_KIEM, KIERCHEWEE } from '../lib/fixtures-etat/adresses'
import { semaine } from '../lib/fixtures-etat/foyers'
import { contexteEnfant } from '../lib/plan'
import type { Adresse, Cycle, Enfant, RepasMidi } from '../lib/types'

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

const enfant = (id: string, cycle: Cycle, reste: Partial<Enfant> = {}): Enfant => ({
  id,
  prenom: id,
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

function monter(adresse: Adresse, enfants: Enfant[], date: string) {
  const contextes = enfants.map((e) => contexteEnfant(e, adresse, date)!)
  return render(
    <MemoryRouter>
      <FournisseurTraduction>
        <FournisseurRechargement>
          <FournisseurUrgences>
            <FournisseurFoyer>
              <FicheFoyer contextes={contextes} />
            </FournisseurFoyer>
          </FournisseurUrgences>
        </FournisseurRechargement>
      </FournisseurTraduction>
    </MemoryRouter>,
  )
}

const TITRE_AVIS = fr.changement.titre.replace('{date}', '4 janvier 2027')
const LIGNE_AVIS = fr.changement.ficheFoyer.replace('{date}', '4 janvier 2027').replace('{prenoms}', 'lea')

const TONTELERWEE: Adresse = { libelle: '1, Tontelerwee', localite: 'Oberpallen', coord: [49.73004, 5.84092] }

describe('la feuille du foyer', () => {
  afterEach(() => vi.useRealTimers())

  it('porte l’avis de bascule d’un enfant dont l’école change', () => {
    monter(AM_KIEM, [enfant('lea', 'c1')], '2027-01-05')

    expect(screen.getAllByText(LIGNE_AVIS)).toHaveLength(1)
  })

  it('porte l’avis aussi le samedi qui précède la bascule, pour la semaine suivante', () => {
    monter(AM_KIEM, [enfant('lea', 'c1')], '2027-01-02')

    expect(screen.getAllByText(LIGNE_AVIS)).toHaveLength(1)
  })

  it('porte une seule ligne d’avis pour un foyer de trois enfants, sans le détail de chacun', () => {
    monter(AM_KIEM, [enfant('lea', 'c1'), enfant('tom', 'c4'), enfant('zoe', 'c2')], '2027-01-05')

    const ligne = fr.changement.ficheFoyer
      .replace('{date}', '4 janvier 2027')
      .replace('{prenoms}', 'lea, tom et zoe')
    expect(screen.getAllByText(ligne)).toHaveLength(1)
    expect(screen.queryAllByText(TITRE_AVIS)).toHaveLength(0)
    expect(screen.queryAllByText(/Jusqu'au 18 décembre/)).toHaveLength(0)
  })

  it('le samedi 2027-01-02, l’en-tête de l’enfant porte l’arrêt du campus, non « à pied »', () => {
    const arret = contexteEnfant(enfant('lea', 'c1'), TONTELERWEE, '2027-01-04')!.arretDomicile
    monter(TONTELERWEE, [enfant('lea', 'c1')], '2027-01-02')

    expect(screen.queryAllByText(fr.impression.aPied)).toHaveLength(0)
    expect(screen.getAllByText(new RegExp(arret.village)).length).toBeGreaterThan(0)
  })

  it('ne porte aucun avis hors de la fenêtre', () => {
    monter(AM_KIEM, [enfant('lea', 'c1')], '2026-10-05')

    expect(screen.queryAllByText(LIGNE_AVIS)).toHaveLength(0)
    expect(screen.queryAllByText(TITRE_AVIS)).toHaveLength(0)
  })

  it('dit « Heure à corriger » quand la dépose du lundi est hors limites, sans masquer le reste', () => {
    const e = enfant('tom', 'c4', {
      repas: semaine<RepasMidi>('dillendapp'),
      periscolaireMidi: true,
      periscolaireHorsMidi: true,
      dillendappDepuis: { ...semaine<string | null>(null), lundi: '07:45' },
    })
    monter(KIERCHEWEE, [e], '2027-01-05')

    expect(screen.getAllByText(fr.dillendapp.horsLimites).length).toBeGreaterThan(0)
    expect(
      screen.getAllByText(
        fr.dillendapp.horsLimitesMatin.replace('{heure}', '07:45').replace('{limite}', '07:41'),
      ).length,
    ).toBeGreaterThan(0)
  })
})
