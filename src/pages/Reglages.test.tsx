/**
 * L'effacement des données : le bouton se grise pendant qu'il tourne, et la page ne
 * quitte les réglages qu'une fois l'effacement réglé. `toutEffacer` ne rejette jamais
 * (voir `notifications.test.ts`) : seul son règlement compte ici.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import fr from '../i18n/fr.json'

Object.defineProperty(navigator, 'languages', { value: ['fr'], configurable: true })
Object.defineProperty(navigator, 'language', { value: 'fr', configurable: true })

const effacement = vi.hoisted(() => ({
  regler: () => {},
  appels: 0,
}))

vi.mock('../lib/stockage', async (original) => ({
  ...(await original<typeof import('../lib/stockage')>()),
  toutEffacer: () => {
    effacement.appels++
    return new Promise<void>((resoudre) => {
      effacement.regler = resoudre
    })
  },
}))

afterEach(() => {
  vi.unstubAllGlobals()
  effacement.appels = 0
})

async function afficher() {
  const { Reglages } = await import('./Reglages')
  const { FournisseurFoyer } = await import('../etat')
  const { FournisseurTraduction } = await import('../i18n')
  const { FournisseurUrgences } = await import('../urgences-contexte')
  const { FournisseurInstallation } = await import('../installation-contexte')
  render(
    <MemoryRouter initialEntries={['/reglages']}>
      <FournisseurTraduction>
        <FournisseurUrgences>
          <FournisseurInstallation>
            <FournisseurFoyer>
              <Reglages />
            </FournisseurFoyer>
          </FournisseurInstallation>
        </FournisseurUrgences>
      </FournisseurTraduction>
    </MemoryRouter>,
  )
  await act(async () => {})
}

describe('effacement depuis les réglages', () => {
  it("grise le bouton pendant l'effacement puis quitte la page une fois réglé", async () => {
    const memoire = new Map<string, string>()
    vi.stubGlobal('localStorage', {
      getItem: (c: string) => memoire.get(c) ?? null,
      setItem: (c: string, v: string) => void memoire.set(c, v),
      removeItem: (c: string) => void memoire.delete(c),
    })
    vi.stubGlobal('confirm', () => true)
    vi.stubGlobal('matchMedia', () => ({
      matches: false,
      addEventListener: () => {},
      removeEventListener: () => {},
    }))
    const lieu = { href: '/reglages' }
    vi.stubGlobal('location', lieu)
    await afficher()

    const bouton = screen.getByRole('button', { name: fr.reglages.effacer }) as HTMLButtonElement
    await act(async () => bouton.click())

    expect(effacement.appels).toBe(1)
    expect(bouton.disabled).toBe(true)
    expect(bouton.textContent).toBe(fr.commun.chargement)
    expect(lieu.href).toBe('/reglages')

    await act(async () => effacement.regler())
    expect(lieu.href).toBe(import.meta.env.BASE_URL)
  })
})
