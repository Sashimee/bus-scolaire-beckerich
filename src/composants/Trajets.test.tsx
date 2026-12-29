/**
 * Ce que le parent lit quand l'école est plus près que son arrêt, mais trop loin pour la
 * marche, et quand l'ancien plan et le nouveau se lisent l'un sous l'autre.
 */
import { describe, expect, it } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { AvisChangement, EcoleTropLoinAPied } from './Trajets'
import { FournisseurTraduction } from '../i18n'
import fr from '../i18n/fr.json'
import brut from '../data/adresses-beckerich.json'
import { semaine } from '../lib/fixtures-etat/foyers'
import { changementDeLaSemaine } from '../lib/affichage'
import { contexteEnfant, semaineEnfant, trajetsDuJour } from '../lib/plan'
import type { Adresse, Cycle, Enfant, RepasMidi } from '../lib/types'

Object.defineProperty(navigator, 'languages', { value: ['fr'], configurable: true })
Object.defineProperty(navigator, 'language', { value: 'fr', configurable: true })

/** Visible à l'œil : ni `hidden`, ni `display: none`, ni `visibility: hidden` sur lui ou un ancêtre.
 *  `getByText` ne regarde pas, et une liste masquée ferait passer un test de contenu. */
const estVisible = (el: Element | null): boolean => {
  for (let n = el; n; n = n.parentElement) {
    const { display, visibility } = getComputedStyle(n)
    if (n.hasAttribute('hidden') || display === 'none' || visibility === 'hidden') return false
  }
  return el !== null
}

const enfant = (cycle: Cycle): Enfant => ({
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
})

const jeu = brut as unknown as {
  rues: string[]
  localites: string[]
  adresses: [number, string, number, string, number, number][]
}
const LEITRENGERHAFF: Adresse = jeu.adresses
  .map(([iRue, numero, iLoc, , lat, lon]) => ({
    libelle: `${numero}, ${jeu.rues[iRue]}`,
    localite: jeu.localites[iLoc],
    coord: [lat, lon] as [number, number],
  }))
  .find((a) => a.libelle === '1, Leitrengerhaff')!

const HUTTANGE: Adresse = { libelle: 'Huttange', localite: 'Huttange', coord: [49.7355, 5.898] }

const habille = (enfants: React.ReactNode) =>
  render(
    <MemoryRouter>
      <FournisseurTraduction>{enfants}</FournisseurTraduction>
    </MemoryRouter>,
  )

describe('EcoleTropLoinAPied', () => {
  it('dit les minutes de marche et la limite', () => {
    const journee = trajetsDuJour(contexteEnfant(enfant('c1'), LEITRENGERHAFF, '2027-01-05')!, 'lundi')
    habille(<EcoleTropLoinAPied journee={journee} />)

    expect(
      screen.getByText(fr.trajets.ecoleTropLoin.replace('{minutes}', '28').replace('{max}', '10')),
    ).toBeDefined()
  })

  it('ne dit rien d’une journée dont l’école est à portée de marche ou sans l’avoir à pied', () => {
    const journee = trajetsDuJour(contexteEnfant(enfant('c1'), LEITRENGERHAFF, '2026-10-05')!, 'lundi')
    const { container } = habille(<EcoleTropLoinAPied journee={journee} />)

    expect(container.textContent).toBe('')
  })
})

describe('AvisChangement, consigne pour l’agenda', () => {
  const changement = () =>
    changementDeLaSemaine(semaineEnfant(contexteEnfant(enfant('c1'), LEITRENGERHAFF, '2027-01-04')!))

  it('dit de mettre à jour l’agenda quand l’appareil en connaît un chez Google', () => {
    habille(<AvisChangement changement={changement()} agenda="google" />)
    expect(screen.getByText(fr.changement.agendaGoogle)).toBeDefined()
    expect(screen.queryByText(fr.changement.agendaIcs)).toBeNull()
  })

  it('reste neutre quand rien ne dit si un fichier a été importé', () => {
    habille(<AvisChangement changement={changement()} agenda="ics" />)
    expect(screen.getByText(fr.changement.agendaIcs)).toBeDefined()
    expect(screen.queryByText(fr.changement.agendaGoogle)).toBeNull()
  })

  it('n’ajoute rien là où aucune consigne d’agenda n’est demandée', () => {
    habille(<AvisChangement changement={changement()} />)
    expect(screen.queryByText(fr.changement.agendaGoogle)).toBeNull()
    expect(screen.queryByText(fr.changement.agendaIcs)).toBeNull()
  })
})

describe('AvisChangement, sur toute la semaine', () => {
  it('étiquette de ses jours le trajet dont l’heure change d’un jour à l’autre', () => {
    const tontelerwee = jeu.adresses
      .map(([iRue, numero, iLoc, , lat, lon]) => ({
        libelle: `${numero}, ${jeu.rues[iRue]}`,
        localite: jeu.localites[iLoc],
        coord: [lat, lon] as [number, number],
      }))
      .find((a) => a.libelle === '1, Tontelerwee')!
    const changement = changementDeLaSemaine(semaineEnfant(contexteEnfant(enfant('c1'), tontelerwee, '2027-01-04')!))
    habille(<AvisChangement changement={changement} />)

    const midi = fr.trajets['retour-midi']
    expect(screen.getByText(`${midi} (${fr.joursEnLigne.mardi}, ${fr.joursEnLigne.jeudi})`)).toBeDefined()
    expect(screen.getByText(`${midi} (${fr.joursEnLigne.lundi}, ${fr.joursEnLigne.mercredi}, ${fr.joursEnLigne.vendredi})`)).toBeDefined()
    expect(screen.getByText(fr.trajets['aller-matin'])).toBeDefined()
  })

  it('nomme le trajet que le parent assure désormais lui-même', () => {
    const dikrecher = jeu.adresses
      .map(([iRue, numero, iLoc, , lat, lon]) => ({
        libelle: `${numero}, ${jeu.rues[iRue]}`,
        localite: jeu.localites[iLoc],
        coord: [lat, lon] as [number, number],
      }))
      .find((a) => a.libelle === '45, Dikrecherstrooss')!
    const e: Enfant = { ...enfant('c2'), repas: semaine<RepasMidi>('dillendapp'), periscolaireMidi: true, periscolaireHorsMidi: true }
    habille(<AvisChangement changement={changementDeLaSemaine(semaineEnfant(contexteEnfant(e, dikrecher, '2027-01-04')!))} />)

    const soir = fr.trajets['retour-soir']
    const jours = (...j: ('lundi' | 'mardi' | 'mercredi' | 'jeudi' | 'vendredi')[]) =>
      j.map((x) => fr.joursEnLigne[x]).join(', ')
    expect(screen.getByText(`${soir} (${jours('lundi', 'mercredi', 'vendredi')})`)).toBeDefined()
    expect(screen.getByText(fr.changement.manquants.replace('{date}', '4 janvier 2027'))).toBeDefined()
    const manque = screen.getByText(`${soir} (${jours('mardi', 'jeudi')})`)
    expect(estVisible(manque)).toBe(true)
  })

  it('met chaque déplacement à assurer sur sa ligne, sans étiquette majuscule au milieu d’une phrase', () => {
    const changement = {
      ...changementDeLaSemaine([
        {
          jour: 'lundi',
          trajets: [],
          manquants: [],
          incertitudes: [],
          jourDEcoleDuCampus: true,
          changement: {
            du: '2027-01-04',
            jusquau: '2027-01-29',
            avantJusquau: '2026-12-18',
            modes: { avant: 'bus', apres: 'bus' },
            mode: null,
            ecole: null,
            trajets: [],
            manquants: [{ type: 'retour-midi' }, { type: 'retour-soir' }],
          },
        },
      ])!,
    }
    habille(<AvisChangement changement={changement} />)

    const titre = screen.getByText(fr.changement.manquants.replace('{date}', '4 janvier 2027'))
    const liste = within(titre).getByRole('list')
    expect(estVisible(liste)).toBe(true)
    const lignes = within(liste).getAllByRole('listitem').map((li) => li.textContent)
    expect(lignes).toEqual([fr.trajets['retour-midi'], fr.trajets['retour-soir']])
  })
})

describe('AvisChangement', () => {
  it('lit l’ancien et le nouveau sur deux lignes datées, côté famille seulement', () => {
    const changement = trajetsDuJour(contexteEnfant(enfant('c2'), HUTTANGE, '2027-01-05')!, 'lundi').changement
    habille(<AvisChangement changement={changement} />)

    expect(screen.getByText(new RegExp(`^Jusqu'au 18 décembre 2026 : .*07:55`))).toBeDefined()
    expect(screen.getByText(new RegExp(`^Dès le 4 janvier 2027 : .*07:25`))).toBeDefined()
    expect(screen.getAllByText(/07:25 depuis /).length).toBeGreaterThan(0)
    expect(screen.queryAllByText(/→/)).toHaveLength(0)
  })

  it('dit « à pied » ou « pas de bus » quand un côté n’a pas de trajet, jamais « aucun trajet »', () => {
    const marche = trajetsDuJour(contexteEnfant(enfant('c4'), LEITRENGERHAFF, '2027-01-05')!, 'lundi').changement
    const { container } = habille(<AvisChangement changement={marche} />)

    expect(container.textContent).not.toMatch(/aucun trajet/i)
  })
})
