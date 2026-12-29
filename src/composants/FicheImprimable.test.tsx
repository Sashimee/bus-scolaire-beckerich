/**
 * La fiche d'un enfant seul, celle du papier : son en-tête parle de la semaine affichée,
 * pas du jour où on l'ouvre.
 */
import { describe, expect, it } from 'vitest'
import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { FicheImprimable } from './FicheImprimable'
import { FournisseurFoyer } from '../etat'
import { FournisseurTraduction } from '../i18n'
import { FournisseurRechargement } from '../rechargement-contexte'
import { FournisseurUrgences } from '../urgences-contexte'
import fr from '../i18n/fr.json'
import { semaine } from '../lib/fixtures-etat/foyers'
import { contexteEnfant } from '../lib/plan'
import type { Adresse, Enfant, RepasMidi } from '../lib/types'

Object.defineProperty(navigator, 'languages', { value: ['fr'], configurable: true })
Object.defineProperty(navigator, 'language', { value: 'fr', configurable: true })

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

function monter(date: string) {
  return render(
    <MemoryRouter>
      <FournisseurTraduction>
        <FournisseurRechargement>
          <FournisseurUrgences>
            <FournisseurFoyer>
              <FicheImprimable ctx={contexteEnfant(LEA, TONTELERWEE, date)!} />
            </FournisseurFoyer>
          </FournisseurUrgences>
        </FournisseurRechargement>
      </FournisseurTraduction>
    </MemoryRouter>,
  )
}

describe('la fiche imprimable', () => {
  it('le samedi 2027-01-02, porte l’arrêt du campus et non « à pied »', () => {
    const arret = contexteEnfant(LEA, TONTELERWEE, '2027-01-04')!.arretDomicile
    monter('2027-01-02')

    expect(screen.queryAllByText(`${fr.impression.aPied} :`)).toHaveLength(0)
    expect(screen.getByText(`${fr.enfant.arretLePlusProche} :`)).toBeDefined()
    expect(screen.getAllByText(new RegExp(arret.village), { exact: false }).length).toBeGreaterThan(0)
  })

  it('porte l’avis de bascule une fois, avec ses deux lignes datées', () => {
    monter('2027-01-02')

    expect(screen.getAllByText(fr.changement.titre.replace('{date}', '4 janvier 2027'))).toHaveLength(1)
    expect(screen.getAllByText(/^Jusqu'au 18 décembre 2026 : /).length).toBeGreaterThan(0)
    expect(screen.getAllByText(/^Dès le 4 janvier 2027 : /).length).toBeGreaterThan(0)
  })
})
