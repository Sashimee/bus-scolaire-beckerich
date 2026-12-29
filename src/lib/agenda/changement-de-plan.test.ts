/**
 * Un export de décembre doit rester juste le 4 janvier 2027 : la série de l'ancien plan
 * s'arrête la veille, celle du campus prend le relais, et la synchronisation Google ne laisse
 * ni orphelin ni identifiant qui change de trajet.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { plansConnus, remplacerPlan, restaurerPlansEmbarques } from '../donnees'
import { contexteEnfant } from '../plan'
import type { Plan } from '../types'
import { AVANT_CAMPUS } from '../dates-test'
import { evenementsEnfant, icsEnfant, periodesDePlan, type EvenementRecurrent } from './index'
import { appartientALApplication, identifiantGoogle, synchroniserEnfant } from './google'
import { JOURS } from '../types'
import type { Adresse, Enfant, Jour, RepasMidi, Trajet } from '../types'

const HOVELANGE: Adresse = { libelle: 'Hovelange', localite: 'Hovelange', coord: [49.7228, 5.9049] }
// À deux pas de l'arrêt du campus : à pied sous le plan du campus, en bus avant.
const PRES_DU_CAMPUS: Adresse = { libelle: 'Jos Seyler', localite: 'Beckerich', coord: [49.72289, 5.89894] }

/**
 * Le registre de plans que l'export voit. Par défaut, le vrai ; un test peut le réduire au
 * seul plan d'avant le campus pour rejouer la synchronisation d'une famille qui a exporté
 * avant que le campus soit connu de l'application.
 */
const registre = vi.hoisted(() => ({ seulementAncien: false }))

vi.mock('../donnees', async (original) => {
  const reel = await original<typeof import('../donnees')>()
  return {
    ...reel,
    plansConnus: (): Plan[] => (registre.seulementAncien ? reel.plansConnus().slice(0, 1) : reel.plansConnus()),
  }
})

const options = {
  libelleTrajet: (t: Trajet) => t.type,
  nomArret: (id: string) => id,
  libelleRecuperation: 'À récupérer au Dillendapp',
  libelleDepose: 'À déposer au Dillendapp',
}

const enfant = (champs: Partial<Enfant> = {}): Enfant => ({
  id: 'e1',
  prenom: 'Léa',
  cycle: 'c2',
  repas: Object.fromEntries(JOURS.map((j) => [j, 'maison'])) as Record<Jour, RepasMidi>,
  periscolaire: false,
  ...champs,
})

const contexte = (e: Enfant, adresse: Adresse) => contexteEnfant(e, adresse, AVANT_CAMPUS)!

beforeEach(() => {
  // L'année exportée se choisit sur l'horloge : on la fixe au 22 décembre 2026, avant la
  // bascule, sans jamais attendre.
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date(2026, 11, 22, 12))
})

afterEach(() => {
  registre.seulementAncien = false
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('périodes de plan', () => {
  it('borne chaque période à la veille du plan suivant, sans rien coder en dur', () => {
    expect(periodesDePlan('2026-09-15', '2027-07-15', ['2025-09-15', '2027-01-04', '2027-03-01'])).toEqual([
      { valideDu: '2025-09-15', debut: '2026-09-15', fin: '2027-01-03' },
      { valideDu: '2027-01-04', debut: '2027-01-04', fin: '2027-02-28' },
      { valideDu: '2027-03-01', debut: '2027-03-01', fin: '2027-07-15' },
    ])
  })

  it('ignore un plan entièrement hors de l’année exportée', () => {
    expect(periodesDePlan('2026-09-15', '2027-07-15', ['2024-09-01', '2025-09-15'])).toEqual([
      { valideDu: '2025-09-15', debut: '2026-09-15', fin: '2027-07-15' },
    ])
    expect(periodesDePlan('2026-09-15', '2027-07-15', ['2027-09-01'])).toEqual([])
  })
})

describe('export iCalendar à cheval sur la bascule', () => {
  const ics = icsEnfant(contexte(enfant(), HOVELANGE), options)
  const series = ics.split('BEGIN:VEVENT').slice(1)
  const rrule = (s: string) => /RRULE:[^\r\n]+/.exec(s)![0]
  const dtstart = (s: string) => /DTSTART:(\d{8})/.exec(s)![1]

  it('contient la série de l’ancien plan, qui s’arrête la veille de la rentrée du campus', () => {
    const anciennes = series.filter((s) => rrule(s).includes('UNTIL=20270103T235959'))
    expect(anciennes.length).toBeGreaterThan(0)
    for (const s of anciennes) expect(Number(dtstart(s))).toBeLessThan(20270104)
  })

  it('contient la série du campus, qui commence à sa date de validité', () => {
    const nouvelles = series.filter((s) => rrule(s).includes('UNTIL=20270715T235959'))
    expect(nouvelles.length).toBeGreaterThan(0)
    for (const s of nouvelles) expect(Number(dtstart(s))).toBeGreaterThanOrEqual(20270104)
    // Le 4 janvier est un lundi : la première série du lundi y commence.
    expect(nouvelles.some((s) => dtstart(s) === '20270104' && rrule(s).includes('MO'))).toBe(true)
  })

  it('n’exclut que des dates comprises dans la période de la série', () => {
    for (const s of series) {
      const fin = /UNTIL=(\d{8})/.exec(s)![1]
      const debut = dtstart(s)
      for (const [, d] of s.matchAll(/(\d{8})T\d{6}(?=[,\r\n])/g)) {
        if (d === debut) continue
        expect(d >= debut && d <= fin).toBe(true)
      }
    }
  })

  it('n’émet aucun identifiant en double', () => {
    const uids = [...ics.matchAll(/UID:([^\r\n]+)/g)].map((m) => m[1])
    expect(new Set(uids).size).toBe(uids.length)
  })
})

describe('identifiants stables', () => {
  const evenements = evenementsEnfant(contexte(enfant(), HOVELANGE), options)

  it('ne dépendent pas de la position : retirer un jour ne déplace aucun identifiant', () => {
    const parId = new Map(evenements.map((e) => [e.id, e]))
    let communs = 0
    for (const jour of JOURS) {
      const variantes = [
        enfant({ repas: { ...enfant().repas, [jour]: 'dillendapp' } }),
        enfant({ bus: { ...Object.fromEntries(JOURS.map((j) => [j, 'aller-retour'])), [jour]: 'aucun' } as Enfant['bus'] }),
      ]
      for (const variante of variantes) {
        for (const e of evenementsEnfant(contexte(variante, HOVELANGE), options)) {
          const avant = parId.get(e.id)
          if (!avant) continue
          communs++
          // Un identifiant déjà connu désigne EXACTEMENT le même rendez-vous.
          expect([avant.titre, avant.lieu, avant.heure, avant.jours]).toEqual([e.titre, e.lieu, e.heure, e.jours])
        }
      }
    }
    expect(communs).toBeGreaterThan(0)
  })

  it('différencient les périodes de plan', () => {
    const periodes = new Set(evenements.map((e) => e.id.split('-')[1]))
    expect(periodes).toEqual(new Set(['20250915', '20270104']))
  })

  it('restent valides pour Google une fois encodés, et distincts', () => {
    const encodes = evenements.map((e) => identifiantGoogle(e.id))
    for (const id of encodes) {
      expect(id).toMatch(/^[a-v0-9]{5,1024}$/)
    }
    expect(new Set(encodes).size).toBe(encodes.length)
  })
})

/**
 * Un Google en mémoire : un agenda, des événements, et les mêmes refus que le vrai —
 * `PUT` d'un événement absent en 404, `POST` d'un identifiant pris en 409.
 */
function googleEnMemoire() {
  const store = new Map<string, Record<string, unknown>>()
  // Un événement supprimé garde son identifiant : `insert` le refuse en 409, et la première
  // mise à jour répond encore 404 (cache de Google), la suivante le ressuscite — mais
  // seulement si le corps dit `confirmed`.
  const tombes = new Map<string, number>()
  const appels: string[] = []
  const reponse = (statut: number, corps?: unknown) =>
    new Response(corps === undefined ? null : JSON.stringify(corps), { status: statut })

  vi.stubGlobal('localStorage', (() => {
    const m = new Map<string, string>()
    return {
      getItem: (c: string) => m.get(c) ?? null,
      setItem: (c: string, v: string) => void m.set(c, v),
      removeItem: (c: string) => void m.delete(c),
    }
  })())
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init: RequestInit = {}) => {
      const methode = init.method ?? 'GET'
      const chemin = url.replace('https://www.googleapis.com/calendar/v3', '')
      appels.push(`${methode} ${chemin}`)
      if (methode === 'POST' && chemin === '/calendars') return reponse(200, { id: 'agenda' })
      if (methode === 'GET' && chemin === '/calendars/agenda') return reponse(200, {})
      const m = /^\/calendars\/agenda\/events(?:\/([^?]+))?(?:\?.*)?$/.exec(chemin)
      if (!m) return reponse(500, { error: { message: `appel inattendu ${chemin}` } })
      const id = m[1] ? decodeURIComponent(m[1]) : undefined
      if (methode === 'GET') return reponse(200, { items: [...store.values()] })
      if (methode === 'PUT') {
        const corps = JSON.parse(init.body as string) as { status?: string }
        if (!store.has(id!)) {
          if (!tombes.has(id!)) return reponse(404, { error: { message: 'Not Found' } })
          const essais = (tombes.get(id!) ?? 0) + 1
          tombes.set(id!, essais)
          if (essais === 1) return reponse(404, { error: { message: 'Not Found' } })
          if (corps.status !== 'confirmed') return reponse(200, { status: 'cancelled' })
          tombes.delete(id!)
        }
        store.set(id!, corps as Record<string, unknown>)
        return reponse(200, {})
      }
      if (methode === 'POST') {
        const corps = JSON.parse(init.body as string) as { id: string }
        if (store.has(corps.id) || tombes.has(corps.id)) return reponse(409, { error: { message: 'identifier already exists' } })
        store.set(corps.id, corps)
        return reponse(200, {})
      }
      if (methode === 'DELETE') {
        if (!store.delete(id!)) return reponse(404, { error: { message: 'Not Found' } })
        tombes.set(id!, 0)
        return reponse(204)
      }
      return reponse(500, {})
    }),
  )
  return { store, appels, tombes }
}

const marque = (e: EvenementRecurrent) => ({ id: e.id, titre: e.titre })

describe('synchronisation à travers le changement de plan', () => {
  const lea = enfant()
  const sync = (evenements: EvenementRecurrent[], e: Enfant = lea) =>
    synchroniserEnfant('jeton', { id: e.id, prenom: e.prenom }, evenements, [e.id], true)

  it('resynchroniser deux fois le même export ne change rien', async () => {
    const { store } = googleEnMemoire()
    const evenements = evenementsEnfant(contexte(lea, HOVELANGE), options)
    await sync(evenements)
    const avant = [...store.keys()].sort()
    const r = await sync(evenements)
    expect([...store.keys()].sort()).toEqual(avant)
    expect(r.supprimes).toBe(0)
    expect(r.echecs).toBe(0)
  })

  it('termine la série de l’ancien plan en place et ajoute celle du campus, sans orphelin', async () => {
    const { store } = googleEnMemoire()
    registre.seulementAncien = true
    const sousAncienPlan = evenementsEnfant(contexte(lea, HOVELANGE), options)
    await sync(sousAncienPlan)
    const ids = [...store.keys()].sort()
    expect(ids.length).toBeGreaterThan(0)
    for (const e of store.values()) expect((e.recurrence as string[])[0]).toContain('UNTIL=20270715')

    registre.seulementAncien = false
    const sousLesDeux = evenementsEnfant(contexte(lea, HOVELANGE), options)
    const r = await sync(sousLesDeux)

    // Rien n'est retiré : les anciens identifiants désignent les mêmes trajets, la série
    // est seulement raccourcie, et celle du campus s'ajoute.
    expect(r.supprimes).toBe(0)
    for (const id of ids) {
      expect((store.get(id)!.recurrence as string[])[0]).toContain('UNTIL=20270103T235959Z')
    }
    expect([...store.keys()].sort()).toEqual(sousLesDeux.map((e) => identifiantGoogle(e.id)).sort())
    expect(store.size).toBeGreaterThan(ids.length)
  })

  it('aucun identifiant ne passe d’un trajet à un autre entre les deux plans', async () => {
    const { store } = googleEnMemoire()
    registre.seulementAncien = true
    await sync(evenementsEnfant(contexte(lea, HOVELANGE), options))
    const contenu = (e: Record<string, unknown>) =>
      `${e.summary}|${e.location}|${(e.start as { dateTime: string }).dateTime.slice(10)}`
    const avant = new Map([...store].map(([id, e]) => [id, contenu(e)]))

    registre.seulementAncien = false
    await sync(evenementsEnfant(contexte(lea, HOVELANGE), options))
    for (const [id, c] of avant) expect(contenu(store.get(id)!)).toBe(c)
  })

  it('retire ce que le plan du campus ne produit plus pour un trajet qui change d’identité', async () => {
    const { store } = googleEnMemoire()
    const evenements = evenementsEnfant(contexte(lea, HOVELANGE), options)
    await sync(evenements)

    const campus = evenements.filter((e) => e.debut >= '2027-01-04')
    expect(campus.length).toBeGreaterThan(1)
    // Un export où un trajet du campus a disparu et un autre a changé d'heure.
    const decale = { ...campus[1], id: campus[1].id.replace(/-\d{4}-/, '-0801-'), heure: '08:01' }
    const suivant = [
      ...evenements.filter((e) => !campus.includes(e)),
      decale,
      ...campus.slice(2),
    ]
    const r = await sync(suivant)

    expect(r.supprimes).toBe(2)
    expect([...store.keys()].sort()).toEqual(suivant.map((e) => identifiantGoogle(e.id)).sort())
    expect(store.has(identifiantGoogle(campus[0].id))).toBe(false)
    expect(store.has(identifiantGoogle(campus[1].id))).toBe(false)
  })

  it('termine les rendez-vous d’un enfant qui n’a plus de bus au campus', async () => {
    const proche = enfant({ cycle: 'c1', id: 'e9', prenom: 'Noé' })
    const ctx = contexte(proche, PRES_DU_CAMPUS)
    const evenements = evenementsEnfant(ctx, options)

    expect(evenements.length).toBeGreaterThan(0)
    // Tout ce qu'il a est borné à la veille du campus : plus rien ne court après.
    for (const e of evenements) expect(e.fin).toBe('2027-01-03')
    const ics = icsEnfant(ctx, options)
    expect(ics).toContain('UNTIL=20270103T235959')
    expect(ics).not.toContain('UNTIL=20270715T235959')
  })

  it('retire les rendez-vous d’une ancienne synchronisation quand plus rien n’est produit', async () => {
    const { store } = googleEnMemoire()
    const evenements = evenementsEnfant(contexte(lea, HOVELANGE), options)
    await sync(evenements)
    expect(store.size).toBeGreaterThan(0)

    const r = await sync([])
    expect(r.supprimes).toBe(evenements.length)
    expect(store.size).toBe(0)
  })

  it('ne crée pas d’agenda vide pour un enfant sans rendez-vous', async () => {
    const { appels } = googleEnMemoire()
    const r = await sync([])
    expect(r).toEqual({ agenda: 'Bus scolaire — Léa', ecrits: 0, supprimes: 0, echecs: 0 })
    expect(appels).toEqual([])
  })
})

describe('migration des événements des versions précédentes', () => {
  const lea = enfant({ id: 'lx9k2f-0' })
  const idAncien = (suffixe: string) => identifiantGoogle(`${lea.id}-${suffixe}`)
  const ancien = (suffixe: string, titre = 'Léa — aller-matin') => ({
    id: idAncien(suffixe),
    summary: titre,
    recurrence: ['RRULE:FREQ=WEEKLY;BYDAY=MO;UNTIL=20270715T235959Z'],
  })
  const sync = (evenements: EvenementRecurrent[]) =>
    synchroniserEnfant('jeton', { id: lea.id, prenom: lea.prenom }, evenements, [lea.id], true)

  it('reconnaît les identifiants positionnels et ceux des passages à la maison relais', () => {
    expect(appartientALApplication(ancien('aller-matin-0'), lea.id, 'Léa')).toBe(true)
    expect(appartientALApplication(ancien('retour-midi-12'), lea.id, 'Léa')).toBe(true)
    expect(appartientALApplication(ancien('depose-0700', 'Léa — À déposer'), lea.id, 'Léa')).toBe(true)
    expect(appartientALApplication(ancien('recuperation-1800', 'Léa — À récupérer'), lea.id, 'Léa')).toBe(true)
  })

  it('ne confond pas un événement du parent avec le sien', () => {
    // Même forme d'identifiant mais un autre titre, un identifiant tiré au hasard par
    // Google, ou l'identifiant d'un autre enfant.
    expect(appartientALApplication(ancien('aller-matin-0', 'Dentiste'), lea.id, 'Léa')).toBe(false)
    expect(appartientALApplication({ id: 'k3j2h1g0f9e8d7c6b5a4', summary: 'Léa — x' }, lea.id, 'Léa')).toBe(false)
    expect(appartientALApplication({ ...ancien('aller-matin-0'), id: identifiantGoogle('autre-aller-matin-0') }, lea.id, 'Léa')).toBe(false)
    // La marque d'un autre enfant l'emporte sur la forme de l'identifiant.
    expect(
      appartientALApplication(
        { ...ancien('aller-matin-0'), extendedProperties: { private: { busScolaireEnfant: 'autre' } } },
        lea.id,
        'Léa',
        [lea.id, 'autre'],
      ),
    ).toBe(false)
  })

  it('remplace les anciens identifiants sans doublon ni orphelin, et laisse les événements du parent', async () => {
    const { store } = googleEnMemoire()
    // Ce que la version précédente avait écrit : trois séries positionnelles.
    for (const e of [ancien('aller-matin-0'), ancien('retour-midi-1'), ancien('depose-0700', 'Léa — À déposer')]) {
      store.set(e.id, e)
    }
    // Ce que le parent a ajouté lui-même dans le même agenda.
    store.set('dentiste0lea', { id: 'dentiste0lea', summary: 'Dentiste' })
    store.set('k3j2h1g0f9e8d7c6b5a4', { id: 'k3j2h1g0f9e8d7c6b5a4', summary: 'Léa — fête de classe' })
    // Aucune mémoire d'agenda : on la pose comme une session déjà synchronisée.
    localStorage.setItem('bus-beckerich.google-agendas', JSON.stringify({ 'Bus scolaire — Léa': 'agenda' }))

    const evenements = evenementsEnfant(contexte(lea, HOVELANGE), options)
    const r = await sync(evenements)

    expect(r.supprimes).toBe(3)
    const attendus = evenements.map((e) => identifiantGoogle(e.id))
    expect([...store.keys()].filter((id) => !attendus.includes(id)).sort()).toEqual([
      'dentiste0lea',
      'k3j2h1g0f9e8d7c6b5a4',
    ])
    expect(attendus.every((id) => store.has(id))).toBe(true)
    expect(evenements.map(marque).length).toBe(new Set(attendus).size)

    // Une troisième passe ne trouve plus rien à retirer.
    expect((await sync(evenements)).supprimes).toBe(0)
  })

  it('ne touche pas aux événements d’un autre enfant du même prénom', async () => {
    const { store } = googleEnMemoire()
    const sosie = enfant({ id: 'zz-1', prenom: 'Léa' })
    const ids = [lea.id, sosie.id]
    await synchroniserEnfant('jeton', { id: sosie.id, prenom: sosie.prenom }, evenementsEnfant(contexte(sosie, HOVELANGE), options), ids, true)
    const duSosie = [...store.keys()]

    await synchroniserEnfant('jeton', { id: lea.id, prenom: lea.prenom }, evenementsEnfant(contexte(lea, HOVELANGE), options), ids, true)
    expect(duSosie.every((id) => store.has(id))).toBe(true)
  })

  it('compte une suppression refusée comme un échec, sans interrompre les autres', async () => {
    const { store } = googleEnMemoire()
    store.set(idAncien('aller-matin-0'), ancien('aller-matin-0'))
    store.set(idAncien('retour-midi-1'), ancien('retour-midi-1'))
    localStorage.setItem('bus-beckerich.google-agendas', JSON.stringify({ 'Bus scolaire — Léa': 'agenda' }))
    const reel = fetch
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init?: RequestInit) =>
        init?.method === 'DELETE' && String(url).includes(idAncien('aller-matin-0'))
          ? new Response(JSON.stringify({ error: { message: 'Quota' } }), { status: 403 })
          : reel(url, init),
      ),
    )
    const r = await sync([])
    expect(r).toMatchObject({ supprimes: 1, echecs: 1 })
  })
})

describe('retrait coupé, le réglage en production', () => {
  it('écrit les rendez-vous sans rien lister ni retirer', async () => {
    const lea = enfant()
    const { store, appels } = googleEnMemoire()
    const cible = { id: lea.id, prenom: lea.prenom }
    const evenements = evenementsEnfant(contexte(lea, HOVELANGE), options)
    await synchroniserEnfant('jeton', cible, evenements)

    const r = await synchroniserEnfant('jeton', cible, evenements.slice(1))
    expect(r).toMatchObject({ ecrits: evenements.length - 1, supprimes: 0, echecs: 0 })
    expect(store.size).toBe(evenements.length)
    expect(appels.filter((a) => a.startsWith('DELETE') || a.includes('/events?'))).toEqual([])
  })
})

describe('ce que la synchronisation ne doit jamais retirer, ou doit retirer en plus', () => {
  const lea = enfant()
  const sync = (evenements: EvenementRecurrent[], connus: string[] = [lea.id]) =>
    synchroniserEnfant('jeton', { id: lea.id, prenom: lea.prenom }, evenements, connus, true)
  const marqueDe = (enfantId: string) => ({ private: { busScolaireEnfant: enfantId } })

  it('laisse l’occurrence modifiée par le parent, qui hérite de la marque de sa série', async () => {
    const { store } = googleEnMemoire()
    const evenements = evenementsEnfant(contexte(lea, HOVELANGE), options)
    await sync(evenements)
    const serie = identifiantGoogle(evenements[0].id)
    // La note du parent sur le bus du 14 janvier : une exception, avec son identifiant
    // dérivé de la série et la propriété privée recopiée.
    const exception = { id: `${serie}_20270114T063400Z`, summary: 'Léa — note', recurringEventId: serie, extendedProperties: marqueDe(lea.id) }
    // Même chose si Google ne renvoie pas `recurringEventId` : le `_` suffit.
    const sansLien = { id: `${serie}_20270121T063400Z`, summary: 'Léa — autre', extendedProperties: marqueDe(lea.id) }
    store.set(exception.id, exception)
    store.set(sansLien.id, sansLien)

    const r = await sync(evenements)
    expect(r.supprimes).toBe(0)
    expect(store.has(exception.id) && store.has(sansLien.id)).toBe(true)
  })

  it('retire les événements marqués d’un enfant que l’appareil ne connaît plus', async () => {
    const { store } = googleEnMemoire()
    const evenements = evenementsEnfant(contexte(lea, HOVELANGE), options)
    await sync(evenements)
    store.set('fantome0aller', { id: 'fantome0aller', summary: 'Zoé — aller', extendedProperties: marqueDe('fantome') })
    store.set('frere0aller', { id: 'frere0aller', summary: 'Noé — aller', extendedProperties: marqueDe('frere') })

    const r = await sync(evenements, [lea.id, 'frere'])
    expect(r.supprimes).toBe(1)
    expect(store.has('fantome0aller')).toBe(false)
    expect(store.has('frere0aller')).toBe(true)
  })

  it('envoie un statut confirmé à chaque écriture', async () => {
    const { store } = googleEnMemoire()
    await sync(evenementsEnfant(contexte(lea, HOVELANGE), options))
    expect([...store.values()].every((e) => e.status === 'confirmed')).toBe(true)
  })

  it('ressuscite un événement supprimé quand sa série revient', async () => {
    const { store, tombes } = googleEnMemoire()
    const evenements = evenementsEnfant(contexte(lea, HOVELANGE), options)
    await sync(evenements)
    await sync([])
    expect(store.size).toBe(0)
    expect(tombes.size).toBe(evenements.length)

    const r = await sync(evenements)
    expect(r).toMatchObject({ ecrits: evenements.length, echecs: 0 })
    expect(store.size).toBe(evenements.length)
    expect([...store.values()].every((e) => e.status === 'confirmed')).toBe(true)
  })

  it('un listage refusé pour un enfant ne bloque pas le suivant, et le dit', async () => {
    const { store } = googleEnMemoire()
    const noe = enfant({ id: 'e2', prenom: 'Noé' })
    const reel = fetch
    let listages = 0
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init?: RequestInit) => {
        if ((init?.method ?? 'GET') === 'GET' && String(url).includes('/events?') && ++listages === 1) {
          return new Response(JSON.stringify({ error: { message: 'Backend Error' } }), { status: 500 })
        }
        return reel(url, init)
      }),
    )
    const connus = [lea.id, noe.id]
    const premier = await synchroniserEnfant('jeton', { id: lea.id, prenom: lea.prenom }, evenementsEnfant(contexte(lea, HOVELANGE), options), connus, true)
    store.set('fantome0aller', { id: 'fantome0aller', summary: 'Zoé — aller', extendedProperties: marqueDe('fantome') })
    const second = await synchroniserEnfant('jeton', { id: noe.id, prenom: noe.prenom }, evenementsEnfant(contexte(noe, HOVELANGE), options), connus, true)

    expect(premier).toMatchObject({ nettoyageEchoue: true, echecs: 0 })
    expect(premier.ecrits).toBeGreaterThan(0)
    expect(second.nettoyageEchoue).toBeUndefined()
    expect(second.supprimes).toBe(1)
  })
})

describe('champ `bus` du plan', () => {
  it('ne change ni les identifiants de service ni les UID de l’agenda', () => {
    const exporter = () => {
      const ics = icsEnfant(contexte(enfant(), HOVELANGE), options)
      return ics.split('\r\n').filter((l) => l.startsWith('UID:'))
    }
    const avecBus = exporter()
    const originaux = plansConnus()
    try {
      for (const plan of originaux) {
        remplacerPlan({ ...plan, lignes: plan.lignes.map(({ bus: _, ...ligne }) => ligne) })
      }
      expect(plansConnus().flatMap((p) => p.lignes).some((l) => l.bus)).toBe(false)
      expect(exporter()).toEqual(avecBus)
    } finally {
      restaurerPlansEmbarques()
    }
    expect(avecBus.length).toBeGreaterThan(0)
  })
})
