/**
 * La page « Limites » dit qui répond des données et quels droits ont les familles.
 *
 * Un nom qui manquerait dans une langue laisserait un parent sans interlocuteur, et
 * `{nom}` resterait affiché tel quel : on le vérifie donc dans les cinq.
 */
import { afterEach, expect, it, vi } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { FournisseurTraduction, LANGUES } from '../i18n'
import { ADRESSE_CONTACT, RESPONSABLE_DONNEES } from '../lib/contact'
import { Limites } from './Infos'
import de from '../i18n/de.json'
import en from '../i18n/en.json'
import fr from '../i18n/fr.json'
import lb from '../i18n/lb.json'
import pt from '../i18n/pt.json'

const DICTIONNAIRES = { fr, de, lb, pt, en }

afterEach(() => {
  vi.restoreAllMocks()
  localStorage.clear()
})

it.each(LANGUES)('nomme le responsable, un contact et la CNPD (%s)', async (langue) => {
  vi.spyOn(navigator, 'languages', 'get').mockReturnValue([langue])
  vi.spyOn(navigator, 'language', 'get').mockReturnValue(langue)
  const { limites } = DICTIONNAIRES[langue]
  render(
    <MemoryRouter>
      <FournisseurTraduction>
        <Limites />
      </FournisseurTraduction>
    </MemoryRouter>,
  )

  const responsable = (
    await screen.findByRole('heading', { name: limites.responsableTitre })
  ).closest('section')!
  expect(responsable.textContent).toContain(RESPONSABLE_DONNEES)
  expect(responsable.textContent).not.toContain('{nom}')
  within(responsable).getByRole('link', { name: ADRESSE_CONTACT })

  const droits = screen
    .getByRole('heading', { name: limites.droitsTitre })
    .closest('section')!
  expect(within(droits).getAllByRole('listitem')).toHaveLength(4)
  expect(droits.textContent).toContain('cnpd.public.lu')
})
