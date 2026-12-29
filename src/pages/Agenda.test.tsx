/**
 * Ce que le compte rendu de synchronisation dit, et ce qu'il taisait.
 *
 * `synchroniserEnfant` a toujours renvoyé `echecs` ; la page ne lisait que `ecrits`. Un
 * rendez-vous refusé pour lui-même — corps rejeté, quota — se soldait donc par « 3
 * rendez-vous écrits », annoncé comme une réussite pleine. Sans conséquence tant que
 * rien n'échoue, trompeur le jour où quelque chose échoue : c'est la définition d'une
 * régression silencieuse, et c'est pourquoi ce test existe.
 */
import { describe, expect, it, vi } from 'vitest'
import { act, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import fr from '../i18n/fr.json'
import type { Adresse, Enfant, Foyer, Jour, RepasMidi } from '../lib/types'
import { JOURS } from '../lib/types'

Object.defineProperty(navigator, 'languages', { value: ['fr'], configurable: true })
Object.defineProperty(navigator, 'language', { value: 'fr', configurable: true })

/**
 * L'intégration Google, simulée entièrement.
 *
 * Sans `VITE_ID_CLIENT_GOOGLE`, le bloc n'apparaît même pas ; et le vrai module parle à
 * Google. On garde `evenementsEnfant`, qui est du calcul pur, et on ne remplace que la
 * couche réseau — ce qu'on veut éprouver ici est la page, pas le protocole.
 */
const resultat = vi.hoisted(
  (): { agenda: string; ecrits: number; supprimes: number; echecs: number; nettoyageEchoue?: boolean } => ({
    agenda: 'Bus scolaire — Léa',
    ecrits: 3,
    supprimes: 0,
    echecs: 0,
  }),
)
const appelsSynchro = vi.hoisted(() => [] as { id: string; evenements: number; connus: string[] }[])

vi.mock('../lib/agenda/google', () => ({
  googleConfigure: () => true,
  chargerJeton: () => 'jeton',
  jetonValide: async () => 'jeton',
  terminerConnexion: async () => false,
  oublierJeton: () => {},
  demarrerConnexion: async () => {},
  synchroniserEnfant: async (_jeton: string, enfant: { id: string }, evenements: unknown[], connus: string[]) => {
    appelsSynchro.push({ id: enfant.id, evenements: evenements.length, connus })
    // Noé (précoce) n'a rien à écrire : seul son nettoyage compte.
    return enfant.id === 'b' ? { ...resultat, ecrits: 0 } : resultat
  },
}))

const HOVELANGE: Adresse = { libelle: 'Hovelange 1', localite: 'Hovelange', coord: [49.7228, 5.9049] }

const grille = <T,>(v: T) => Object.fromEntries(JOURS.map((j) => [j, v])) as Record<Jour, T>

const LEA: Enfant = {
  id: 'a',
  prenom: 'Léa',
  cycle: 'c2',
  repas: grille<RepasMidi>('maison'),
  bus: grille('aller-retour' as const),
  periscolaireMidi: false,
  periscolaireHorsMidi: false,
  dillendappDepuis: grille<string | null>(null),
  dillendappJusqua: grille<string | null>(null),
  adresses: {},
}

const FOYER: Foyer = { adresse: HOVELANGE, enfants: [LEA] }

/** Pose le foyer avant le montage : `etat.tsx` le relit depuis `localStorage`. */
function monter(foyer: Foyer = FOYER) {
  appelsSynchro.length = 0
  Object.assign(resultat, { ecrits: 3, supprimes: 0, echecs: 0, nettoyageEchoue: undefined })
  const contenu = new Map<string, string>([['bus-beckerich.foyer', JSON.stringify(foyer)]])
  vi.stubGlobal('localStorage', {
    getItem: (c: string) => contenu.get(c) ?? null,
    setItem: (c: string, v: string) => void contenu.set(c, v),
    removeItem: (c: string) => void contenu.delete(c),
  })
  return contenu
}

async function afficher() {
  const { Agenda } = await import('./Agenda')
  const { FournisseurFoyer } = await import('../etat')
  const { FournisseurTraduction } = await import('../i18n')
  const { FournisseurUrgences } = await import('../urgences-contexte')

  render(
    <MemoryRouter initialEntries={['/agenda']}>
      <FournisseurTraduction>
        <FournisseurUrgences>
          <FournisseurFoyer>
            <Agenda />
          </FournisseurFoyer>
        </FournisseurUrgences>
      </FournisseurTraduction>
    </MemoryRouter>,
  )
  // La reprise de session est asynchrone : sans ce tour de boucle, React se plaint
  // d'une mise à jour hors `act` et l'écran testé n'est pas celui qui s'affiche.
  await act(async () => {})
}

const synchroniser = async () => {
  const bouton = screen.getByRole('button', { name: fr.agenda.googleSynchroniser })
  await act(async () => {
    bouton.click()
  })
}

const attendu = (modele: string, nombre: number, autres: Record<string, string | number> = {}) =>
  Object.entries({ nombre, ...autres }).reduce(
    (texte, [cle, valeur]) => texte.replace(`{${cle}}`, String(valeur)),
    modele,
  )

describe('compte rendu de la synchronisation Google', () => {
  it('annonce les rendez-vous écrits', async () => {
    monter()
    Object.assign(resultat, { ecrits: 3, echecs: 0 })
    await afficher()
    await synchroniser()

    expect(screen.getByText(attendu(fr.agenda.googleFait, 3, { enfants: 1 }))).toBeDefined()
    expect(screen.queryByText(fr.agenda.googleEchecsTitre)).toBeNull()
  })

  it('ne tait pas les rendez-vous que Google a refusés', async () => {
    monter()
    Object.assign(resultat, { ecrits: 1, echecs: 2 })
    await afficher()
    await synchroniser()

    expect(screen.getByText(fr.agenda.googleEchecsTitre)).toBeDefined()
    expect(screen.getByText(attendu(fr.agenda.googleEchecs, 2))).toBeDefined()
  })

  it('reste utilisable pour un foyer dont plus aucun enfant n’a de bus, pour retirer ses séries', async () => {
    // L'enfant du précoce n'a pas de bus : c'est le cas du foyer qui perd le sien au campus.
    monter({ ...FOYER, enfants: [{ ...LEA, cycle: 'precoce' }] })
    Object.assign(resultat, { ecrits: 0, supprimes: 2, echecs: 0 })
    await afficher()

    const bouton = screen.getByRole('button', { name: fr.agenda.googleSynchroniser }) as HTMLButtonElement
    expect(bouton.disabled).toBe(false)
    await synchroniser()

    expect(appelsSynchro).toEqual([{ id: 'a', evenements: 0, connus: ['a'] }])
    expect(screen.getByText(attendu(fr.agenda.googleSupprimes, 2))).toBeDefined()
    // Rien n'a été écrit : on ne dit pas « 0 rendez-vous écrits pour 0 enfant ».
    expect(screen.queryByText(/0 rendez-vous écrits/)).toBeNull()
  })

  it('ne compte que les enfants dont des rendez-vous ont été écrits', async () => {
    monter({ ...FOYER, enfants: [LEA, { ...LEA, id: 'b', prenom: 'Noé', cycle: 'precoce' }] })
    Object.assign(resultat, { ecrits: 3, supprimes: 1, echecs: 0 })
    await afficher()
    await synchroniser()

    expect(appelsSynchro.map((a) => a.id)).toEqual(['a', 'b'])
    expect(appelsSynchro[0].connus).toEqual(['a', 'b'])
    const compteRendu = screen.getByText(/rendez-vous écrits/).textContent
    expect(compteRendu).toContain(attendu(fr.agenda.googleFait, 3, { enfants: 1 }))
    expect(compteRendu).toContain(attendu(fr.agenda.googleSupprimes, 2))
  })

  it('dit pour quel enfant le nettoyage a échoué', async () => {
    monter()
    Object.assign(resultat, { ecrits: 3, nettoyageEchoue: true })
    await afficher()
    await synchroniser()

    expect(screen.getByText(attendu(fr.agenda.googleNettoyageEchec, 0, { prenoms: 'Léa' }))).toBeDefined()
  })
})
