import { describe, expect, it, vi } from 'vitest'
import source from '../public/push-handler.js?raw'

async function recevoir(donnees: object, rangee: string | null, navigateur = 'en-GB') {
  const ecouteurs = new Map<string, (e: unknown) => void>()
  const montrer = vi.fn()
  const self = {
    addEventListener: (type: string, f: (e: unknown) => void) => ecouteurs.set(type, f),
    registration: { showNotification: montrer },
    navigator: { language: navigateur },
    caches: {
      open: async () => ({
        match: async () => (rangee === null ? undefined : new Response(rangee)),
      }),
    },
  }
  new Function('self', source)(self)
  let fini: Promise<unknown> = Promise.resolve()
  ecouteurs.get('push')!({
    data: { json: () => donnees },
    waitUntil: (p: Promise<unknown>) => (fini = p),
  })
  await fini
  const [titre, options] = montrer.mock.calls[0]
  return [titre, options.body]
}

const retard = {
  titre: 'Titre fr',
  corps: 'Corps fr',
  textes: {
    fr: { titre: 'Titre fr', corps: 'Corps fr' },
    de: { titre: 'Titel', corps: 'Text' },
    en: { titre: 'Title', corps: 'Body' },
  },
}

describe('langue des notifications de retard', () => {
  it('suit la langue choisie dans l’application', async () => {
    expect(await recevoir(retard, 'de')).toEqual(['Titel', 'Text'])
  })

  it('retombe sur la langue du navigateur, puis sur le français', async () => {
    expect(await recevoir(retard, null)).toEqual(['Title', 'Body'])
    expect(await recevoir(retard, null, 'it-IT')).toEqual(['Titre fr', 'Corps fr'])
  })

  it('laisse intacte une annonce qui n’a qu’un texte', async () => {
    expect(await recevoir({ titre: 'T', corps: 'C' }, 'de')).toEqual(['T', 'C'])
  })
})
