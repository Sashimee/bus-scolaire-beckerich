/**
 * Les refus du serveur, tels que l'éditeur les reçoit.
 *
 * Le cas qui compte est `session-expiree` : il a déjà fait croire à une publication
 * partie alors que le serveur l'avait refusée avant même de la journaliser. Un jeton
 * refusé doit disparaître du stockage, sans quoi l'écran d'édition se rouvre comme si
 * l'on était connecté et échoue à la publication suivante.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  DELAI_HORAIRES_MS,
  ErreurEdition,
  lireHorairesPublies,
  phraseRefus,
  publierPerturbation,
  publierPlan,
} from './edition'
import { planAu } from './donnees'
import { ErreurCompte, publierCredits, type SessionCompte } from './comptes'
import type { Perturbation } from './urgences'

const CLE_SESSION = 'bus-beckerich.session-compte'

const session: SessionCompte = {
  jeton: 'jeton-signe',
  courriel: 'agent@beckerich.lu',
  nom: 'Agent',
  capacites: ['perturbations'],
  service: 'Commune',
  langue: 'fr',
  expire: Math.floor(Date.now() / 1000) + 3600,
}

const perturbation = { id: 'u-1', type: 'message' } as unknown as Perturbation

const repond = (statut: number, corps: unknown) =>
  vi.fn().mockResolvedValue({
    ok: statut < 400,
    status: statut,
    json: () => Promise.resolve(corps),
  } as unknown as Response)

beforeEach(() => {
  sessionStorage.setItem(CLE_SESSION, JSON.stringify(session))
})

afterEach(() => {
  sessionStorage.clear()
  localStorage.clear()
  vi.unstubAllGlobals()
})

describe('publierPerturbation', () => {
  it('oublie la session quand le serveur refuse le jeton', async () => {
    vi.stubGlobal('fetch', repond(401, { erreur: 'session-expiree' }))

    await expect(publierPerturbation(session, perturbation)).rejects.toMatchObject({
      motif: 'session-expiree',
    })
    expect(sessionStorage.getItem(CLE_SESSION)).toBeNull()
  })

  it('oublie la session où qu’elle soit rangée, « rester connecté » compris', async () => {
    sessionStorage.clear()
    localStorage.setItem(CLE_SESSION, JSON.stringify(session))
    vi.stubGlobal('fetch', repond(401, { erreur: 'session-expiree' }))

    await expect(publierPerturbation(session, perturbation)).rejects.toBeInstanceOf(ErreurEdition)
    expect(localStorage.getItem(CLE_SESSION)).toBeNull()
  })

  it('garde la session quand le refus porte sur la perturbation, non sur le jeton', async () => {
    vi.stubGlobal('fetch', repond(400, { erreur: 'charge-invalide', motifs: ['message'] }))

    await expect(publierPerturbation(session, perturbation)).rejects.toMatchObject({
      motif: 'charge-invalide',
      detail: ['message'],
    })
    // Le brouillon est corrigible sur place : déconnecter ici ferait perdre la saisie.
    expect(sessionStorage.getItem(CLE_SESSION)).not.toBeNull()
  })

  it('garde la session quand le réseau tombe', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('hors ligne')))

    await expect(publierPerturbation(session, perturbation)).rejects.toMatchObject({
      motif: 'reseau',
    })
    expect(sessionStorage.getItem(CLE_SESSION)).not.toBeNull()
  })
})

describe('publierPlan, plan d’une autre période', () => {
  const refus = {
    erreur: 'plan-different-publie',
    publieDepuis: '2025-09-15',
    recu: '2027-01-04',
  }

  it('distingue le plan d’une autre période d’un conflit à recharger, avec les deux dates', async () => {
    vi.stubGlobal('fetch', repond(409, refus))

    await expect(publierPlan(session, {}, 'x', 'v1')).rejects.toMatchObject({
      motif: 'plan-different-publie',
      detail: { publieDepuis: '2025-09-15', recu: '2027-01-04' },
    })
    expect(sessionStorage.getItem(CLE_SESSION)).not.toBeNull()
  })

  it('garde « conflit » pour tout autre 409', async () => {
    vi.stubGlobal('fetch', repond(409, { erreur: 'autre' }))
    await expect(publierPlan(session, {}, 'x', 'v1')).rejects.toMatchObject({ motif: 'conflit' })
  })

  it('n’envoie « remplacerPlanDu » que sur confirmation, avec la date lue', async () => {
    const envoyer = repond(200, { ok: true })
    vi.stubGlobal('fetch', envoyer)

    await publierPlan(session, { a: 1 }, 'x', 'v1')
    await publierPlan(session, { a: 1 }, 'x', 'v1', '2025-09-15')

    const corps = envoyer.mock.calls.map((a) => JSON.parse(a[1].body as string))
    expect(corps[0]).not.toHaveProperty('remplacerPlanDu')
    expect(corps[1].remplacerPlanDu).toBe('2025-09-15')
    expect(corps.map((c) => c.versionBase)).toEqual(['v1', 'v1'])
  })
})

describe('horaires publiés', () => {
  it('reconnaît le refus d’une publication partie d’une version dépassée', async () => {
    vi.stubGlobal('fetch', repond(409, { erreur: 'horaires-modifies' }))
    await expect(publierPlan(session, {}, 'x', 'v1')).rejects.toMatchObject({ motif: 'horaires-modifies' })
  })

  it('lit la version et le plan publiés, et aucun plan tant que rien ne l’est', async () => {
    const plan = planAu('2027-01-11')
    vi.stubGlobal('fetch', repond(200, { version: 'v1', plan }))
    await expect(lireHorairesPublies()).resolves.toEqual({ version: 'v1', plan })

    vi.stubGlobal('fetch', repond(200, { version: 'embarque', plan }))
    await expect(lireHorairesPublies()).resolves.toEqual({ version: 'embarque', plan: null })
  })

  it.each([
    ['une erreur du serveur', 500, {}],
    ['une réponse sans version', 200, {}],
    ['un plan illisible', 200, { version: 'v1', plan: { lignes: [] } }],
  ])('échoue sur %s plutôt que de se rabattre sur le plan du paquet', async (_, statut, corps) => {
    vi.stubGlobal('fetch', repond(statut, corps))
    await expect(lireHorairesPublies()).rejects.toBeInstanceOf(ErreurEdition)
  })

  it('échoue quand le réseau tombe', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('hors ligne')))
    await expect(lireHorairesPublies()).rejects.toMatchObject({ motif: 'reseau' })
  })
})

describe('horaires publiés, serveur muet ou plan illisible', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  it.each([
    ['lecture', () => lireHorairesPublies()],
    ['publication', () => publierPlan({ jeton: 'j' } as never, {}, 'r', 'v1')],
  ])('abandonne une %s restée sans réponse', async (_, appel) => {
    vi.useFakeTimers()
    vi.stubGlobal(
      'fetch',
      vi.fn((_: string, o: RequestInit) =>
        new Promise((_ok, ko) => o.signal!.addEventListener('abort', () => ko(new Error('abandon')))),
      ),
    )
    let motif: unknown = null
    void appel().catch((e) => (motif = e.motif))

    await vi.advanceTimersByTimeAsync(DELAI_HORAIRES_MS - 1)
    expect(motif).toBeNull()
    await vi.advanceTimersByTimeAsync(1)
    expect(motif).toBe('reseau')
  })

  it.each([200, 409])(
    'abandonne aussi une publication dont le corps (%i) ne finit pas d’arriver',
    async (statut) => {
      vi.useFakeTimers()
      vi.stubGlobal(
        'fetch',
        vi.fn(async (_: string, o: RequestInit) => ({
          ok: statut < 400,
          status: statut,
          json: () =>
            new Promise((_ok, ko) => o.signal!.addEventListener('abort', () => ko(new Error('abandon')))),
        })),
      )
      let issue: unknown = 'en attente'
      void publierPlan({ jeton: 'j' } as never, {}, 'r', 'v1').then(
        () => (issue = 'publiée'),
        (e) => (issue = e.motif),
      )

      await vi.advanceTimersByTimeAsync(DELAI_HORAIRES_MS)
      expect(issue).toBe('reseau')
    },
  )

  const illisible = (valideDu: string) => ({ version: 'v1', plan: { valideDu, lignes: [] } })
  const aujourdhui = () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2027-01-11T12:00:00'))
  }

  it('ignore un plan illisible qu’un autre a remplacé depuis', async () => {
    aujourdhui()
    vi.stubGlobal('fetch', repond(200, illisible('2025-09-15')))
    await expect(lireHorairesPublies()).resolves.toEqual({ version: 'v1', plan: null })
  })

  it.each([planAu('2027-01-11').valideDu, '2027-09-01'])(
    'bloque sur un plan illisible encore pertinent (%s), sans accuser la connexion',
    async (valideDu) => {
      aujourdhui()
      vi.stubGlobal('fetch', repond(200, illisible(valideDu)))
      await expect(lireHorairesPublies()).rejects.toMatchObject({ motif: 'plan-publie-invalide' })
    },
  )
})

describe('plafond de publication (429)', () => {
  const corps = { erreur: 'trop-de-publications', minutes: 15 }
  const attendue = { cle: 'commune.erreur.tropDePublications', params: { minutes: 15 } }

  it('se lit de même par les deux clients', async () => {
    vi.stubGlobal('fetch', repond(429, corps))

    const edition = await publierPerturbation(session, {} as Perturbation).catch((e) => e)
    const comptes = await publierCredits(session, {} as never).catch((e) => e)

    expect(edition).toBeInstanceOf(ErreurEdition)
    expect(comptes).toBeInstanceOf(ErreurCompte)
    expect(phraseRefus(edition)).toEqual(attendue)
    expect(phraseRefus(comptes)).toEqual(attendue)
  })

  it.each([undefined, null, '15', NaN, Infinity, 0, -1])(
    'ne met aucun nombre dans la phrase quand minutes vaut %s',
    (minutes) => {
      expect(phraseRefus(new ErreurEdition('trop-de-publications', minutes))).toEqual({
        cle: 'commune.erreur.tropDePublicationsSansDuree',
      })
    },
  )

  it('arrondit une durée fractionnaire au-dessus', () => {
    expect(phraseRefus(new ErreurEdition('trop-de-publications', 0.5)).params).toEqual({
      minutes: 1,
    })
  })

  it('traduit les motifs propres aux comptes et ce qui n’est pas un refus', () => {
    expect(phraseRefus(new ErreurCompte('non-configure')).cle).toBe('commune.erreur.nonActivee')
    expect(phraseRefus(new ErreurCompte('charge-invalide')).cle).toBe('commune.erreur.inconnu')
    expect(phraseRefus(new TypeError('x is undefined')).cle).toBe('commune.erreur.inconnu')
    expect(phraseRefus('texte').cle).toBe('commune.erreur.inconnu')
  })
})
