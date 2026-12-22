import { describe, expect, it } from 'vitest'
import { readdirSync, readFileSync } from 'node:fs'
import { cycleSansBus, cycles, maisonRelais, repartitionAu } from './donnees'
import planReel from '../data/plan-2025-2026.json'
import planCampus from '../data/plan-2026-2027-campus.json'
import type { Plan } from './types'

const arretsDesservis = (p: unknown) =>
  new Set((p as Plan).lignes.flatMap((l) => l.services.flatMap((s) => s.arrets.map((a) => a.arret))))

const sitesEtArrets = (date: string) =>
  Object.fromEntries(repartitionAu(date).cycles.map((c) => [c.id, [c.site, c.arretEcole]]))

describe('répartition des cycles avant le campus', () => {
  it.each(['2026-09-15', '2026-12-18', '2026-12-30', '2027-01-03'])(
    'reste celle que calcule le moteur le %s',
    (date) => {
      expect(repartitionAu(date)).toEqual({ cycles, maisonRelais })
    },
  )

  it('est desservie par le plan 2025/2026, école de chaque cycle et maison relais', () => {
    const desservis = arretsDesservis(planReel)
    const { cycles: enVigueur, maisonRelais: relais } = repartitionAu('2026-12-18')
    for (const c of enVigueur) expect(desservis, c.id).toContain(c.arretEcole)
    expect(desservis).toContain(relais.arret)
  })
})

describe('répartition des cycles au campus, dès le 2027-01-04 (brochure pp. 2-5)', () => {
  it('envoie le précoce et le cycle 1 au campus, et laisse les cycles 2 à 4 sur leurs sites', () => {
    expect(sitesEtArrets('2027-01-04')).toEqual({
      precoce: ['beckerich-campus', 'beckerich-campus'],
      c1: ['beckerich-campus', 'beckerich-campus'],
      c2: ['noerdange', 'noerdange-ecole'],
      c3: ['elvange', 'elvange-ecole'],
      c4: ['beckerich', 'beckerich-ecole'],
    })
  })

  it('installe le SEA Dillendapp au campus sans toucher à ses heures d’accueil', () => {
    const relais = repartitionAu('2027-01-04').maisonRelais
    expect(relais.arret).toBe('beckerich-campus')
    expect([relais.adresse, relais.codePostal, relais.localite]).toEqual([
      '5, Jos Seyler Strooss',
      'L-8522',
      'Beckerich',
    ])
    expect(relais.precision).toBe('approximative')
    expect(relais.horaires).toEqual(maisonRelais.horaires)
    expect(relais.nom).toBe(maisonRelais.nom)
  })

  it('vaut encore en fin d’année scolaire', () => {
    expect(sitesEtArrets('2027-07-15')).toEqual(sitesEtArrets('2027-01-04'))
  })

  it('ne renvoie à aucun arrêt que le plan du campus ne dessert pas', () => {
    const desservis = arretsDesservis(planCampus)
    const { cycles: enVigueur, maisonRelais: relais } = repartitionAu('2027-01-04')
    for (const c of enVigueur) expect(desservis, c.id).toContain(c.arretEcole)
    expect(desservis).toContain(relais.arret)
  })

  it('ne donne pas de bus au précoce pour autant (règlement, art. 1, p. 13)', () => {
    expect(cycleSansBus('precoce')).toBe(true)
  })
})

describe('horaires de cours du précoce et du cycle 1 au campus (p. 4)', () => {
  const parCycle = (planCampus as unknown as Plan).horairesEcole.parCycle

  it('reprennent ceux relevés en double saisie', () => {
    expect(parCycle.precoce).toMatchObject({
      matin: { debut: '07:55', fin: '11:45' },
      apresMidi: { debut: '14:00', fin: '15:45' },
    })
    expect(parCycle.c1).toMatchObject({
      matin: { debut: '08:00', fin: '11:50' },
      apresMidi: { debut: '14:00', fin: '15:45' },
    })
  })

  it('n’ont cours l’après-midi que lundi, mercredi et vendredi', () => {
    expect((planCampus as unknown as Plan).horairesEcole.jours.apresMidi).toEqual([
      'lundi',
      'mercredi',
      'vendredi',
    ])
  })

  it('sont inchangés par rapport au plan 2025/2026, comme la brochure l’annonce', () => {
    const avant = (planReel as unknown as Plan).horairesEcole.parCycle
    for (const c of ['precoce', 'c1'] as const) {
      expect(parCycle[c]).toMatchObject({ matin: avant[c].matin, apresMidi: avant[c].apresMidi })
    }
  })
})

describe('le plan figé au chargement', () => {
  // Un onglet ouvert à minuit gardait l'ancien plan sur tout écran qui lisait `plan`.
  // Le seul lecteur toléré est l'agenda, en cours de réécriture (#49).
  const LECTEURS_TOLERES = ['src/lib/agenda/evenements.ts']
  const importeLePlanFige = /import\s*\{[^}]*\bplan\b[^}]*\}\s*from\s*'[^']*\/donnees'/

  const fichiers = (dossier: string): string[] =>
    readdirSync(dossier, { withFileTypes: true }).flatMap((e) => {
      const chemin = `${dossier}/${e.name}`
      if (e.isDirectory()) return fichiers(chemin)
      return /\.tsx?$/.test(e.name) && !/\.test\.tsx?$/.test(e.name) ? [chemin] : []
    })

  it('n’est lu par aucun module de l’application', () => {
    const lecteurs = fichiers('src').filter((f) => importeLePlanFige.test(readFileSync(f, 'utf8')))
    expect(lecteurs.filter((f) => !LECTEURS_TOLERES.includes(f))).toEqual([])
  })
})
