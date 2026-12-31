import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { FournisseurTraduction } from '../i18n'
import fr from '../i18n/fr.json'
import { chargerDictionnaire } from '../i18n/dictionnaires'
import { enregistrerLangue } from '../lib/stockage'

Object.defineProperty(navigator, 'languages', { value: ['fr'], configurable: true })

import { RetardsEdition } from './RetardsEdition'

const textes = fr.retardsCommune
const session = { jeton: 'x', capacites: ['perturbations'] } as never
const fetchSimule = vi.fn()
const confirmer = vi.fn()

const signalement = {
  service: 'service-inconnu',
  jour: '2027-01-04',
  minutes: 10,
  plusieurs: false,
  signale_le: '2027-01-04T06:40:00.000Z',
  mis_a_jour_le: '2027-01-04T06:42:00.000Z',
  notifications: 1,
  annule_par: null,
  statut: 'actif',
}

const reponse = (corps: unknown, ok = true) => ({ ok, json: async () => corps })

const monter = () =>
  render(
    <MemoryRouter>
      <FournisseurTraduction>
        <RetardsEdition session={session} />
      </FournisseurTraduction>
    </MemoryRouter>,
  )

const boutonRetirer = () => screen.queryByRole('button', { name: textes.retirer })
const suppressions = () => fetchSimule.mock.calls.filter(([, o]) => o?.method === 'DELETE')

beforeEach(() => {
  localStorage.clear()
  fetchSimule.mockReset()
  confirmer.mockReset()
  vi.stubGlobal('fetch', fetchSimule)
  vi.stubGlobal('confirm', confirmer)
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe('RetardsEdition', () => {
  it('liste les signalements et ne propose de retirer que ceux en cours', async () => {
    fetchSimule.mockResolvedValue(
      reponse({
        retards: [
          signalement,
          {
            ...signalement,
            jour: '2027-01-03',
            plusieurs: true,
            statut: 'annule',
            annule_par: 'Agent',
          },
        ],
      }),
    )
    monter()

    expect(await screen.findByText(textes.statut.actif)).toBeTruthy()
    expect(screen.getByText(textes.statut.annule)).toBeTruthy()
    expect(screen.getByText('Retiré par Agent')).toBeTruthy()
    expect(screen.getByText(fr.retards.signaleUn)).toBeTruthy()
    expect(screen.getByText(fr.retards.signalePlusieurs)).toBeTruthy()
    expect(screen.getByText('4 janvier 2027 : signalé à 07:40, mis à jour à 07:42')).toBeTruthy()
    expect(screen.getAllByRole('button', { name: textes.retirer })).toHaveLength(1)
  })

  it('écrit le jour dans la langue de l’application, pas au format de la machine', async () => {
    enregistrerLangue('de')
    await chargerDictionnaire('de')
    fetchSimule.mockResolvedValue(reponse({ retards: [signalement] }))
    monter()

    expect(await screen.findByText(/^4\. Januar 2027/)).toBeTruthy()
    expect(screen.queryByText(/2027-01-04/)).toBeNull()
  })

  it('dit que le nombre compte des envois, pas des appareils atteints', async () => {
    fetchSimule.mockResolvedValue(reponse({ retards: [signalement] }))
    monter()

    const ligne = await screen.findByText(/signalement : 1\./)
    expect(ligne.textContent).toBe(
      'Envois de notifications déclenchés pour ce signalement : 1. Ce n’est pas un nombre d’appareils : un envoi peut n’en atteindre aucun.',
    )
  })

  it('dit quand aucun signalement n’est gardé', async () => {
    fetchSimule.mockResolvedValue(reponse({ retards: [] }))
    monter()
    expect(await screen.findByText(textes.vide)).toBeTruthy()
  })

  it('dit l’échec de lecture sans annoncer une liste vide', async () => {
    fetchSimule.mockRejectedValue(new TypeError('réseau'))
    monter()
    expect((await screen.findByRole('alert')).textContent).toBe(textes.echec)
    expect(screen.queryByText(textes.vide)).toBeNull()
  })

  it('dit quand le compte n’a pas le droit', async () => {
    fetchSimule.mockResolvedValue(reponse({ erreur: 'capacite-refusee' }, false))
    monter()
    expect((await screen.findByRole('alert')).textContent).toBe(textes.droits)
  })

  it('ne retire rien sans confirmation', async () => {
    fetchSimule.mockResolvedValue(reponse({ retards: [signalement] }))
    confirmer.mockReturnValue(false)
    monter()

    await screen.findByText(textes.statut.actif)
    fireEvent.click(boutonRetirer()!)

    expect(confirmer).toHaveBeenCalledOnce()
    expect(suppressions()).toHaveLength(0)
  })

  it('après un retrait refusé, le dit et relit l’état du serveur', async () => {
    let lectures = 0
    fetchSimule.mockImplementation(async (_url: string, o?: { method?: string }) => {
      if (o?.method === 'DELETE') return reponse({ erreur: 'retard-inconnu-ou-termine' }, false)
      lectures++
      return reponse({
        retards: [{ ...signalement, statut: lectures > 1 ? 'termine' : 'actif' }],
      })
    })
    confirmer.mockReturnValue(true)
    monter()

    await screen.findByText(textes.statut.actif)
    fireEvent.click(boutonRetirer()!)

    expect(await screen.findByText(textes.statut.termine)).toBeTruthy()
    expect(screen.getByRole('alert').textContent).toBe(textes.dejaClos)
    expect(boutonRetirer()).toBeNull()
    expect(suppressions()).toHaveLength(1)
  })
})
