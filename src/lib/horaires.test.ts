/**
 * Amorçage des horaires (lot 25). Le point sensible : un plan malformé ne doit JAMAIS
 * remplacer un plan valide — une erreur ici ferait rater un bus. On vérifie donc que le
 * remplacement n'a lieu QUE sur un plan qui passe la validation.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// URL_API doit être non vide pour que le chemin réseau s'exécute.
vi.mock('../config', () => ({ URL_API: 'https://api.test' }))

const planBundle = (await import('../data/plan-2025-2026.json')).default

async function fraisImports() {
  vi.resetModules()
  const donnees = await import('./donnees')
  const { initialiserHoraires } = await import('./horaires')
  return { donnees, initialiserHoraires }
}

const reponse = (corps: unknown, ok = true) =>
  ({ ok, json: async () => corps }) as Response

const campus = (await import('../data/plan-2026-2027-campus.json')).default

// Seule l'horloge est figée : fetch et les promesses restent réels. Sans cela, ces tests
// changeraient de plan « du jour » à l'ouverture du campus.
beforeEach(() => {
  localStorage.clear()
  vi.restoreAllMocks()
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-11-02T10:00:00'))
})
afterEach(() => {
  vi.useRealTimers()
  localStorage.clear()
})

describe('initialiserHoraires', () => {
  it('adopte un plan publié valide', async () => {
    const { donnees, initialiserHoraires } = await fraisImports()
    const planPublie = { ...(planBundle as any), anneeScolaire: '2027/2028' }
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      reponse({ version: '2026-09-01', plan: planPublie }),
    )
    await initialiserHoraires()
    // Le plan a bien changé de version : l'objet servi est adopté.
    expect(donnees.planAu('2026-11-02')).toBe(planPublie)
    // Et il est mis en cache pour la prochaine ouverture.
    expect(JSON.parse(localStorage.getItem('bus-beckerich.horaires')!).version).toBe('2026-09-01')
  })

  it('REFUSE un plan malformé et garde le plan embarqué', async () => {
    const { donnees, initialiserHoraires } = await fraisImports()
    const avant = donnees.planAu('2026-11-02')
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      reponse({ version: '2026-09-01', plan: { lignes: 'pas une liste' } }),
    )
    await initialiserHoraires()
    expect(donnees.planAu('2026-11-02')).toBe(avant)
    expect(localStorage.getItem('bus-beckerich.horaires')).toBeNull()
  })

  it('n\'adopte rien quand aucun plan n\'est publié (version « embarque »)', async () => {
    const { donnees, initialiserHoraires } = await fraisImports()
    const avant = donnees.planAu('2026-11-02')
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      reponse({ version: 'embarque', plan: planBundle }),
    )
    await initialiserHoraires()
    expect(donnees.planAu('2026-11-02')).toBe(avant)
  })

  it('vide le cache et revient au bundle quand plus aucun plan n\'est publié (#43)', async () => {
    const perime = { ...(planBundle as any), anneeScolaire: '2024/2025' }
    localStorage.setItem('bus-beckerich.horaires', JSON.stringify({ version: 'v-perime', plan: perime }))
    const { donnees, initialiserHoraires } = await fraisImports()
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      reponse({ version: 'embarque', plan: planBundle }),
    )
    await initialiserHoraires()
    expect(donnees.planAu('2026-11-02').anneeScolaire).toBe((planBundle as any).anneeScolaire)
    expect(localStorage.getItem('bus-beckerich.horaires')).toBeNull()
  })

  it('un plan publié de 2025/26 ne masque pas le plan du campus à partir du 2027-01-04', async () => {
    const { donnees, initialiserHoraires } = await fraisImports()
    const publie = { ...(planBundle as any), anneeScolaire: '2025/2026-publie' }
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(reponse({ version: 'v1', plan: publie }))
    await initialiserHoraires()
    expect(donnees.planAu('2027-01-03')).toBe(publie)
    expect(donnees.planAu('2027-01-04').valideDu).toBe((campus as any).valideDu)
  })

  it('hors ligne, le plan dont la validité commence le plus tard gagne à sa date', async () => {
    const planCache = { ...(campus as any), anneeScolaire: '2026/2027-cache' }
    localStorage.setItem('bus-beckerich.horaires', JSON.stringify({ version: 'v-cache', plan: planCache }))
    const { donnees, initialiserHoraires } = await fraisImports()
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('offline'))
    await initialiserHoraires()
    expect(donnees.planAu('2027-02-01').anneeScolaire).toBe('2026/2027-cache')
    expect(donnees.planAu('2026-11-02').valideDu).toBe((planBundle as any).valideDu)
  })

  it('hors ligne (fetch qui échoue), garde le repli sans lever', async () => {
    const { donnees, initialiserHoraires } = await fraisImports()
    const avant = donnees.planAu('2026-11-02')
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('offline'))
    await expect(initialiserHoraires()).resolves.toBeUndefined()
    expect(donnees.planAu('2026-11-02')).toBe(avant)
  })

  it('repart du cache local avant même le réseau', async () => {
    const planCache = { ...(planBundle as any), anneeScolaire: '2027/2028' }
    localStorage.setItem('bus-beckerich.horaires', JSON.stringify({ version: 'v-cache', plan: planCache }))
    const { donnees, initialiserHoraires } = await fraisImports()
    // Réseau muet : seul le cache agit.
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('offline'))
    await initialiserHoraires()
    expect(donnees.planAu('2026-11-02')).toEqual(planCache)
  })
})
