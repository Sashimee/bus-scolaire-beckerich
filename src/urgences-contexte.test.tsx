/**
 * Le fournisseur des urgences doit signaler toute correction d'arrêt qui change ce que
 * l'écran affiche — y compris la seule précision, sans déplacement (#80).
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, render, screen, waitFor } from '@testing-library/react'
import { FournisseurUrgences, useUrgences } from './urgences-contexte'
import { appliquerCorrectionsArrets, arrets } from './lib/donnees'

const ARRET = arrets.find((a) => a.precision === 'approximative')!
const ORIGINE: [number, number] = [ARRET.coord[0], ARRET.coord[1]]

function reponse(correctionsArrets: unknown[]) {
  return new Response(
    JSON.stringify({ version: 1, misAJour: '2026-12-22T00:00:00Z', perturbations: [], correctionsArrets }),
  )
}

function Sonde() {
  const { versionArrets, rafraichir } = useUrgences()
  return (
    <button type="button" onClick={rafraichir}>
      {versionArrets}
    </button>
  )
}

afterEach(() => {
  vi.unstubAllGlobals()
  appliquerCorrectionsArrets([])
})

describe('FournisseurUrgences', () => {
  it('redit une précision qui change sans que l’arrêt bouge', async () => {
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(reponse([{ arret: ARRET.id, coord: ORIGINE }]))
      .mockResolvedValueOnce(reponse([]))
    vi.stubGlobal('fetch', fetch)

    render(
      <FournisseurUrgences>
        <Sonde />
      </FournisseurUrgences>,
    )

    await waitFor(() => expect(ARRET.precision).toBe('verifiee'))
    expect(ARRET.coord).toEqual(ORIGINE)
    const apresConfirmation = Number(screen.getByRole('button').textContent)

    act(() => screen.getByRole('button').click())
    await waitFor(() => expect(ARRET.precision).toBe('approximative'))
    await waitFor(() =>
      expect(Number(screen.getByRole('button').textContent)).toBeGreaterThan(apresConfirmation),
    )
  })
})
