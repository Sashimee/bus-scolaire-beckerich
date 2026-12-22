/**
 * La fiche d'un enfant, semaine entière.
 *
 * C'est l'écran qu'un parent imprime et colle sur le frigo, et le seul endroit où les
 * cinq journées se lisent d'affilée. Deux façons de le rendre inutile sans que rien ne
 * casse : perdre un jour en route, et servir cinq journées vides à l'enfant qui n'a
 * aucun bus à prendre — ce qui se lit comme une panne, pas comme une bonne nouvelle.
 */
import { useEffect, useRef } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { Semaine } from './Semaine'
import { FournisseurFoyer, useFoyer } from '../etat'
import { FournisseurTraduction } from '../i18n'
import { FournisseurUrgences } from '../urgences-contexte'
import { FournisseurRechargement } from '../rechargement-contexte'
import { FournisseurInstallation } from '../installation-contexte'
import fr from '../i18n/fr.json'
import { AM_KIEM } from '../lib/fixtures-etat/adresses'
import { contexteEnfant, trajetsDuJour } from '../lib/plan'
import { planAu, remplacerPlan, restaurerPlansEmbarques } from '../lib/donnees'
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

/** À deux pas de l'école de Beckerich : l'arrêt le plus proche EST l'école. */
const DEVANT_LECOLE: Adresse = {
  libelle: 'Dikrecherstrooss',
  localite: 'Beckerich',
  coord: [49.7312, 5.8829],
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
          <FournisseurUrgences>
            <FournisseurFoyer>
              <FournisseurInstallation>
                <Amorce foyer={foyer} />
                <Routes>
                  <Route path="/enfant/:id" element={<Semaine />} />
                </Routes>
              </FournisseurInstallation>
            </FournisseurFoyer>
          </FournisseurUrgences>
        </FournisseurRechargement>
      </FournisseurTraduction>
    </MemoryRouter>,
  )
}

/** La carte d'un jour à l'écran. La fiche à imprimer, elle, n'a pas de titres. */
const carteDuJour = (jour: string) =>
  screen.getByRole('heading', { level: 3, name: jour }).closest('section')!

/** Ce que l'écran montre, la fiche imprimable (`.fiche`) exclue : elle porte la même copie. */
const surEcran = (texte: string) =>
  screen.queryAllByText(texte).filter((e) => !e.closest('.fiche'))

const TITRE_AVIS = fr.changement.titre.replace('{date}', '4 janvier 2027')

const MIA = enfant('mia', 'Mia', 'c2')
const TOM = enfant('tom', 'Tom', 'c4')
const NOE = enfant('noe', 'Noé', 'precoce')

describe('la semaine d’un enfant qui prend le bus', () => {
  it('donne les cinq jours, chacun avec ses trajets', () => {
    monter({ adresse: HOVELANGE, enfants: [MIA] }, 'mia')

    for (const jour of [fr.jours.lundi, fr.jours.mardi, fr.jours.mercredi, fr.jours.jeudi]) {
      expect(carteDuJour(jour)).toBeDefined()
    }

    // Le lundi de Mia : départ à 07:45, retour de midi à 12:25.
    const lundi = within(carteDuJour(fr.jours.lundi))
    expect(lundi.getByText('07:45')).toBeDefined()
    expect(lundi.getByText('12:25')).toBeDefined()
  })

  it('nomme l’arrêt le plus proche et le temps de marche', () => {
    monter({ adresse: HOVELANGE, enfants: [MIA] }, 'mia')

    expect(screen.getByText(fr.enfant.arretLePlusProche)).toBeDefined()
  })

  /*
   * Deux fois, et c'est voulu : celui qui y pense en arrivant le trouve en haut, celui
   * qui a d'abord lu sa semaine le trouve en repartant. Un lien discret en pied de page
   * ne se voyait ni dans un cas ni dans l'autre.
   */
  it('propose l’agenda en haut et en bas de la fiche', () => {
    monter({ adresse: HOVELANGE, enfants: [MIA] }, 'mia')

    expect(screen.getAllByRole('link', { name: fr.agenda.lienDepuisFiche })).toHaveLength(2)
  })
})

/*
 * L'enfant dont l'école est à cent mètres n'a pas de bus. Cinq journées vides répétées
 * cinq fois se lisent comme une panne de l'application ; il faut le dire une fois, en
 * clair, et se taire ensuite.
 */
describe('l’enfant qui va à l’école à pied', () => {
  it('le dit une fois plutôt que d’aligner cinq journées vides', () => {
    monter({ adresse: DEVANT_LECOLE, enfants: [TOM] }, 'tom')

    expect(screen.getByText(fr.enfant.aPied)).toBeDefined()
    expect(screen.queryByRole('heading', { level: 3, name: fr.jours.lundi })).toBeNull()
  })

  it('ne propose pas l’agenda : il n’y aurait aucun horaire à y mettre', () => {
    monter({ adresse: DEVANT_LECOLE, enfants: [TOM] }, 'tom')

    expect(screen.queryAllByRole('link', { name: fr.agenda.lienDepuisFiche })).toHaveLength(0)
  })
})

/*
 * Le jour de la bascule, l'enfant qui n'avait pas de bus et n'en a toujours pas n'a rien
 * à lire : c'est celui dont l'école change sous ses pieds qui doit être prévenu, et il
 * n'a aucun trajet où l'écrire. L'avis passe donc par la fiche elle-même.
 */
describe('l’enfant dont l’école change au campus et qui y va à pied', () => {
  afterEach(() => vi.useRealTimers())

  it('est prévenu du changement, même sans aucun trajet', () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date(2027, 0, 5, 8, 0))
    monter({ adresse: AM_KIEM, enfants: [enfant('lea', 'Léa', 'c1')] }, 'lea')

    expect(screen.getByText(fr.enfant.aPied)).toBeDefined()
    expect(surEcran(TITRE_AVIS)).toHaveLength(1)
  })

  it('l’est dès 14 jours avant la bascule, pas plus tôt', () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date(2026, 11, 18, 8, 0))
    monter({ adresse: AM_KIEM, enfants: [enfant('lea', 'Léa', 'c1')] }, 'lea')
    expect(surEcran(TITRE_AVIS)).toHaveLength(0)
    expect(screen.queryAllByText(TITRE_AVIS)).toHaveLength(0)
    cleanup()

    vi.setSystemTime(new Date(2026, 11, 21, 8, 0))
    monter({ adresse: AM_KIEM, enfants: [enfant('lea', 'Léa', 'c1')] }, 'lea')
    expect(surEcran(TITRE_AVIS)).toHaveLength(1)
  })

  it('dit ce qui change, avec son propre titre et la fin de l’avis', () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date(2027, 0, 5, 8, 0))
    monter({ adresse: AM_KIEM, enfants: [enfant('lea', 'Léa', 'c1')] }, 'lea')

    const avant = (texte: string) =>
      fr.changement.avant.replace('{date}', '18 décembre 2026').replace('{texte}', texte)
    const apres = (texte: string) =>
      fr.changement.apres.replace('{date}', '4 janvier 2027').replace('{texte}', texte)
    expect(surEcran(avant(fr.changement.modeBus))).not.toHaveLength(0)
    expect(surEcran(apres(fr.changement.modePied))).not.toHaveLength(0)
    expect(surEcran(fr.changement.fenetre.replace('{date}', '31 janvier 2027'))).toHaveLength(1)
  })
})

/*
 * Le samedi qui précède la bascule, le parent prépare sa semaine : l'en-tête de la fiche
 * doit parler de la semaine du lundi 4, pas du samedi 2, qui est encore celui de l'ancien
 * plan. Un enfant de C1 d'Oberpallen y allait « à pied » faute d'une école plus loin.
 */
describe('la fiche lue le samedi avant la bascule', () => {
  const TONTELERWEE: Adresse = {
    libelle: '1, Tontelerwee',
    localite: 'Oberpallen',
    coord: [49.73004, 5.84092],
  }
  afterEach(() => vi.useRealTimers())

  it('parle du campus et de ses heures, jamais d’une marche à pied', () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date(2027, 0, 2, 9, 0))
    monter({ adresse: TONTELERWEE, enfants: [enfant('lea', 'Léa', 'c1')] }, 'lea')

    const ctx = contexteEnfant(enfant('lea', 'Léa', 'c1'), TONTELERWEE, '2027-01-04')!
    const heure = trajetsDuJour(ctx, 'lundi').trajets.find((t) => t.concerneParent)!.depart.heure!
    expect(screen.queryAllByText(fr.enfant.aPied)).toHaveLength(0)
    expect(screen.getByText(fr.enfant.arretLePlusProche)).toBeDefined()
    expect(within(carteDuJour(fr.jours.lundi)).getAllByText(heure).length).toBeGreaterThan(0)
    expect(screen.queryAllByText(fr.impression.aPied)).toHaveLength(0)
  })
})

describe('les étiquettes du midi, le samedi avant la bascule', () => {
  afterEach(() => {
    vi.useRealTimers()
    restaurerPlansEmbarques()
  })

  it('suivent les après-midi du plan de la semaine montrée, pas ceux du samedi', () => {
    const campus = structuredClone(planAu('2027-01-04'))
    campus.horairesEcole.jours.apresMidi = ['lundi']
    remplacerPlan(campus)
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date(2027, 0, 2, 9, 0))
    const lea = { ...enfant('lea', 'Léa', 'c2'), periscolaireMidi: true }
    lea.repas = { ...lea.repas, lundi: 'dillendapp', mercredi: 'dillendapp' }
    monter({ adresse: HOVELANGE, enfants: [lea] }, 'lea')

    expect(within(carteDuJour(fr.jours.lundi)).queryAllByText(fr.midi.relaisCourt)).toHaveLength(1)
    expect(within(carteDuJour(fr.jours.mercredi)).queryAllByText(fr.midi.relaisCourt)).toHaveLength(0)
  })
})

/*
 * Le précoce n'a pas de transport scolaire, mais les courses du plan passent par son
 * village et par son école : le moteur en trouvait quatre par jour, et l'écran les
 * affichait. Une réponse fausse est pire qu'une réponse absente. R65.
 */
describe('l’enfant d’un cycle sans transport scolaire', () => {
  it('dit qu’il n’y a pas de bus, et n’affiche aucun horaire', () => {
    monter({ adresse: HOVELANGE, enfants: [NOE] }, 'noe')

    expect(screen.getByText(fr.enfant.sansTransport.replace('{cycle}', fr.cycles.precoce)))
      .toBeDefined()
    expect(screen.queryByRole('heading', { level: 3, name: fr.jours.lundi })).toBeNull()
    expect(screen.queryByText('07:44')).toBeNull()
  })

  it('ne propose pas l’agenda : il n’y aurait aucun horaire à y mettre', () => {
    monter({ adresse: HOVELANGE, enfants: [NOE] }, 'noe')

    expect(screen.queryAllByRole('link', { name: fr.agenda.lienDepuisFiche })).toHaveLength(0)
  })
})

describe('une fiche demandée pour un enfant qui n’existe pas', () => {
  it('le dit au lieu de rester blanche', () => {
    monter({ adresse: HOVELANGE, enfants: [MIA] }, 'inconnu')

    expect(screen.getByText(fr.enfant.aucun)).toBeDefined()
  })
})
