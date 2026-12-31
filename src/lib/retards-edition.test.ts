import { afterEach, describe, expect, it, vi } from 'vitest'
import { ErreurEdition } from './edition'
import { cleErreurRetards, descriptionService, lireRetards, retirerRetard } from './retards-edition'
import { planAu } from './donnees'

const session = { jeton: 'x', capacites: [] } as never

const repondre = (corps: unknown, ok = true) => {
  const simule = vi.fn().mockResolvedValue({ ok, json: async () => corps })
  vi.stubGlobal('fetch', simule)
  return simule
}

afterEach(() => vi.unstubAllGlobals())

describe('lireRetards', () => {
  it('rend la liste du serveur', async () => {
    repondre({ retards: [] })
    await expect(lireRetards(session)).resolves.toEqual([])
  })

  it('ne prend pas une réponse inattendue pour une liste vide', async () => {
    repondre({})
    await expect(lireRetards(session)).rejects.toBeInstanceOf(ErreurEdition)
  })
})

describe('retirerRetard', () => {
  it('supprime le service demandé, encodé', async () => {
    const simule = repondre({ ok: true })
    await retirerRetard(session, 'a/b')
    expect(String(simule.mock.calls[0][0])).toMatch(/\/edition\/retards\/a%2Fb$/)
    expect(simule.mock.calls[0][1].method).toBe('DELETE')
  })

  it('distingue un signalement déjà clos d’un autre échec', async () => {
    repondre({ erreur: 'retard-inconnu-ou-termine' }, false)
    const erreur = await retirerRetard(session, 's').catch((e) => e)
    expect(cleErreurRetards(erreur, 'retrait')).toBe('retardsCommune.dejaClos')
  })
})

describe('cleErreurRetards', () => {
  it('sépare les droits, la session, la lecture et le retrait', () => {
    expect(cleErreurRetards(new ErreurEdition('capacite-refusee'), 'lecture')).toBe(
      'retardsCommune.droits',
    )
    expect(cleErreurRetards(new ErreurEdition('session-expiree'), 'retrait')).toBe(
      'commune.erreur.sessionExpiree',
    )
    expect(cleErreurRetards(new ErreurEdition('reseau'), 'lecture')).toBe('retardsCommune.echec')
    expect(cleErreurRetards(new Error(), 'retrait')).toBe('retardsCommune.retraitEchec')
  })
})

describe('descriptionService', () => {
  it('nomme un service du plan de ce jour-là', () => {
    const jour = '2026-10-05'
    const ligne = planAu(jour).lignes[0]
    const service = ligne.services[0]
    expect(descriptionService(service.id, jour)).toEqual({
      nom: ligne.nom,
      periode: service.periode,
    })
  })

  it('rend null pour un service inconnu', () => {
    expect(descriptionService('inconnu', '2026-10-05')).toBeNull()
  })
})
