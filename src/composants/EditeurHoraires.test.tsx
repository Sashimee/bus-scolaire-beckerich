/**
 * Corriger un horaire quand la base garde le plan d'une autre période.
 *
 * Le serveur refuse (409 `plan-different-publie`) d'écraser en silence ce plan. L'éditeur
 * disait « Rechargez la page », ce qu'aucun rechargement ne résout : il doit nommer les
 * deux périodes, demander une confirmation, et ne renvoyer avec `remplacerPlanDu` (la
 * date que l'agent a lue) qu'après elle.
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

const poserHeure = (rang: number, valeur: string) => {
  const champ = document.querySelectorAll('input[type="time"]')[rang] as HTMLInputElement
  act(() => {
    Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')!.set!.call(champ, valeur)
    champ.dispatchEvent(new Event('input', { bubbles: true }))
  })
}

const retoucherPremiereHeure = () => poserHeure(0, '03:33')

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
  // `confirm()` n'existe pas sous jsdom : sans ce double, le bouton « Publier » ne
  // déclencherait jamais rien. C'est la confirmation d'avant l'envoi, pas la nôtre.
  const accepterLaConfirmationNavigateur = () => vi.spyOn(window, 'confirm').mockReturnValue(true)

  it('nomme les deux périodes, puis renvoie la date lue après confirmation', async () => {
    accepterLaConfirmationNavigateur()
    const publier = vi.fn().mockRejectedValueOnce(refus).mockResolvedValueOnce(undefined)
    monter(publier)
    retoucherPremiereHeure()

    await cliquer(fr.commune.publierPlan)

    expect(publier).toHaveBeenCalledTimes(1)
    expect(publier.mock.calls[0][3]).toBeUndefined()
    expect(screen.getByText(fr.commune.autrePeriodeTitre)).toBeDefined()
    expect(screen.getByText(/commence le 15 septembre 2025.*commence le 4 janvier 2027/)).toBeDefined()
    expect(screen.queryByText(fr.commune.erreur.conflit)).toBeNull()

    await cliquer(/Oui, remplacer le plan du 15 septembre 2025/)

    expect(publier).toHaveBeenCalledTimes(2)
    expect(publier.mock.calls[1][3]).toBe('2025-09-15')
    expect(screen.getByText(fr.commune.planPublie)).toBeDefined()
    expect(screen.queryByText(fr.commune.autrePeriodeTitre)).toBeNull()
  })

  it('ne renvoie rien quand l’agent renonce', async () => {
    accepterLaConfirmationNavigateur()
    const publier = vi.fn().mockRejectedValue(refus)
    monter(publier)
    retoucherPremiereHeure()
    await cliquer(fr.commune.publierPlan)

    await cliquer(fr.commune.autrePeriodeRenoncer)

    expect(publier).toHaveBeenCalledTimes(1)
    expect(screen.queryByText(fr.commune.autrePeriodeTitre)).toBeNull()
  })

  it('met le focus sur la demande et fait du refus le bouton principal', async () => {
    accepterLaConfirmationNavigateur()
    monter(vi.fn().mockRejectedValue(refus))
    retoucherPremiereHeure()
    await cliquer(fr.commune.publierPlan)

    expect(document.activeElement).toBe(screen.getByRole('alertdialog'))
    expect(screen.getByRole('button', { name: fr.commune.autrePeriodeRenoncer }).className).toContain(
      'bouton--primaire',
    )
    expect(screen.getByRole('button', { name: /Oui, remplacer/ }).className).not.toContain('bouton--primaire')
  })

  it('retire la demande dès qu’une heure est retouchée : la confirmation ne vaut que pour ce qu’elle a montré', async () => {
    accepterLaConfirmationNavigateur()
    monter(vi.fn().mockRejectedValue(refus))
    retoucherPremiereHeure()
    await cliquer(fr.commune.publierPlan)
    expect(screen.getByText(fr.commune.autrePeriodeTitre)).toBeDefined()

    poserHeure(1, '09:09')

    expect(screen.queryByText(fr.commune.autrePeriodeTitre)).toBeNull()
  })

  it('n’envoie qu’une publication quand on clique deux fois pendant l’attente', async () => {
    accepterLaConfirmationNavigateur()
    let finir!: () => void
    const publier = vi.fn().mockReturnValue(new Promise<void>((ok) => (finir = ok)))
    monter(publier)
    retoucherPremiereHeure()

    await cliquer(fr.commune.publierPlan)
    const enCours = screen.getByRole('button', { name: fr.commun.chargement }) as HTMLButtonElement
    expect(enCours.disabled).toBe(true)
    await act(async () => {
      enCours.click()
    })

    expect(publier).toHaveBeenCalledTimes(1)
    await act(async () => finir())
  })

  it('n’envoie qu’un remplacement quand on reclique « Oui, remplacer » pendant l’attente', async () => {
    accepterLaConfirmationNavigateur()
    let finir!: () => void
    const publier = vi
      .fn()
      .mockRejectedValueOnce(refus)
      .mockReturnValueOnce(new Promise<void>((ok) => (finir = ok)))
    monter(publier)
    retoucherPremiereHeure()
    await cliquer(fr.commune.publierPlan)

    const remplacer = screen.getByRole('button', { name: /Oui, remplacer/ }) as HTMLButtonElement
    await act(async () => {
      remplacer.click()
    })
    // La demande se retire dès l'envoi ; si elle restait affichée, le bouton devrait être
    // désactivé : dans les deux cas, pas de second envoi possible.
    const encore = screen.queryByRole('button', { name: /Oui, remplacer/ }) as HTMLButtonElement | null
    if (encore) expect(encore.disabled).toBe(true)
    await act(async () => {
      ;(encore ?? remplacer).click()
    })

    expect(publier).toHaveBeenCalledTimes(2)
    await act(async () => finir())
  })
})
