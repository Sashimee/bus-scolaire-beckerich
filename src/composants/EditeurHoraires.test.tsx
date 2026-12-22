/**
 * Corriger un horaire quand la base garde le plan d'une autre période.
 *
 * Le serveur refuse (409 `plan-different-publie`) d'écraser en silence ce plan. L'éditeur
 * disait « Rechargez la page », ce qu'aucun rechargement ne résout : il doit nommer les
 * deux périodes, demander une confirmation, et ne renvoyer avec `remplacerAutrePlan`
 * qu'après elle.
 */
import { describe, expect, it, vi } from 'vitest'
import { act, render, screen } from '@testing-library/react'
import { EditeurHoraires } from './EditeurHoraires'
import { FournisseurTraduction } from '../i18n'
import { FournisseurRechargement } from '../rechargement-contexte'
import { ErreurEdition } from '../lib/edition'
import fr from '../i18n/fr.json'
import type { SessionCompte } from '../lib/comptes'

Object.defineProperty(navigator, 'languages', { value: ['fr'], configurable: true })

const session = { jeton: 'j', capacites: ['horaires'] } as unknown as SessionCompte

const monter = (publier: (...a: any[]) => Promise<void>) =>
  render(
    <FournisseurTraduction>
      <FournisseurRechargement>
        <EditeurHoraires session={session} publier={publier as never} />
      </FournisseurRechargement>
    </FournisseurTraduction>,
  )

const retoucherPremiereHeure = () => {
  const champ = document.querySelector('input[type="time"]') as HTMLInputElement
  const nouvelle = champ.value === '07:01' ? '07:02' : '07:01'
  act(() => {
    Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')!.set!.call(champ, nouvelle)
    champ.dispatchEvent(new Event('input', { bubbles: true }))
  })
}

const cliquer = async (nom: string | RegExp) => {
  await act(async () => {
    screen.getByRole('button', { name: nom }).click()
  })
}

const refus = new ErreurEdition('plan-different-publie', {
  publieDepuis: '2025-09-15',
  recu: '2027-01-04',
})

describe('plan publié d’une autre période', () => {
  it('nomme les deux périodes, puis renvoie avec « remplacerAutrePlan » après confirmation', async () => {
    vi.spyOn(window, 'confirm').mockReturnValue(true)
    const publier = vi.fn().mockRejectedValueOnce(refus).mockResolvedValueOnce(undefined)
    monter(publier)
    retoucherPremiereHeure()

    await cliquer(fr.commune.publierPlan)

    expect(publier).toHaveBeenCalledTimes(1)
    expect(publier.mock.calls[0][3]).toBe(false)
    expect(screen.getByText(fr.commune.autrePeriodeTitre)).toBeDefined()
    expect(screen.getByText(/commence le 2025-09-15.*commence le 2027-01-04/)).toBeDefined()
    expect(screen.queryByText(fr.commune.erreur.conflit)).toBeNull()

    await cliquer(/Oui, remplacer le plan du 2025-09-15/)

    expect(publier).toHaveBeenCalledTimes(2)
    expect(publier.mock.calls[1][3]).toBe(true)
    expect(screen.getByText(fr.commune.planPublie)).toBeDefined()
    expect(screen.queryByText(fr.commune.autrePeriodeTitre)).toBeNull()
  })

  it('ne renvoie rien quand l’agent renonce', async () => {
    vi.spyOn(window, 'confirm').mockReturnValue(true)
    const publier = vi.fn().mockRejectedValue(refus)
    monter(publier)
    retoucherPremiereHeure()
    await cliquer(fr.commune.publierPlan)

    await cliquer(fr.commune.autrePeriodeRenoncer)

    expect(publier).toHaveBeenCalledTimes(1)
    expect(screen.queryByText(fr.commune.autrePeriodeTitre)).toBeNull()
  })
})
