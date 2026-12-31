/**
 * Corriger un horaire quand la base garde le plan d'une autre période.
 *
 * Le serveur refuse (409 `plan-different-publie`) d'écraser en silence ce plan. L'éditeur
 * disait « Rechargez la page », ce qu'aucun rechargement ne résout : il doit nommer les
 * deux périodes, demander une confirmation, et ne renvoyer avec `remplacerPlanDu` (la
 * date que l'agent a lue) qu'après elle.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, render, screen } from '@testing-library/react'
import { EditeurHoraires } from './EditeurHoraires'
import { FournisseurTraduction } from '../i18n'
import { FournisseurRechargement, useRechargement } from '../rechargement-contexte'
import { ErreurEdition } from '../lib/edition'
import fr from '../i18n/fr.json'
import { planAu } from '../lib/donnees'
import type { Plan } from '../lib/types'
import type { SessionCompte } from '../lib/comptes'

Object.defineProperty(navigator, 'languages', { value: ['fr'], configurable: true })

const session = { jeton: 'j', capacites: ['horaires'] } as unknown as SessionCompte

const jamaisPublie = () => Promise.resolve({ version: 'embarque', plan: null })

function Temoin() {
  return <span data-testid="bloque">{String(useRechargement().bloque)}</span>
}

const monter = async (
  publier: (...a: any[]) => Promise<unknown>,
  lire: () => Promise<unknown> = jamaisPublie,
) => {
  await act(async () => {
    render(
      <FournisseurTraduction>
        <FournisseurRechargement>
          <Temoin />
          <EditeurHoraires session={session} publier={publier as never} lire={lire as never} />
        </FournisseurRechargement>
      </FournisseurTraduction>,
    )
  })
}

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
    await monter(publier)
    retoucherPremiereHeure()

    await cliquer(fr.commune.publierPlan)

    expect(publier).toHaveBeenCalledTimes(1)
    expect(publier.mock.calls[0][4]).toBeUndefined()
    expect(screen.getByText(fr.commune.autrePeriodeTitre)).toBeDefined()
    expect(screen.getByText(/commence le 15 septembre 2025.*commence le 4 janvier 2027/)).toBeDefined()
    expect(screen.queryByText(fr.commune.erreur.conflit)).toBeNull()

    await cliquer(/Oui, remplacer le plan du 15 septembre 2025/)

    expect(publier).toHaveBeenCalledTimes(2)
    expect(publier.mock.calls[1][4]).toBe('2025-09-15')
    expect(screen.getByText(fr.commune.planPublie)).toBeDefined()
    expect(screen.queryByText(fr.commune.autrePeriodeTitre)).toBeNull()
  })

  it('ne renvoie rien quand l’agent renonce', async () => {
    accepterLaConfirmationNavigateur()
    const publier = vi.fn().mockRejectedValue(refus)
    await monter(publier)
    retoucherPremiereHeure()
    await cliquer(fr.commune.publierPlan)

    await cliquer(fr.commune.autrePeriodeRenoncer)

    expect(publier).toHaveBeenCalledTimes(1)
    expect(screen.queryByText(fr.commune.autrePeriodeTitre)).toBeNull()
  })

  it('met le focus sur la demande et fait du refus le bouton principal', async () => {
    accepterLaConfirmationNavigateur()
    await monter(vi.fn().mockRejectedValue(refus))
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
    await monter(vi.fn().mockRejectedValue(refus))
    retoucherPremiereHeure()
    await cliquer(fr.commune.publierPlan)
    expect(screen.getByText(fr.commune.autrePeriodeTitre)).toBeDefined()

    poserHeure(1, '09:09')

    expect(screen.queryByText(fr.commune.autrePeriodeTitre)).toBeNull()
  })

  it('n’envoie qu’une publication quand on clique deux fois pendant l’attente', async () => {
    accepterLaConfirmationNavigateur()
    let finir!: (version: string) => void
    const publier = vi.fn().mockReturnValue(new Promise<string>((ok) => (finir = ok)))
    await monter(publier)
    retoucherPremiereHeure()

    await cliquer(fr.commune.publierPlan)
    const enCours = screen.getByRole('button', { name: fr.commun.chargement }) as HTMLButtonElement
    expect(enCours.disabled).toBe(true)
    await act(async () => {
      enCours.click()
    })

    expect(publier).toHaveBeenCalledTimes(1)
    await act(async () => finir('v2'))
  })

  it('n’envoie qu’un remplacement quand on reclique « Oui, remplacer » pendant l’attente', async () => {
    accepterLaConfirmationNavigateur()
    let finir!: (version: string) => void
    const publier = vi
      .fn()
      .mockRejectedValueOnce(refus)
      .mockReturnValueOnce(new Promise<string>((ok) => (finir = ok)))
    await monter(publier)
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
    await act(async () => finir('v2'))
  })
})

describe('horaires modifiés par quelqu’un d’autre', () => {
  const jour = '2027-01-11'
  const publie = () => structuredClone(planAu(jour))
  const heureDe = (plan: Plan, rang: number) => plan.lignes[0].services[0].arrets[rang].heure
  const avecHeure = (rang: number, heure: string) => {
    const plan = publie()
    plan.lignes[0].services[0].arrets[rang].heure = heure
    return plan
  }
  const champ = (rang: number) => document.querySelectorAll('input[type="time"]')[rang] as HTMLInputElement
  const conflit = new ErreurEdition('horaires-modifies')

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date(`${jour}T12:00:00`))
    vi.spyOn(window, 'confirm').mockReturnValue(true)
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  it('part du plan publié et de sa version, pas du plan du paquet', async () => {
    const publier = vi.fn().mockResolvedValue('v2')
    await monter(publier, () => Promise.resolve({ version: 'v1', plan: avecHeure(1, '05:55') }))
    expect(champ(1).value).toBe('05:55')

    poserHeure(0, '03:33')
    await cliquer(fr.commune.publierPlan)

    expect(heureDe(publier.mock.calls[0][1], 0)).toBe('03:33')
    expect(heureDe(publier.mock.calls[0][1], 1)).toBe('05:55')
    expect(publier.mock.calls[0][3]).toBe('v1')

    // La publication suivante part de ce qui vient d'être mis en ligne.
    expect(champ(0).value).toBe('03:33')
    poserHeure(2, '06:06')
    await cliquer(fr.commune.publierPlan)
    expect(heureDe(publier.mock.calls[1][1], 0)).toBe('03:33')
    expect(publier.mock.calls[1][3]).toBe('v2')
  })

  it('part du plan du paquet quand rien n’a jamais été publié', async () => {
    const publier = vi.fn().mockResolvedValue('v1')
    await monter(publier)
    expect(champ(0).value).toBe(heureDe(publie(), 0))

    poserHeure(0, '03:33')
    await cliquer(fr.commune.publierPlan)

    expect(publier.mock.calls[0][3]).toBe('embarque')
  })

  it('ne laisse pas un plan publié d’une période révolue masquer celui qui a pris le relais', async () => {
    const ancien = structuredClone(planAu('2026-10-01'))
    await monter(vi.fn(), () => Promise.resolve({ version: 'v1', plan: ancien }))
    expect(champ(0).value).toBe(heureDe(publie(), 0))
  })

  it('n’ouvre rien à modifier tant que les horaires publiés ne sont pas lus', async () => {
    const lire = vi
      .fn()
      .mockRejectedValueOnce(new ErreurEdition('reseau'))
      .mockResolvedValue({ version: 'v1', plan: avecHeure(1, '05:55') })
    await monter(vi.fn(), lire)

    expect(screen.getByRole('alert').textContent).toBe(fr.commune.horairesLectureImpossible)
    expect(champ(0)).toBeUndefined()

    await cliquer(fr.commune.horairesReessayer)
    expect(champ(1).value).toBe('05:55')
  })

  it('garde la saisie, explique, puis la reporte sur les horaires rechargés', async () => {
    const publier = vi.fn().mockRejectedValueOnce(conflit).mockResolvedValue('v3')
    const lire = vi
      .fn()
      .mockResolvedValueOnce({ version: 'v1', plan: publie() })
      .mockResolvedValue({ version: 'v2', plan: avecHeure(1, '05:55') })
    await monter(publier, lire)
    poserHeure(0, '03:33')
    await cliquer(fr.commune.publierPlan)

    expect(screen.getByRole('alert').textContent).toContain(fr.commune.horairesModifies)
    expect(champ(0).value).toBe('03:33')
    expect((screen.getByRole('button', { name: fr.commune.publierPlan }) as HTMLButtonElement).disabled).toBe(true)

    await cliquer(fr.commune.horairesRecharger)

    expect(champ(0).value).toBe('03:33')
    expect(champ(1).value).toBe('05:55')
    expect(screen.getByText(fr.commune.horairesRecharges)).toBeDefined()
    expect(screen.queryByText(fr.commune.horairesModifieeAilleurs, { exact: false })).toBeNull()

    await cliquer(fr.commune.publierPlan)
    expect(heureDe(publier.mock.calls[1][1], 0)).toBe('03:33')
    expect(heureDe(publier.mock.calls[1][1], 1)).toBe('05:55')
    expect(publier.mock.calls[1][3]).toBe('v2')
  })

  it('signale une heure que l’autre agent a aussi changée, avec sa valeur', async () => {
    const lire = vi
      .fn()
      .mockResolvedValueOnce({ version: 'v1', plan: publie() })
      .mockResolvedValue({ version: 'v2', plan: avecHeure(0, '05:55') })
    await monter(vi.fn().mockRejectedValue(conflit), lire)
    poserHeure(0, '03:33')
    await cliquer(fr.commune.publierPlan)
    await cliquer(fr.commune.horairesRecharger)

    const ligne = screen.getByText(fr.commune.horairesModifieeAilleurs, { exact: false }).closest('li')!
    expect(ligne.textContent).toContain('05:55 → 03:33')
  })

  it('rend à part la saisie qui ne tient plus sur le plan rechargé', async () => {
    const autre = publie()
    autre.lignes[0].services[0].arrets.splice(0, 1)
    const lire = vi
      .fn()
      .mockResolvedValueOnce({ version: 'v1', plan: publie() })
      .mockResolvedValue({ version: 'v2', plan: autre })
    await monter(vi.fn().mockRejectedValue(conflit), lire)
    poserHeure(0, '03:33')
    await cliquer(fr.commune.publierPlan)
    await cliquer(fr.commune.horairesRecharger)

    expect(screen.getByText(fr.commune.horairesARessaisir).parentElement!.textContent).toContain('→ 03:33')
    expect(screen.getByText(fr.commune.aucuneModification)).toBeDefined()
  })

  it('garde la saisie et le bouton de rechargement si la relecture échoue', async () => {
    const lire = vi
      .fn()
      .mockResolvedValueOnce({ version: 'v1', plan: publie() })
      .mockRejectedValue(new ErreurEdition('reseau'))
    await monter(vi.fn().mockRejectedValue(conflit), lire)
    poserHeure(0, '03:33')
    await cliquer(fr.commune.publierPlan)
    await cliquer(fr.commune.horairesRecharger)

    expect(champ(0).value).toBe('03:33')
    expect(screen.getByRole('alert').textContent).toContain(fr.commune.horairesLectureImpossible)
    expect(screen.getByRole('button', { name: fr.commune.horairesRecharger })).toBeDefined()
  })

  const nomLigne = () => publie().lignes[0].nom
  const liste = () => screen.getByText(fr.commune.horairesARessaisir).parentElement!
  const bloque = () => screen.getByTestId('bloque').textContent
  const sansPremierArret = () => {
    const plan = publie()
    plan.lignes[0].services[0].arrets.splice(0, 1)
    return plan
  }
  const lectures = (...plans: Plan[]) => {
    const lire = vi.fn()
    plans.forEach((plan, i) => lire.mockResolvedValueOnce({ version: `v${i + 1}`, plan }))
    return lire
  }

  it('fige les champs et « Tout annuler » pendant la relecture, puis les rend', async () => {
    let finir!: (recu: unknown) => void
    const lire = lectures(publie()).mockReturnValueOnce(new Promise((ok) => (finir = ok)))
    await monter(vi.fn().mockRejectedValue(conflit), lire)
    poserHeure(0, '03:33')
    await cliquer(fr.commune.publierPlan)
    await cliquer(fr.commune.horairesRecharger)

    const annuler = screen.getByRole('button', { name: fr.commune.annulerModifications })
    expect(champ(1).matches(':disabled')).toBe(true)
    expect(annuler.matches(':disabled')).toBe(true)

    await act(async () => finir({ version: 'v2', plan: publie() }))
    expect(champ(1).matches(':disabled')).toBe(false)
    expect(champ(0).value).toBe('03:33')
  })

  it('fige les champs pendant la publication', async () => {
    let finir!: (version: string) => void
    await monter(vi.fn().mockReturnValue(new Promise((ok) => (finir = ok))))
    poserHeure(0, '03:33')
    await cliquer(fr.commune.publierPlan)

    expect(champ(1).matches(':disabled')).toBe(true)
    await act(async () => finir('v2'))
    expect(champ(1).matches(':disabled')).toBe(false)
  })

  it('dit que la saisie est déjà en ligne après une réponse perdue', async () => {
    const publier = vi
      .fn()
      .mockRejectedValueOnce(new ErreurEdition('reseau'))
      .mockRejectedValueOnce(conflit)
    await monter(publier, lectures(publie(), avecHeure(0, '03:33')))
    poserHeure(0, '03:33')
    await cliquer(fr.commune.publierPlan)
    await cliquer(fr.commune.publierPlan)
    await cliquer(fr.commune.horairesRecharger)

    expect(screen.getByRole('status').textContent).toBe(fr.commune.horairesDejaTout)
    expect(screen.getByText(fr.commune.aucuneModification)).toBeDefined()
  })

  it('compte ce qui est déjà en ligne quand le reste est à publier', async () => {
    await monter(vi.fn().mockRejectedValue(conflit), lectures(publie(), avecHeure(0, '03:33')))
    poserHeure(0, '03:33')
    poserHeure(1, '04:44')
    await cliquer(fr.commune.publierPlan)
    await cliquer(fr.commune.horairesRecharger)

    expect(screen.getByRole('status').textContent).toBe(
      `${fr.commune.horairesRecharges} ${fr.commune.horairesDejaEnLigne.replace('{nombre}', '1')}`,
    )
  })

  it('ne reporte rien d’une période sur une autre, même sur des courses identiques', async () => {
    const autrePeriode = { ...publie(), valideDu: '2027-01-08' }
    await monter(vi.fn().mockRejectedValue(conflit), lectures(publie(), autrePeriode))
    poserHeure(0, '03:33')
    await cliquer(fr.commune.publierPlan)
    await cliquer(fr.commune.horairesRecharger)

    expect(liste().textContent).toContain('→ 03:33')
    expect(champ(0).value).toBe(heureDe(publie(), 0))
    expect(screen.getByText(fr.commune.aucuneModification)).toBeDefined()
  })

  it('garde le marqueur d’une heure modifiée ailleurs après un second rechargement', async () => {
    const lire = lectures(publie(), avecHeure(0, '05:55'), avecHeure(0, '05:55'))
    await monter(vi.fn().mockRejectedValue(conflit), lire)
    poserHeure(0, '03:33')
    for (let i = 0; i < 2; i++) {
      await cliquer(fr.commune.publierPlan)
      await cliquer(fr.commune.horairesRecharger)
    }

    expect(lire).toHaveBeenCalledTimes(3)
    expect(screen.getByText(fr.commune.horairesModifieeAilleurs, { exact: false })).toBeDefined()
  })

  it('nomme la course perdue et la garde jusqu’à l’acquittement, publication et annulation comprises', async () => {
    const publier = vi.fn().mockRejectedValueOnce(conflit).mockResolvedValue('v3')
    await monter(publier, lectures(publie(), sansPremierArret()))
    poserHeure(0, '03:33')
    await cliquer(fr.commune.publierPlan)
    await cliquer(fr.commune.horairesRecharger)

    const service = publie().lignes[0].services[0]
    const course = [
      nomLigne(),
      service.periode === 'apres-midi' ? fr.plan.apresMidi : fr.plan[service.periode as 'matin'],
      service.jours.map((j) => (fr.jours as Record<string, string>)[`${j}Court`]).join(' '),
    ].join(' · ')
    expect(liste().querySelector('li')!.textContent).toContain(course)

    poserHeure(0, '04:44')
    await cliquer(fr.commune.annulerModifications)
    expect(liste()).toBeDefined()
    poserHeure(0, '04:44')
    await cliquer(fr.commune.publierPlan)
    expect(screen.getByText(fr.commune.planPublie)).toBeDefined()
    expect(liste()).toBeDefined()
    expect(bloque()).toBe('true')

    await cliquer(fr.commune.horairesPrisNote)
    expect(screen.queryByText(fr.commune.horairesARessaisir)).toBeNull()
    expect(bloque()).toBe('false')
  })

  it('bloque le rechargement automatique tant qu’une saisie perdue n’est pas acquittée', async () => {
    await monter(vi.fn().mockRejectedValue(conflit), lectures(publie(), sansPremierArret()))
    poserHeure(0, '03:33')
    await cliquer(fr.commune.publierPlan)
    await cliquer(fr.commune.horairesRecharger)

    expect(screen.queryByRole('button', { name: fr.commune.annulerModifications })).toBeNull()
    expect(bloque()).toBe('true')
    await cliquer(fr.commune.horairesPrisNote)
    expect(bloque()).toBe('false')
  })

  it('date chaque saisie perdue du plan où elle a été faite', async () => {
    const autrePeriode = { ...publie(), valideDu: '2027-01-08' }
    await monter(vi.fn().mockRejectedValue(conflit), lectures(publie(), autrePeriode))
    poserHeure(0, '03:33')
    await cliquer(fr.commune.publierPlan)
    await cliquer(fr.commune.horairesRecharger)

    expect(liste().querySelector('li')!.textContent).toMatch(
      /^Plan du 4 janvier 2027 au \d+ \S+ 2027 · /,
    )
  })

  it('dit qu’une publication restée sans réponse a pu passer', async () => {
    await monter(vi.fn().mockRejectedValue(new ErreurEdition('reseau')))
    poserHeure(0, '03:33')
    await cliquer(fr.commune.publierPlan)

    expect(screen.getByRole('alert').textContent).toBe(
      'Le serveur n’a pas répondu. Vérifiez votre connexion. La publication a peut-être été enregistrée malgré tout : publiez de nouveau, et l’écran vous dira si vos modifications sont déjà en ligne.',
    )
  })

  it('dit pourquoi un plan publié invalide ne s’ouvre pas', async () => {
    await monter(vi.fn(), () => Promise.reject(new ErreurEdition('plan-publie-invalide')))
    expect(screen.getByRole('alert').textContent).toBe(fr.commune.horairesPlanInvalide)
  })
})

describe('plan publié pour plus tard', () => {
  const jour = '2026-12-10'
  const enVigueur = () => structuredClone(planAu(jour))
  const futur = () => structuredClone(planAu('2027-01-11'))
  const champ = () => document.querySelector('input[type="time"]') as HTMLInputElement
  const lireFutur = () => Promise.resolve({ version: 'v1', plan: futur() })
  const ouvrir = /Ouvrir le plan du 4 janvier 2027/

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date(`${jour}T12:00:00`))
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  const periode = () => screen.getByText(/^Plan modifié : du/).textContent

  it('ouvre le plan en vigueur, annonce le futur et l’ouvre sur demande', async () => {
    await monter(vi.fn(), lireFutur)
    const avant = periode()
    expect(champ().value).toBe(enVigueur().lignes[0].services[0].arrets[0].heure)
    expect(screen.getByText(/s’applique à partir du 4 janvier 2027/)).toBeDefined()
    // Un seul plan est publié : « un autre plan est aussi publié » en annonçait deux.
    expect(screen.queryByText(/aussi publié/)).toBeNull()

    await cliquer(ouvrir)
    expect(periode()).toContain('4 janvier 2027')
    expect(periode()).not.toBe(avant)

    await cliquer(fr.commune.horairesPlanEnVigueur)
    expect(periode()).toBe(avant)
  })

  it('n’abandonne pas une saisie sans le demander', async () => {
    const confirmer = vi.spyOn(window, 'confirm').mockReturnValue(false)
    await monter(vi.fn(), lireFutur)
    poserHeure(0, '03:33')

    await cliquer(ouvrir)
    expect(confirmer).toHaveBeenCalledWith(fr.commune.horairesChangerPlan.replace('{nombre}', '1'))
    expect(champ().value).toBe('03:33')

    confirmer.mockReturnValue(true)
    await cliquer(ouvrir)
    expect(champ().value).not.toBe('03:33')
  })

  it('publie le plan en vigueur par-dessus seulement après le dialogue des deux périodes', async () => {
    vi.spyOn(window, 'confirm').mockReturnValue(true)
    const publier = vi.fn().mockRejectedValueOnce(refus).mockResolvedValue('v2')
    await monter(publier, lireFutur)
    poserHeure(0, '03:33')
    await cliquer(fr.commune.publierPlan)

    expect(publier.mock.calls[0][4]).toBeUndefined()
    expect(screen.getByRole('alertdialog')).toBeDefined()
    await cliquer(/Oui, remplacer/)
    expect(publier.mock.calls[1][1].valideDu).toBe(enVigueur().valideDu)
    expect(screen.queryByRole('button', { name: ouvrir })).toBeNull()
  })

  it('reste sur le plan futur après un rechargement', async () => {
    vi.spyOn(window, 'confirm').mockReturnValue(true)
    const publier = vi.fn().mockRejectedValue(new ErreurEdition('horaires-modifies'))
    await monter(publier, lireFutur)
    await cliquer(ouvrir)
    poserHeure(0, '03:33')
    await cliquer(fr.commune.publierPlan)
    await cliquer(fr.commune.horairesRecharger)

    expect(periode()).toContain('4 janvier 2027')
    expect(champ().value).toBe('03:33')
  })
})
