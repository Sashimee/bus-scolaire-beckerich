import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  avertissementAccepte,
  chargerFoyer,
  chargerLangue,
  enfantCalqueSur,
  enfantVierge,
  enregistrerFoyer,
} from './stockage'
import { chercherAdresses } from './adresses'
import { chargerJeton } from './agenda/google'
import { arret } from './donnees'
import { distanceVolOiseau } from './distance'
import { contexteEnfant, trajetsDuJour } from './plan'
import { dateSimulee, simulationActive } from './simulation'
import { langueInitiale } from '../i18n'
import { ADRESSES_EMBARQUEES, ARRET_OP_DER_HALTE_COMME_ADRESSE } from './fixtures-etat/adresses'
import { FOYERS_ARRETS_RETIRES } from './fixtures-etat/arrets-retires'
import { ETATS_FOYER } from './fixtures-etat/foyers'
import { CLES_STOCKAGE } from './fixtures-etat/reglages'
import type { Enfant, Foyer, Jour, RepasMidi } from './types'
import { JOURS } from './types'
import { APRES_CAMPUS, AVANT_CAMPUS } from './dates-test'

const grille = <T,>(v: T) => Object.fromEntries(JOURS.map((j) => [j, v])) as Record<Jour, T>

/** Un aîné entièrement réglé : c'est lui qu'on veut ne pas retaper. */
const aine: Enfant = {
  id: 'a',
  prenom: 'Léa',
  cycle: 'c2',
  repas: { ...grille<RepasMidi>('dillendapp'), mercredi: 'maison' },
  bus: { ...grille('aller-retour' as const), vendredi: 'aucun' as const },
  periscolaireMidi: true,
  periscolaireHorsMidi: true,
  dillendappDepuis: { ...grille<string | null>(null), lundi: '07:20' },
  dillendappJusqua: { ...grille<string | null>(null), lundi: '17:00' },
  adresses: {
    mardi: { soir: { libelle: 'Chez la nounou', localite: 'Schweich', coord: [49.72, 5.92] } },
  },
}

describe('nouvel enfant calqué sur un aîné', () => {
  const cadet = enfantCalqueSur(aine, 'b', '  Tom ', 'c4')

  it('prend son propre prénom et son propre cycle', () => {
    expect(cadet.id).toBe('b')
    expect(cadet.prenom).toBe('Tom')
    expect(cadet.cycle).toBe('c4')
  })

  it('reprend le rythme de la semaine', () => {
    expect(cadet.repas).toEqual(aine.repas)
    expect(cadet.bus).toEqual(aine.bus)
    expect(cadet.periscolaireMidi).toBe(true)
    expect(cadet.periscolaireHorsMidi).toBe(true)
    expect(cadet.dillendappDepuis).toEqual(aine.dillendappDepuis)
    expect(cadet.dillendappJusqua).toEqual(aine.dillendappJusqua)
  })

  it('reprend les adresses particulières, sans les partager en mémoire', () => {
    // Un mardi chez la nounou vaut rarement pour un seul des enfants. Mais modifier
    // celle du cadet ne doit pas déplacer celle de l'aîné.
    expect(cadet.adresses?.mardi?.soir?.libelle).toBe('Chez la nounou')
    cadet.adresses!.mardi!.soir!.libelle = 'Ailleurs'
    expect(aine.adresses?.mardi?.soir?.libelle).toBe('Chez la nounou')
  })

  it('déduit les inscriptions d’un aîné qui n’en portait pas', () => {
    // Une configuration enregistrée avant la séparation des deux cases ne doit pas
    // transmettre au cadet une grille de midi qui s'évapore.
    const ancien = { ...aine, periscolaireMidi: undefined, periscolaireHorsMidi: undefined }
    const copie = enfantCalqueSur(ancien, 'c', 'Anna', 'c1')
    expect(copie.periscolaireMidi).toBe(true)
    expect(copie.periscolaireHorsMidi).toBe(true)
  })
})

describe('nouvel enfant sans modèle', () => {
  const seul = enfantVierge('a', ' Léa ', 'c2')

  it('part d’une page blanche', () => {
    expect(seul.prenom).toBe('Léa')
    expect(seul.repas).toEqual(grille('maison'))
    expect(seul.bus).toEqual(grille('aller-retour'))
    expect(seul.periscolaireMidi).toBe(false)
    expect(seul.periscolaireHorsMidi).toBe(false)
    expect(seul.dillendappDepuis).toEqual(grille(null))
    expect(seul.adresses).toEqual({})
  })
})

/**
 * jsdom ne fournit pas `localStorage` sous ce banc (voir `simulation.test.ts`) : sans ce
 * stockage en mémoire, `chargerFoyer` retomberait sur le foyer vide et chaque test
 * ci-dessous passerait sans avoir rien relu.
 */
const memoire = new Map<string, string>()
vi.stubGlobal('localStorage', {
  getItem: (c: string) => memoire.get(c) ?? null,
  setItem: (c: string, v: string) => void memoire.set(c, v),
  removeItem: (c: string) => void memoire.delete(c),
})

const formes = (cle: string) => CLES_STOCKAGE.find((c) => c.cle === cle)!.formes

/** Le plan de la semaine se calcule pour chaque enfant, et ne passe que par des arrêts connus. */
function semaineCalculable(foyer: Foyer) {
  for (const e of foyer.enfants) {
    for (const date of [AVANT_CAMPUS, APRES_CAMPUS]) {
      const ctx = contexteEnfant(e, foyer.adresse!, date)
      expect(ctx, `${e.prenom} au ${date}`).not.toBeNull()
      for (const jour of JOURS) {
        const journee = trajetsDuJour(ctx!, jour)
        for (const t of journee.trajets) {
          expect(() => arret(t.depart.arret.id)).not.toThrow()
          expect(() => arret(t.arrivee.arret.id)).not.toThrow()
        }
      }
    }
  }
}

describe('foyers enregistrés par les versions antérieures', () => {
  beforeEach(() => memoire.clear())

  for (const etat of ETATS_FOYER) {
    describe(`${etat.commit} — ${etat.forme}`, () => {
      const relire = () => {
        memoire.set('bus-beckerich.foyer', JSON.stringify(etat.stocke))
        return chargerFoyer()
      }

      it('retrouve l’adresse et chaque enfant, sans rien perdre de ce qui était saisi', () => {
        const relu = relire()
        expect(relu.adresse).toEqual(etat.stocke.adresse)
        expect(relu.enfants).toHaveLength(etat.stocke.enfants.length)
        relu.enfants.forEach((e, i) => expect(e).toMatchObject(etat.stocke.enfants[i]))
      })

      it('complète ce qui n’existait pas encore, jour par jour', () => {
        for (const e of relire().enfants) {
          for (const grilleDuJour of [e.repas, e.bus, e.dillendappDepuis, e.dillendappJusqua]) {
            expect(Object.keys(grilleDuJour!).sort()).toEqual([...JOURS].sort())
          }
          expect(e.adresses).toBeTypeOf('object')
        }
      })

      it('garde les inscriptions au Dillendapp que la saisie impliquait', () => {
        const inscriptions = relire().enfants.map((e) => ({
          midi: e.periscolaireMidi,
          horsMidi: e.periscolaireHorsMidi,
        }))
        expect(inscriptions).toEqual(etat.inscriptions)
      })

      it('se relit à l’identique une fois réenregistré', () => {
        const relu = relire()
        enregistrerFoyer(relu)
        expect(chargerFoyer()).toEqual(relu)
      })

      it('calcule encore la semaine de chaque enfant', () => {
        const relu = relire()
        // Seul le foyer vide du premier lancement n'a pas d'adresse : l'application n'a
        // jamais permis d'ajouter un enfant avant le domicile.
        if (relu.enfants.length === 0) return
        expect(relu.adresse).not.toBeNull()
        semaineCalculable(relu)
      })
    })
  }
})

describe('foyers qui dépendent d’un arrêt que le plan du campus 2027 retire', () => {
  beforeEach(() => memoire.clear())

  for (const { arret: retire, lien, foyer } of FOYERS_ARRETS_RETIRES) {
    describe(`${retire.id} — ${lien}`, () => {
      it('habite bien à côté de cet arrêt', () => {
        // Sans quoi la fixture n'éprouverait plus rien, en silence.
        expect(distanceVolOiseau(foyer.adresse!.coord, retire.coord)).toBeLessThan(300)
      })

      it('se relit sans perdre aucun enfant', () => {
        memoire.set('bus-beckerich.foyer', JSON.stringify(foyer))
        const relu = chargerFoyer()
        expect(relu.enfants.map((e) => [e.id, e.prenom, e.cycle])).toEqual(
          foyer.enfants.map((e) => [e.id, e.prenom, e.cycle]),
        )
        expect(relu.enfants).toEqual(foyer.enfants)
      })

      it('garde un plan calculable pour chaque enfant, sans exception', () => {
        memoire.set('bus-beckerich.foyer', JSON.stringify(foyer))
        semaineCalculable(chargerFoyer())
      })
    })
  }
})

describe('adresses des fixtures', () => {
  it('sortent toutes du jeu d’adresses embarqué', () => {
    for (const a of ADRESSES_EMBARQUEES) {
      const trouvee = chercherAdresses(`${a.libelle} ${a.localite}`).find(
        (t) => t.libelle === a.libelle && t.localite === a.localite,
      )
      expect(trouvee?.coord, a.libelle).toEqual(a.coord)
    }
  })

  it('placent l’arrêt choisi comme adresse à l’endroit de l’arrêt', () => {
    expect(ARRET_OP_DER_HALTE_COMME_ADRESSE.coord).toEqual(
      FOYERS_ARRETS_RETIRES.find((f) => f.arret.id === 'hovelange-op-der-halte')!.arret.coord,
    )
  })
})

describe('réglages enregistrés par les versions antérieures', () => {
  beforeEach(() => memoire.clear())
  afterEach(() => vi.useRealTimers())

  it('retrouve la langue choisie, quelle qu’elle soit', () => {
    for (const { brut } of formes('bus-beckerich.langue')) {
      memoire.set('bus-beckerich.langue', brut)
      expect(chargerLangue()).toBe(JSON.parse(brut))
      expect(langueInitiale()).toBe(JSON.parse(brut))
    }
  })

  it('n’affiche pas de nouveau l’avertissement déjà accepté', () => {
    for (const { brut } of formes('bus-beckerich.avertissement-accepte')) {
      memoire.set('bus-beckerich.avertissement-accepte', brut)
      expect(avertissementAccepte()).toBe(true)
    }
  })

  it('reprend la session Google, avec ou sans jeton de rafraîchissement', () => {
    for (const { brut } of formes('bus-beckerich.google-session')) {
      const session = JSON.parse(brut) as { jeton: string; expire: number }
      vi.useFakeTimers({ toFake: ['Date'] })
      vi.setSystemTime((session.expire - 600) * 1000)
      memoire.set('bus-beckerich.google-session', brut)
      expect(chargerJeton()).toBe(session.jeton)
    }
  })

  it('retrouve la date simulée de la mise au point', () => {
    memoire.set('bus-beckerich.simulation', formes('bus-beckerich.simulation')[0].brut)
    memoire.set('bus-beckerich.simulation-date', formes('bus-beckerich.simulation-date')[0].brut)
    expect(simulationActive()).toBe(true)
    expect(dateSimulee()).toEqual(new Date(2027, 1, 15, 7, 12))
  })
})

describe('inventaire des clés de stockage', () => {
  /**
   * Toutes les clés que le code écrit aujourd'hui doivent avoir leurs fixtures. Une
   * clé nouvelle oblige à se demander ce que deviendra son ancienne valeur — c'est le
   * seul moment où la question se pose à coût nul.
   */
  it('n’oublie aucune clé que le code utilise', () => {
    const sources = import.meta.glob<string>(['../**/*.{ts,tsx}', '!../**/*.test.{ts,tsx}'], {
      query: '?raw',
      import: 'default',
      eager: true,
    })
    const evenements = new Set(['bus-beckerich.invite-installation'])
    const utilisees = new Set<string>()
    for (const [chemin, texte] of Object.entries(sources)) {
      if (chemin.includes('/fixtures-etat/')) continue
      for (const m of texte.matchAll(/'(bus-beckerich\.[a-z-]+)'/g)) {
        if (!evenements.has(m[1])) utilisees.add(m[1])
      }
    }
    expect([...utilisees].sort()).toEqual(CLES_STOCKAGE.map((c) => c.cle).sort())
  })

  it('a au moins une forme pour chaque clé qui survit à la fermeture de l’onglet', () => {
    for (const c of CLES_STOCKAGE.filter((c) => c.stockage === 'local')) {
      expect(c.formes.length, c.cle).toBeGreaterThan(0)
    }
  })
})
