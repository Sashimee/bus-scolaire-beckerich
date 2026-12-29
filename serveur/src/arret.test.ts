import { afterEach, describe, expect, it, vi } from 'vitest'
import { arreterProprement, type Etapes } from './arret.ts'

afterEach(() => void vi.restoreAllMocks())

function retenue() {
  let lacher!: () => void
  const promesse = new Promise<void>((r) => (lacher = r))
  return { promesse, lacher }
}

const tour = () => new Promise((r) => setImmediate(r))

function etapes() {
  const appels: string[] = []
  const serveur = retenue()
  const envois = retenue()
  const e: Etapes = {
    fermerServeur: () => (appels.push('serveur'), serveur.promesse),
    viderEnvois: () => (appels.push('envois'), envois.promesse),
    fermerBase: async () => void appels.push('base'),
  }
  return { e, appels, serveur, envois }
}

describe('arrêt', () => {
  it('attend le serveur, puis les envois, puis ferme la base', async () => {
    const { e, appels, serveur, envois } = etapes()
    const fin = arreterProprement(e, retenue().promesse)
    await tour()
    expect(appels).toEqual(['serveur'])
    serveur.lacher()
    await tour()
    expect(appels).toEqual(['serveur', 'envois'])
    envois.lacher()
    await fin
    expect(appels).toEqual(['serveur', 'envois', 'base'])
  })

  it('n’attend pas au-delà de l’échéance, et le dit', async () => {
    const journal = vi.spyOn(console, 'log').mockImplementation(() => {})
    const { e, serveur } = etapes()
    const echeance = retenue()
    const fin = arreterProprement(e, echeance.promesse)
    serveur.lacher()
    echeance.lacher()
    await fin
    expect(journal.mock.calls).toEqual([['arrêt : délai dépassé, envois non terminés.']])
  })

  it('tient sous les dix secondes de Docker', async () => {
    const { DELAI_ARRET_MS } = await import('./arret.ts')
    expect(DELAI_ARRET_MS).toBeLessThan(10_000)
  })
})
