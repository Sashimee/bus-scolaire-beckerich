import { describe, expect, it } from 'vitest'
import {
  arretEcoleDuCycle,
  arrets,
  cyclesProposes,
  planAu,
  remplacerPlan,
  siteDuCycle,
} from './donnees'
import {
  ajusterDillendapp,
  ajustementsDillendapp,
  bornesDillendapp,
  contexteEnfant,
  coursApresMidi,
  deduireInscriptions,
  trajetsDuJour,
} from './plan'
import { distanceMarche, tempsMarche } from './distance'
import type { Adresse, Cycle, Enfant, Jour, RepasMidi, SensAdresse, TypeTrajet } from './types'
import { JOURS } from './types'
import { PLAN_ACTUEL } from './dates-test'

const plan = planAu(PLAN_ACTUEL)

/** Fabrique un enfant dont le repas de midi est le même tous les jours. */
function enfant(cycle: Cycle, repas: RepasMidi, prenom = 'Test'): Enfant {
  return {
    id: prenom,
    prenom,
    cycle,
    repas: Object.fromEntries(JOURS.map((j) => [j, repas])) as Record<Jour, RepasMidi>,
  }
}

const adresse = (libelle: string, lat: number, lon: number): Adresse => ({
  libelle,
  localite: libelle,
  coord: [lat, lon],
})

// Adresses réelles de villages différents de la commune.
const HOVELANGE = adresse('Hovelange', 49.7228, 5.9049)
const LEVELANGE = adresse('Levelange', 49.7389, 5.8557)
const HUTTANGE = adresse('Huttange', 49.7355, 5.898)
const SCHWEICH = adresse('Schweich', 49.7209, 5.9214)

/** Les types de trajets d'une journée, dans l'ordre. */
function types(ctx: ReturnType<typeof contexteEnfant>, jour: Jour): TypeTrajet[] {
  return trajetsDuJour(ctx!, jour).trajets.map((t) => t.type)
}

describe('répartition des cycles', () => {
  it('associe chaque cycle au bon site scolaire', () => {
    expect(siteDuCycle('c1', PLAN_ACTUEL).localite).toBe('Oberpallen')
    expect(siteDuCycle('c2', PLAN_ACTUEL).localite).toBe('Noerdange')
    expect(siteDuCycle('c3', PLAN_ACTUEL).localite).toBe('Elvange')
    expect(siteDuCycle('c4', PLAN_ACTUEL).localite).toBe('Beckerich')
    expect(siteDuCycle('precoce', PLAN_ACTUEL).localite).toBe('Beckerich')
  })

  it("change d'arrêt d'école quand l'enfant change de cycle", () => {
    expect(arretEcoleDuCycle('c2', PLAN_ACTUEL).id).toBe('noerdange-ecole')
    expect(arretEcoleDuCycle('c3', PLAN_ACTUEL).id).toBe('elvange-ecole')
  })

  it('ne propose pas le précoce : ces enfants ne prennent pas le bus', () => {
    expect(cyclesProposes('c1')).toEqual(['c1', 'c2', 'c3', 'c4'])
    expect(cyclesProposes('c4')).not.toContain('precoce')
  })

  it('garde le précoce en tête pour un enfant qui en vient déjà', () => {
    expect(cyclesProposes('precoce')).toEqual(['precoce', 'c1', 'c2', 'c3', 'c4'])
  })
})

describe('rythme scolaire', () => {
  it("n'a cours l'après-midi que les lundi, mercredi et vendredi", () => {
    expect(coursApresMidi('lundi', '2026-10-05')).toBe(true)
    expect(coursApresMidi('mercredi', '2026-10-05')).toBe(true)
    expect(coursApresMidi('vendredi', '2026-10-05')).toBe(true)
    expect(coursApresMidi('mardi', '2026-10-05')).toBe(false)
    expect(coursApresMidi('jeudi', '2026-10-05')).toBe(false)
  })
})

describe('nombre de trajets selon le jour et le repas', () => {
  it('un lundi, un enfant qui rentre manger fait quatre trajets', () => {
    const ctx = contexteEnfant(enfant('c2', 'maison'), HOVELANGE, PLAN_ACTUEL)
    expect(types(ctx, 'lundi')).toEqual([
      'aller-matin',
      'retour-midi',
      'aller-apres-midi',
      'retour-soir',
    ])
  })

  it('un mardi, il n’en fait que deux : pas de cours l’après-midi', () => {
    const ctx = contexteEnfant(enfant('c2', 'maison'), HOVELANGE, PLAN_ACTUEL)
    expect(types(ctx, 'mardi')).toEqual(['aller-matin', 'retour-midi'])
  })

  it('un lundi, un enfant qui mange au Dillendapp ne fait que deux trajets utiles au parent', () => {
    const ctx = contexteEnfant(enfant('c2', 'dillendapp'), HOVELANGE, PLAN_ACTUEL)
    const journee = trajetsDuJour(ctx!, 'lundi')
    const parent = journee.trajets.filter((t) => t.concerneParent).map((t) => t.type)
    expect(parent).toEqual(['aller-matin', 'retour-soir'])
  })

  it("signale l'absence de retour le mardi pour un enfant resté au Dillendapp", () => {
    const ctx = contexteEnfant(enfant('c2', 'dillendapp'), HOVELANGE, PLAN_ACTUEL)
    const journee = trajetsDuJour(ctx!, 'mardi')
    expect(journee.manquants).toContain('retour-soir')
  })
})

describe('grille de repas mixte', () => {
  it('gère un enfant au Dillendapp le lundi et à la maison le mardi', () => {
    const e = enfant('c2', 'maison', 'Léa')
    e.repas.lundi = 'dillendapp'
    const ctx = contexteEnfant(e, HOVELANGE, PLAN_ACTUEL)

    const lundi = trajetsDuJour(ctx!, 'lundi')
    const mardi = trajetsDuJour(ctx!, 'mardi')

    expect(lundi.trajets.some((t) => t.type === 'navette-dillendapp-midi')).toBe(true)
    expect(lundi.trajets.some((t) => t.type === 'retour-midi')).toBe(false)

    expect(mardi.trajets.map((t) => t.type)).toEqual(['aller-matin', 'retour-midi'])
    expect(mardi.manquants).toHaveLength(0)
  })
})

describe('choix de la ligne selon le sens de circulation', () => {
  it("envoie un enfant d'Hovelange scolarisé à Noerdange sur l'Aller 2, pas l'Aller 1", () => {
    // L'Aller 1 dessert Noerdange (07:30) AVANT Hovelange (07:44) : il ne peut pas
    // servir ce trajet. Seul l'Aller 2 convient.
    const ctx = contexteEnfant(enfant('c2', 'maison'), HOVELANGE, PLAN_ACTUEL)
    const aller = trajetsDuJour(ctx!, 'lundi').trajets.find((t) => t.type === 'aller-matin')
    expect(aller?.ligne.id).toBe('aller-2')
    expect(aller?.arrivee.heure).toBe('08:00')
  })

  it("envoie un enfant d'Hovelange scolarisé à Oberpallen sur l'Aller 1", () => {
    const ctx = contexteEnfant(enfant('c1', 'maison'), HOVELANGE, PLAN_ACTUEL)
    const aller = trajetsDuJour(ctx!, 'lundi').trajets.find((t) => t.type === 'aller-matin')
    expect(aller?.ligne.id).toBe('aller-1')
    expect(aller?.arrivee.arret.id).toBe('oberpallen-ecole')
  })

  it('fait monter un enfant de Schweich à Peiffer et non à un arrêt plus lointain', () => {
    const ctx = contexteEnfant(enfant('c3', 'maison'), SCHWEICH, PLAN_ACTUEL)
    expect(ctx?.arretDomicile.id).toBe('schweich-peiffer')
  })
})

describe('règles Dillendapp', () => {
  it('fait rejoindre la maison relais à un C3 par le Retour 2, comme le prévoit le plan', () => {
    const ctx = contexteEnfant(enfant('c3', 'dillendapp'), HOVELANGE, PLAN_ACTUEL)
    const navette = trajetsDuJour(ctx!, 'lundi').trajets.find(
      (t) => t.type === 'navette-dillendapp-midi',
    )
    expect(navette?.ligne.id).toBe('retour-2')
    expect(navette?.depart.heure).toBe('12:14')
  })

  it('réserve le bus Aller Dillendapp aux C2 inscrits, et le leur propose bien', () => {
    const ctx = contexteEnfant(enfant('c2', 'dillendapp'), HOVELANGE, PLAN_ACTUEL)
    const navette = trajetsDuJour(ctx!, 'lundi').trajets.find(
      (t) => t.type === 'navette-dillendapp-midi',
    )
    expect(navette?.ligne.id).toBe('aller-dillendapp')
    expect(navette?.depart.heure).toBe('12:10')
  })

  it("n'ouvre pas le bus Dillendapp à un enfant qui rentre manger", () => {
    const ctx = contexteEnfant(enfant('c2', 'maison'), HOVELANGE, PLAN_ACTUEL)
    const journee = trajetsDuJour(ctx!, 'lundi')
    expect(journee.trajets.every((t) => t.ligne.id !== 'aller-dillendapp')).toBe(true)
  })

  // R64 : la maison relais est à 86 m de l'école de Beckerich, donc au même arrêt. La
  // garde existait, mais sur une seule des quatre branches — un C4 recevait un bus
  // beckerich-ecole → beckerich-ecole, et l'annonce d'une navette « manquante ».
  it("ne fait pas prendre le bus à un C4 pour 86 m entre l'école et la maison relais", () => {
    const ctx = contexteEnfant(enfant('c4', 'dillendapp'), HOVELANGE, PLAN_ACTUEL)
    const journee = trajetsDuJour(ctx!, 'lundi')
    const types = journee.trajets.map((t) => t.type)
    expect(types).not.toContain('navette-dillendapp-midi')
    expect(types).not.toContain('navette-dillendapp-retour')
    expect(journee.manquants).toEqual([])
    expect(journee.trajets.every((t) => t.depart.arret.id !== t.arrivee.arret.id)).toBe(true)
  })

  it("ramène un C4 chez lui le soir quand il quitte la maison relais après la classe", () => {
    const e = enfant('c4', 'dillendapp')
    e.dillendappJusqua = Object.fromEntries(JOURS.map((j) => [j, '17:00'])) as Record<
      Jour,
      string | null
    >
    const journee = trajetsDuJour(contexteEnfant(e, HOVELANGE, PLAN_ACTUEL)!, 'lundi')
    // Il reste sur place jusqu'à 17:00 : aucun bus du soir ne le concerne, et surtout
    // pas un « retour » de l'école vers l'école. C'est le parent qui vient le chercher.
    expect(journee.trajets.map((t) => t.type)).not.toContain('retour-soir-dillendapp')
    expect(journee.manquants).toEqual([])
    expect(journee.recuperation).toEqual({ lieu: 'dillendapp', heure: '17:00' })
  })

  it('garde les navettes pour les cycles dont l’école est loin de la maison relais', () => {
    const journee = trajetsDuJour(contexteEnfant(enfant('c2', 'dillendapp'), HOVELANGE, PLAN_ACTUEL)!, 'lundi')
    const types = journee.trajets.map((t) => t.type)
    expect(types).toContain('navette-dillendapp-midi')
    expect(types).toContain('navette-dillendapp-retour')
  })
})

describe('cycles sans transport scolaire', () => {
  // R65 : `CYCLES_SANS_BUS` ne servait qu'à filtrer une liste déroulante. Le moteur
  // rendait au précoce quatre trajets affirmatifs et `manquants: []` — l'application
  // n'omettait pas de dire ce qu'elle ignore, elle affirmait ce qui est faux.
  it('ne rend aucun trajet à un enfant du précoce', () => {
    const ctx = contexteEnfant(enfant('precoce', 'maison'), HOVELANGE, PLAN_ACTUEL)!
    expect(ctx.sansTransport).toBe(true)
    for (const jour of JOURS) {
      const journee = trajetsDuJour(ctx, jour)
      expect(journee.trajets, `${jour} devrait être sans bus`).toEqual([])
      expect(journee.manquants).toEqual([])
    }
  })

  it('laisse les cycles desservis intacts', () => {
    for (const cycle of ['c1', 'c2', 'c3', 'c4'] as Cycle[]) {
      const ctx = contexteEnfant(enfant(cycle, 'maison'), HOVELANGE, PLAN_ACTUEL)!
      expect(ctx.sansTransport).toBe(false)
      expect(trajetsDuJour(ctx, 'lundi').trajets.length).toBeGreaterThan(0)
    }
  })
})

describe('cas particulier de Huttange', () => {
  it('rattache un enfant de Huttange à son arrêt de village', () => {
    const ctx = contexteEnfant(enfant('c3', 'maison'), HUTTANGE, PLAN_ACTUEL)
    expect(ctx?.arretDomicile.id).toBe('huttange')
  })

  it("porte la note du plan sur le départ de 07:25 réservé aux C3 d'Elvange", () => {
    const ctx = contexteEnfant(enfant('c3', 'maison'), HUTTANGE, PLAN_ACTUEL)
    const aller = trajetsDuJour(ctx!, 'lundi').trajets.find((t) => t.type === 'aller-matin')
    expect(aller?.ligne.id).toBe('aller-1')
    expect(aller?.depart.heure).toBe('07:25')
    expect(aller?.notes).toContain('huttange-c3-uniquement')
  })

  it('donne à un C2 de Huttange l’Aller 3, comme l’indique la note du plan', () => {
    // L'Aller 1 de 07:25 lui est fermé (réservé aux C3 d'Elvange par l'astérisque du
    // plan) et l'Aller 2 ne dessert pas Huttange : il reste l'Aller 3.
    const ctx = contexteEnfant(enfant('c2', 'maison'), HUTTANGE, PLAN_ACTUEL)
    const aller = trajetsDuJour(ctx!, 'lundi').trajets.find((t) => t.type === 'aller-matin')
    expect(aller?.ligne.id).toBe('aller-3')
    // L'Aller 3 est une navette qui passe DEUX FOIS à Huttange, à 07:34 puis à 07:55.
    // On retient le second passage : il mène à Noerdange en trois minutes, là où le
    // premier ferait faire à l'enfant toute la boucle par Oberpallen.
    expect(aller?.depart.heure).toBe('07:55')
    expect(aller?.arrivee.heure).toBe('07:58')
  })
})

describe("usage partiel du bus", () => {
  const avecBus = (c: Cycle, repas: RepasMidi, usages: Partial<Record<Jour, 'aller-retour' | 'aller' | 'retour' | 'aucun'>>) => {
    const e = enfant(c, repas)
    e.bus = Object.fromEntries(
      JOURS.map((j) => [j, usages[j] ?? 'aller-retour']),
    ) as Enfant['bus']
    return e
  }

  it("n'affiche que l'aller quand le parent récupère l'enfant en voiture", () => {
    const ctx = contexteEnfant(avecBus('c2', 'maison', { lundi: 'aller' }), HOVELANGE, PLAN_ACTUEL)
    expect(types(ctx, 'lundi')).toEqual(['aller-matin', 'aller-apres-midi'])
  })

  it("n'affiche que les retours quand le parent dépose l'enfant le matin", () => {
    const ctx = contexteEnfant(avecBus('c2', 'maison', { lundi: 'retour' }), HOVELANGE, PLAN_ACTUEL)
    expect(types(ctx, 'lundi')).toEqual(['retour-midi', 'retour-soir'])
  })

  it('n’affiche aucun trajet un jour sans bus', () => {
    const ctx = contexteEnfant(avecBus('c2', 'maison', { jeudi: 'aucun' }), HOVELANGE, PLAN_ACTUEL)
    const journee = trajetsDuJour(ctx!, 'jeudi')
    expect(journee.trajets.filter((t) => t.concerneParent)).toHaveLength(0)
    expect(journee.manquants).toHaveLength(0)
  })

  it("ne signale pas de retour manquant si le parent assure lui-même le retour", () => {
    // Sans ce filtre, l'application avertirait d'un trou que le parent a déjà comblé.
    const ctx = contexteEnfant(avecBus('c2', 'dillendapp', { mardi: 'aller' }), HOVELANGE, PLAN_ACTUEL)
    const mardi = trajetsDuJour(ctx!, 'mardi')
    expect(mardi.manquants).toHaveLength(0)
    expect(mardi.incertitudes).toHaveLength(0)
  })

  it('reste indépendant du réglage des autres jours', () => {
    const ctx = contexteEnfant(
      avecBus('c2', 'maison', { lundi: 'aucun', mardi: 'retour' }),
      HOVELANGE, PLAN_ACTUEL)
    expect(types(ctx, 'lundi')).toEqual([])
    expect(types(ctx, 'mardi')).toEqual(['retour-midi'])
    expect(types(ctx, 'mercredi')).toEqual([
      'aller-matin',
      'retour-midi',
      'aller-apres-midi',
      'retour-soir',
    ])
  })

  it('traite une configuration ancienne sans réglage de bus comme un aller-retour', () => {
    const e = enfant('c2', 'maison')
    delete e.bus
    const ctx = contexteEnfant(e, HOVELANGE, PLAN_ACTUEL)
    expect(types(ctx, 'lundi')).toHaveLength(4)
  })
})

describe('présence prolongée au Dillendapp', () => {
  const avecFin = (jour: Jour, heure: string | null, repas: RepasMidi = 'dillendapp') => {
    const e = enfant('c2', repas)
    e.dillendappJusqua = Object.fromEntries(
      JOURS.map((j) => [j, j === jour ? heure : null]),
    ) as Record<Jour, string | null>
    return contexteEnfant(e, HOVELANGE, PLAN_ACTUEL)
  }

  it("fait déposer l'enfant au Dillendapp par le bus du soir, pas à la maison", () => {
    // Le lundi il y a cours l'après-midi : l'enfant retourne bien en classe, mais
    // comme il reste ensuite à la maison relais, le bus du soir l'y ramène.
    const journee = trajetsDuJour(avecFin('lundi', '18:00')!, 'lundi')
    const soir = journee.trajets.find((t) => t.type === 'retour-soir-dillendapp')
    expect(soir).toBeDefined()
    expect(journee.trajets.some((t) => t.type === 'retour-soir')).toBe(false)
    expect(soir?.arrivee.arret.village).toBe('Beckerich')
  })

  it("annonce l'heure de récupération", () => {
    const journee = trajetsDuJour(avecFin('lundi', '18:00')!, 'lundi')
    expect(journee.recuperation).toEqual({ lieu: 'dillendapp', heure: '18:00' })
  })

  it('ramène l’enfant à la maison quand aucune heure n’est indiquée', () => {
    const journee = trajetsDuJour(avecFin('lundi', null)!, 'lundi')
    expect(journee.trajets.some((t) => t.type === 'retour-soir')).toBe(true)
    expect(journee.recuperation).toBeUndefined()
  })

  it("comble le trou du mardi : ce n'est plus un manque si le parent vient", () => {
    // Sans heure, l'app signalait « pas de bus de retour ». Dès que le parent dit
    // qu'il vient chercher l'enfant, l'avertissement n'a plus lieu d'être.
    const journee = trajetsDuJour(avecFin('mardi', '16:00')!, 'mardi')
    expect(journee.manquants).toHaveLength(0)
    expect(journee.recuperation?.heure).toBe('16:00')
  })

  it('signale toujours le trou du mardi quand aucune heure n’est donnée', () => {
    const journee = trajetsDuJour(avecFin('mardi', null)!, 'mardi')
    expect(journee.manquants).toContain('retour-soir')
    expect(journee.recuperation).toBeUndefined()
  })

  it("ignore l'heure si l'enfant rentre manger à la maison ce jour-là", () => {
    // Une heure résiduelle d'un réglage précédent ne doit pas transformer un enfant
    // qui déjeune chez lui en pensionnaire de la maison relais.
    const journee = trajetsDuJour(avecFin('lundi', '18:00', 'maison')!, 'lundi')
    expect(journee.recuperation).toBeUndefined()
    expect(journee.trajets.some((t) => t.type === 'retour-soir')).toBe(true)
  })
})

describe('absence de retour les mardi et jeudi', () => {
  it("annonce l'absence de bus comme un fait, sans incertitude", () => {
    // Règle confirmée auprès de la commune : les retours de fin de journée ne
    // circulent pas les jours sans cours l'après-midi.
    const ctx = contexteEnfant(enfant('c2', 'dillendapp'), HOVELANGE, PLAN_ACTUEL)
    const mardi = trajetsDuJour(ctx!, 'mardi')
    expect(mardi.manquants).toContain('retour-soir')
    expect(mardi.incertitudes).toHaveLength(0)
  })

  it('laisse le lundi intact, où le retour du soir existe bien', () => {
    const ctx = contexteEnfant(enfant('c2', 'dillendapp'), HOVELANGE, PLAN_ACTUEL)
    const lundi = trajetsDuJour(ctx!, 'lundi')
    expect(lundi.manquants).toHaveLength(0)
    expect(lundi.trajets.some((t) => t.type === 'retour-soir')).toBe(true)
  })

  it("n'inquiète pas un enfant qui rentre manger le mardi", () => {
    const ctx = contexteEnfant(enfant('c2', 'maison'), HOVELANGE, PLAN_ACTUEL)
    const mardi = trajetsDuJour(ctx!, 'mardi')
    expect(mardi.manquants).toHaveLength(0)
  })

  it("ne déclare plus l’incertitude sur les retours du mardi et du jeudi", () => {
    expect(plan.incertitudes.map((i) => i.id)).not.toContain('retours-apres-midi-mardi-jeudi')
  })
})

describe('course qui repasse au même arrêt', () => {
  /*
   * R66 : `meilleurePaire` choisit UNE paire (montée, descente) par course — la plus
   * directe — et le filtre `apres` s'appliquait ENSUITE, sur la liaison déjà formée.
   * Une course qui repasse à l'arrêt de départ perdait donc son second passage : la
   * montée de 07:38 était retenue, puis écartée parce que l'enfant arrive à 07:45, et
   * la course disparaissait alors qu'il pouvait monter à 07:52.
   *
   * L'Aller 3 repasse bien au Dillendapp, mais ne redessert pas Oberpallen ensuite :
   * le cas ne se produit pas sur le plan d'aujourd'hui. Il se produirait au premier
   * plan publié qui ajouterait ce second passage — d'où la course de test.
   */
  const avecSecondPassage = () => {
    const q = structuredClone(plan)
    const service = q.lignes
      .flatMap((l) => l.services)
      .find((s) => s.id === 'aller-3-matin')!
    service.arrets.push({ arret: 'oberpallen-ecole', heure: '08:00' })
    return q
  }

  const c1DeposeA = (heure: string) => {
    const e = enfant('c1', 'dillendapp')
    e.periscolaire = true
    e.dillendappDepuis = Object.fromEntries(
      JOURS.map((j) => [j, j === 'lundi' ? heure : null]),
    ) as Record<Jour, string | null>
    return contexteEnfant(e, HOVELANGE, PLAN_ACTUEL)!
  }

  it('retient le second passage quand le premier est déjà parti', () => {
    const embarque = plan
    try {
      remplacerPlan(avecSecondPassage())
      const navette = trajetsDuJour(c1DeposeA('07:45'), 'lundi').trajets.find(
        (t) => t.type === 'navette-dillendapp-matin',
      )
      expect(navette, 'aucune navette proposée').toBeDefined()
      // Une autre ligne part à 07:50 et reste la meilleure ; ce qui doit exister, c'est
      // la course de 07:52 — celle que le filtre faisait disparaître avec sa course.
      const heures = [navette!.depart.heure, ...navette!.alternatives.map((a) => a.heureDepart)]
      expect(heures, 'le second passage de 07:52 a été perdu').toContain('07:52')
      expect(heures.every((h) => h === null || h >= '07:45')).toBe(true)
    } finally {
      remplacerPlan(embarque)
    }
  })

  it('garde le premier passage quand l’enfant est là à temps', () => {
    const embarque = plan
    try {
      remplacerPlan(avecSecondPassage())
      const navette = trajetsDuJour(c1DeposeA('07:00'), 'lundi').trajets.find(
        (t) => t.type === 'navette-dillendapp-matin',
      )!
      expect(navette.depart.heure).toBe('07:38')
    } finally {
      remplacerPlan(embarque)
    }
  })

  it('laisse la marge de 5 minutes : à 07:35, le bus de 07:38 est trop juste', () => {
    const navette = trajetsDuJour(c1DeposeA('07:35'), 'lundi').trajets.find(
      (t) => t.type === 'navette-dillendapp-matin',
    )!
    expect(navette.depart.heure).not.toBe('07:38')
    expect(navette.depart.heure! >= '07:40').toBe(true)
  })
})

describe('incertitudes du jour', () => {
  // R66 : `JourneeEnfant.incertitudes` était déclaré dans le type, rendu par
  // `Trajets.tsx`… et jamais alimenté. Le seul canal PAR JOUR dont dispose
  // l'application pour dire ce qu'elle ne sait pas était mort, et trois tests
  // l'assertaient vide en croyant prouver quelque chose.
  const c2AuDillendapp = () => contexteEnfant(enfant('c2', 'dillendapp'), HOVELANGE, PLAN_ACTUEL)!

  it('remonte l’incertitude de la course réellement empruntée', () => {
    const vendredi = trajetsDuJour(c2AuDillendapp(), 'vendredi')
    expect(vendredi.trajets.some((t) => t.type === 'navette-dillendapp-midi')).toBe(true)
    expect(vendredi.incertitudes).toContain('depart-midi-vendredi-hall-sportif')
  })

  it('ne la remonte pas les jours qu’elle ne concerne pas', () => {
    // La course circule lundi, mercredi et vendredi ; l'ambiguïté du hall sportif est
    // celle du vendredi. Avertir le lundi inquiéterait pour un autre jour.
    for (const jour of ['lundi', 'mercredi'] as Jour[]) {
      const journee = trajetsDuJour(c2AuDillendapp(), jour)
      expect(journee.trajets.some((t) => t.type === 'navette-dillendapp-midi'), jour).toBe(true)
      expect(journee.incertitudes, jour).toEqual([])
    }
  })

  it('n’en remonte aucune à qui ne prend pas la course concernée', () => {
    const ctx = contexteEnfant(enfant('c2', 'maison'), HOVELANGE, PLAN_ACTUEL)!
    expect(trajetsDuJour(ctx, 'vendredi').incertitudes).toEqual([])
  })

  it('ne renvoie que des identifiants déclarés dans le plan', () => {
    const declarees = new Set(plan.incertitudes.map((i) => i.id))
    for (const cycle of ['c1', 'c2', 'c3', 'c4'] as Cycle[]) {
      for (const repas of ['maison', 'dillendapp'] as const) {
        const ctx = contexteEnfant(enfant(cycle, repas), HOVELANGE, PLAN_ACTUEL)!
        for (const jour of JOURS) {
          for (const id of trajetsDuJour(ctx, jour).incertitudes) {
            expect(declarees, `${cycle}/${repas}/${jour}`).toContain(id)
          }
        }
      }
    }
  })
})

describe('arrivée quelques minutes après l’heure de classe affichée', () => {
  it('ne la signale pas : c’est un transport scolaire, la marge est intégrée', () => {
    // Le plan fait arriver un C2 d'Hovelange à Noerdange à 08:00 alors qu'il annonce
    // la classe à 07:55 — c'est le cas de presque tous les arrêts en c1 et c2.
    // L'école tient compte de ces quelques minutes ; en faire une alerte quotidienne
    // pour deux cycles entiers ne renseignerait personne.
    const ctx = contexteEnfant(enfant('c2', 'maison'), HOVELANGE, PLAN_ACTUEL)
    const lundi = trajetsDuJour(ctx!, 'lundi')
    expect(lundi.trajets.find((t) => t.type === 'aller-matin')!.arrivee.heure).toBe('08:00')
    expect(lundi.incertitudes).toHaveLength(0)
  })
})

describe('estimation de la marche', () => {
  it('applique le facteur de détour et la vitesse retenue', () => {
    // 1 km à vol d'oiseau => 1,35 km à pied => 18 min à 4,5 km/h.
    const a: [number, number] = [49.73, 5.88]
    const b: [number, number] = [49.739, 5.88]
    expect(Math.round(distanceMarche(a, b))).toBeGreaterThan(1300)
    expect(tempsMarche(a, b)).toBe(18)
  })

  it('ne descend jamais sous une minute', () => {
    expect(tempsMarche([49.73, 5.88], [49.7301, 5.8801])).toBe(1)
  })
})

describe('cohérence des données', () => {
  it('ne référence que des arrêts existants', () => {
    for (const ligne of plan.lignes) {
      for (const service of ligne.services) {
        for (const a of service.arrets) {
          expect(() => arretEcoleDuCycle('c1', PLAN_ACTUEL) && a.arret).not.toThrow()
        }
      }
    }
  })

  // R68 : les six arrêts « corrigés à la main » avaient basculé en `verifiee` sans
  // qu'aucune base ne les nomme. Plus un seul arrêt n'était approximatif, les trois
  // encarts d'avertissement étaient devenus inatteignables, et « Limites » promettait
  // un signalement que rien ne déclenchait plus.
  it("n'appelle « vérifié » qu'un arrêt qu'une base publique nomme", () => {
    const douteux = arrets
      .filter((a) => a.precision === 'verifiee' && !/^(OSM|Nominatim)\b/.test(a.source))
      .map((a) => `${a.id} : ${a.source}`)
    expect(douteux, 'arrêts dits vérifiés sans source publique').toEqual([])
  })

  it('garde au moins un arrêt approximatif, faute de quoi l’avertissement est mort', () => {
    expect(arrets.some((a) => a.precision === 'approximative')).toBe(true)
  })

  it('couvre chaque cycle desservi par au moins un trajet du matin depuis chaque village', () => {
    // Le précoce n'en fait pas partie : il n'a pas de transport scolaire, et cette
    // liste l'incluait — c'est elle qui donnait l'illusion que ses trajets étaient
    // couverts par un test. R65.
    const cycles: Cycle[] = ['c1', 'c2', 'c3', 'c4']
    for (const c of cycles) {
      for (const lieu of [HOVELANGE, LEVELANGE, HUTTANGE, SCHWEICH]) {
        const ctx = contexteEnfant(enfant(c, 'maison'), lieu, PLAN_ACTUEL)
        expect(ctx, `${c} depuis ${lieu.libelle}`).not.toBeNull()
        const journee = trajetsDuJour(ctx!, 'lundi')
        expect(
          journee.trajets.some((t) => t.type === 'aller-matin') || ctx!.marcheDirecte,
          `${c} depuis ${lieu.libelle} : aucun aller le matin`,
        ).toBe(true)
      }
    }
  })
})

describe('domicile mitoyen de l’école', () => {
  // 1, Kächereck se trouve à moins de 100 m de l'école de Beckerich. Un C4 qui y habite
  // n'a donc aucun bus — ce qui est juste, mais l'interface l'annonçait comme cinq
  // journées sans trajet, indiscernable d'une panne du calcul. Le drapeau doit remonter.
  const KACHERECK = adresse('1, Kächereck', 49.73135, 5.88187)

  it('signale la marche directe pour un C4 voisin de son école', () => {
    const ctx = contexteEnfant(enfant('c4', 'maison'), KACHERECK, PLAN_ACTUEL)
    expect(ctx).not.toBeNull()
    expect(ctx!.marcheDirecte).toBe(true)
    expect(ctx!.arretEcole.id).toBe(arretEcoleDuCycle('c4', PLAN_ACTUEL).id)
    for (const jour of JOURS) expect(trajetsDuJour(ctx!, jour).trajets).toHaveLength(0)
  })

  it('donne malgré tout un bus à un C2 de la même adresse, scolarisé ailleurs', () => {
    const ctx = contexteEnfant(enfant('c2', 'maison'), KACHERECK, PLAN_ACTUEL)
    expect(ctx).not.toBeNull()
    expect(ctx!.marcheDirecte).toBe(false)
    expect(types(ctx, 'lundi')).toContain('aller-matin')
  })
})

describe('adresses dérogatoires par jour', () => {
  /** Un enfant qui part, déjeune ou rentre ailleurs que chez lui, un jour donné. */
  const avecAdresse = (jour: Jour, sens: SensAdresse, a: Adresse, cycle: Cycle = 'c2') => {
    const e = enfant(cycle, 'maison')
    e.adresses = { [jour]: { [sens]: a } }
    return contexteEnfant(e, HOVELANGE, PLAN_ACTUEL)
  }

  it("rattache l'adresse de retour du mardi à son propre arrêt", () => {
    const ctx = avecAdresse('mardi', 'soir', SCHWEICH)
    expect(ctx!.arretsParJour.mardi.soir!.arret.village).toBe('Schweich')
    // Les autres jours et l'autre sens restent au domicile.
    expect(ctx!.arretsParJour.mardi.matin!.arret.id).toBe(ctx!.arretDomicile.id)
    expect(ctx!.arretsParJour.lundi.soir!.arret.id).toBe(ctx!.arretDomicile.id)
  })

  it('fait déposer l’enfant à cet arrêt-là ce jour-là, et pas ailleurs', () => {
    const ctx = avecAdresse('mardi', 'soir', SCHWEICH)
    const mardi = trajetsDuJour(ctx!, 'mardi').trajets.find((t) => t.type === 'retour-midi')!
    const lundi = trajetsDuJour(ctx!, 'lundi').trajets.find((t) => t.type === 'retour-midi')!
    expect(mardi.arrivee.arret.village).toBe('Schweich')
    expect(lundi.arrivee.arret.id).toBe(ctx!.arretDomicile.id)
  })

  it('signale la dérogation, pour qu’un arrêt inhabituel ne se lise pas comme une erreur', () => {
    const ctx = avecAdresse('mardi', 'soir', SCHWEICH)
    const mardi = trajetsDuJour(ctx!, 'mardi').trajets.find((t) => t.type === 'retour-midi')!
    expect(mardi.adresseDerogatoire).toBe('soir')
    const lundi = trajetsDuJour(ctx!, 'lundi').trajets.find((t) => t.type === 'retour-midi')!
    expect(lundi.adresseDerogatoire).toBeUndefined()
  })

  it('fait partir l’enfant de l’adresse du matin sans toucher à son retour', () => {
    const ctx = avecAdresse('jeudi', 'matin', LEVELANGE)
    const jeudi = trajetsDuJour(ctx!, 'jeudi')
    const aller = jeudi.trajets.find((t) => t.type === 'aller-matin')!
    const retour = jeudi.trajets.find((t) => t.type === 'retour-midi')!
    expect(aller.depart.arret.village).toBe('Levelange')
    expect(aller.adresseDerogatoire).toBe('matin')
    expect(retour.arrivee.arret.id).toBe(ctx!.arretDomicile.id)
    expect(retour.adresseDerogatoire).toBeUndefined()
  })

  it('repart l’après-midi de là où l’enfant a déjeuné', () => {
    // L'enfant déjeune chez ses grands-parents : c'est de chez eux qu'il reprend le
    // bus, pas de chez lui.
    const ctx = avecAdresse('lundi', 'midi', SCHWEICH)
    const lundi = trajetsDuJour(ctx!, 'lundi')
    const retourMidi = lundi.trajets.find((t) => t.type === 'retour-midi')!
    const apresMidi = lundi.trajets.find((t) => t.type === 'aller-apres-midi')!
    expect(retourMidi.arrivee.arret.village).toBe('Schweich')
    expect(retourMidi.adresseDerogatoire).toBe('midi')
    expect(apresMidi.depart.arret.village).toBe('Schweich')
    expect(apresMidi.adresseDerogatoire).toBe('midi')
  })

  it('ne détourne pas le repas de midi quand seul le retour du soir change', () => {
    // « Revient le soir chez la nounou » ne dit rien de l'endroit où l'enfant déjeune :
    // un jour avec cours l'après-midi, il rentre manger chez lui comme d'habitude.
    const ctx = avecAdresse('lundi', 'soir', SCHWEICH)
    const lundi = trajetsDuJour(ctx!, 'lundi')
    expect(lundi.trajets.find((t) => t.type === 'retour-midi')!.arrivee.arret.id).toBe(
      ctx!.arretDomicile.id,
    )
    expect(lundi.trajets.find((t) => t.type === 'retour-soir')!.arrivee.arret.village).toBe(
      'Schweich',
    )
  })

  it('fait du retour de midi le retour de la journée quand il n’y a pas cours l’après-midi', () => {
    // Le mardi, l'enfant ne repart pas en classe : le retour de midi le ramène là où il
    // passe sa soirée. L'adresse de midi n'aurait aucun sens ce jour-là.
    const ctx = avecAdresse('mardi', 'soir', SCHWEICH)
    const mardi = trajetsDuJour(ctx!, 'mardi').trajets.find((t) => t.type === 'retour-midi')!
    expect(mardi.arrivee.arret.village).toBe('Schweich')
    expect(mardi.adresseDerogatoire).toBe('soir')
  })

  it('laisse la fiche annoncer le domicile comme arrêt de référence', () => {
    // `arretDomicile` reste celui du foyer : c'est lui qui s'affiche en tête de fiche.
    const ctx = avecAdresse('mardi', 'soir', SCHWEICH)
    expect(ctx!.arretDomicile.village).toBe('Hovelange')
  })

  it("garde le trajet visible pour le parent malgré l'arrêt inhabituel", () => {
    const ctx = avecAdresse('mardi', 'soir', SCHWEICH)
    const mardi = trajetsDuJour(ctx!, 'mardi').trajets.find((t) => t.type === 'retour-midi')!
    expect(mardi.concerneParent).toBe(true)
  })
})

describe('inscription périscolaire', () => {
  it('efface toute la mécanique Dillendapp quand la famille n’est pas inscrite', () => {
    const e = enfant('c2', 'dillendapp')
    e.periscolaire = false
    e.dillendappJusqua = Object.fromEntries(JOURS.map((j) => [j, '16:30'])) as Record<
      Jour,
      string | null
    >
    const ctx = contexteEnfant(e, HOVELANGE, PLAN_ACTUEL)
    const lundi = trajetsDuJour(ctx!, 'lundi')
    // L'enfant rentre manger : quatre trajets, aucune navette, aucune récupération.
    expect(types(ctx, 'lundi')).toEqual([
      'aller-matin',
      'retour-midi',
      'aller-apres-midi',
      'retour-soir',
    ])
    expect(lundi.recuperation).toBeUndefined()
  })

  it('déduit l’inscription des repas déjà saisis, pour ne pas effacer une configuration', () => {
    // `periscolaire` n'existait pas : un enfant enregistré au Dillendapp ne doit pas
    // se retrouver « rentre manger » du jour au lendemain.
    const e = enfant('c2', 'dillendapp')
    delete e.periscolaire
    const ctx = contexteEnfant(e, HOVELANGE, PLAN_ACTUEL)
    expect(types(ctx, 'lundi')).toContain('navette-dillendapp-midi')
  })
})

describe('présence au Dillendapp avant la classe', () => {
  const avecDebut = (jour: Jour, heure: string | null, cycle: Cycle = 'c2') => {
    const e = enfant(cycle, 'dillendapp')
    e.periscolaire = true
    e.dillendappDepuis = Object.fromEntries(
      JOURS.map((j) => [j, j === jour ? heure : null]),
    ) as Record<Jour, string | null>
    return contexteEnfant(e, HOVELANGE, PLAN_ACTUEL)
  }

  it('ne fait pas prendre le bus du matin à un enfant que son parent dépose', () => {
    const ctx = avecDebut('lundi', '07:00')
    expect(types(ctx, 'lundi')).not.toContain('aller-matin')
  })

  it('ne compte pas cet aller comme un trajet manquant : c’est un choix, pas un trou', () => {
    const ctx = avecDebut('lundi', '07:00')
    expect(trajetsDuJour(ctx!, 'lundi').manquants).not.toContain('aller-matin')
  })

  it('annonce l’heure de dépose, symétrique de la récupération', () => {
    const ctx = avecDebut('lundi', '07:00')
    expect(trajetsDuJour(ctx!, 'lundi').depose).toEqual({ lieu: 'dillendapp', heure: '07:00' })
    expect(trajetsDuJour(ctx!, 'mardi').depose).toBeUndefined()
  })

  it('conduit malgré tout l’enfant du Dillendapp à sa classe : le plan le publie', () => {
    // Ne pas proposer ce trajet laisserait croire que l'enfant reste à la maison
    // relais toute la matinée. Le plan le couvre : l'Aller 3 passe au Dillendapp à
    // 07:38 et 07:52, et l'Aller 2 s'arrête à l'école de Beckerich, à 86 m de là.
    const ctx = avecDebut('lundi', '07:00')
    const navette = trajetsDuJour(ctx!, 'lundi').trajets.find(
      (t) => t.type === 'navette-dillendapp-matin',
    )!
    expect(navette).toBeDefined()
    expect(navette.arrivee.arret.id).toBe('noerdange-ecole')
    // Interne à la journée d'école : le parent a déjà fait sa part.
    expect(navette.concerneParent).toBe(false)
  })

  it('mène un C1 à Oberpallen à 07:45, à temps pour le début de la classe', () => {
    const navette = trajetsDuJour(avecDebut('lundi', '07:00', 'c1')!, 'lundi').trajets.find(
      (t) => t.type === 'navette-dillendapp-matin',
    )!
    expect(navette.depart.heure).toBe('07:38')
    expect(navette.arrivee.heure).toBe('07:45')
  })

  it('ne redresse pas une arrivée tardive : il annonce l’heure publiée', () => {
    // Pour un C2, aucune course Dillendapp → Noerdange n'arrive avant 07:55. Le
    // moteur retient la première au départ (Aller 2, 07:34 → 08:00) et laisse l'Aller 3
    // en alternative. L'application affiche ces heures telles quelles : les corriger
    // reviendrait à inventer une desserte que la commune ne publie pas. La page
    // « Limites » le dit explicitement.
    const navette = trajetsDuJour(avecDebut('lundi', '07:00')!, 'lundi').trajets.find(
      (t) => t.type === 'navette-dillendapp-matin',
    )!
    expect(navette.arrivee.heure).toBe('08:00')
    expect(navette.alternatives.length).toBeGreaterThan(0)
  })

  it('n’invente aucune navette pour un cycle scolarisé à côté de la maison relais', () => {
    // Le Dillendapp est à 86 m de l'école de Beckerich : un C4 y va à pied. Proposer
    // un bus reviendrait à lui faire faire l'aller-retour d'Oberpallen pour rien.
    const journee = trajetsDuJour(avecDebut('lundi', '07:00', 'c4')!, 'lundi')
    expect(journee.trajets.map((t) => t.type)).not.toContain('navette-dillendapp-matin')
    expect(journee.manquants).not.toContain('navette-dillendapp-matin')
    expect(journee.depose).toEqual({ lieu: 'dillendapp', heure: '07:00' })
  })

  it('reste sans effet sur les jours où aucune heure n’est donnée', () => {
    const ctx = avecDebut('lundi', '07:00')
    expect(types(ctx, 'mardi')).toContain('aller-matin')
  })

  it('ignore la présence du matin si la famille n’est pas inscrite au périscolaire', () => {
    const e = enfant('c2', 'maison')
    e.periscolaire = false
    e.dillendappDepuis = Object.fromEntries(
      JOURS.map((j) => [j, j === 'lundi' ? '07:00' : null]),
    ) as Record<Jour, string | null>
    const ctx = contexteEnfant(e, HOVELANGE, PLAN_ACTUEL)
    expect(types(ctx, 'lundi')).toContain('aller-matin')
    expect(trajetsDuJour(ctx!, 'lundi').depose).toBeUndefined()
  })

  it('ne fait pas monter l’enfant dans une course déjà partie', () => {
    // Déposé à 07:45, un C2 ne peut plus prendre l'Aller 2 de 07:34 : il lui reste
    // l'Aller 3 de 07:52. Retenir la première course du plan lui ferait manquer sa
    // classe en lui montrant un bus qu'il n'a pas pu attraper.
    const navette = trajetsDuJour(avecDebut('lundi', '07:45')!, 'lundi').trajets.find(
      (t) => t.type === 'navette-dillendapp-matin',
    )!
    expect(navette.depart.heure).toBe('07:52')
  })
})

describe('deux inscriptions au Dillendapp plutôt qu’une', () => {
  /** Un enfant inscrit hors midi seulement, avec une heure de récupération. */
  const horsMidiSeul = (jour: Jour, heure: string) => {
    const e = enfant('c2', 'maison')
    e.periscolaireMidi = false
    e.periscolaireHorsMidi = true
    e.dillendappJusqua = Object.fromEntries(
      JOURS.map((j) => [j, j === jour ? heure : null]),
    ) as Record<Jour, string | null>
    return contexteEnfant(e, HOVELANGE, PLAN_ACTUEL)
  }

  it('laisse un enfant déjeuner chez lui et rester au Dillendapp après la classe', () => {
    // Le lundi il y a cours l'après-midi : rentrer manger n'empêche pas d'être à la
    // maison relais le soir. Les deux réglages sont indépendants.
    const journee = trajetsDuJour(horsMidiSeul('lundi', '17:00')!, 'lundi')
    expect(journee.trajets.map((t) => t.type)).toContain('retour-soir-dillendapp')
    expect(journee.recuperation).toEqual({ lieu: 'dillendapp', heure: '17:00' })
  })

  it('refuse ce montage les jours sans cours l’après-midi', () => {
    // Le mardi, la classe s'arrête à 11:45 : rester à la maison relais l'après-midi
    // suppose forcément d'y avoir déjeuné. L'interface force alors le repas ; le
    // moteur, lui, ne doit rien inventer.
    const journee = trajetsDuJour(horsMidiSeul('mardi', '17:00')!, 'mardi')
    expect(journee.recuperation).toBeUndefined()
    expect(journee.trajets.map((t) => t.type)).not.toContain('retour-soir-dillendapp')
  })

  it('déduit les deux inscriptions d’une configuration antérieure à leur séparation', () => {
    const e = enfant('c2', 'dillendapp')
    e.periscolaire = true
    expect(deduireInscriptions(e)).toEqual({ midi: true, horsMidi: false })

    e.dillendappJusqua = Object.fromEntries(JOURS.map((j) => [j, '17:00'])) as Record<
      Jour,
      string | null
    >
    expect(deduireInscriptions(e)).toEqual({ midi: true, horsMidi: true })
  })

  it('déduit l’inscription du midi des repas quand rien n’est enregistré', () => {
    const e = enfant('c2', 'dillendapp')
    delete e.periscolaire
    expect(deduireInscriptions(e)).toEqual({ midi: true, horsMidi: false })
  })
})

describe('bornes des heures de présence au Dillendapp', () => {
  const bornes = (cycle: Cycle, jour: Jour) =>
    bornesDillendapp(contexteEnfant(enfant(cycle, 'dillendapp'), HOVELANGE, PLAN_ACTUEL)!, jour)

  it('arrête le matin au dernier bus utile du cycle, marge comprise', () => {
    // L'Aller 3 passe au Dillendapp à 07:38 puis 07:52 ; au-delà de 07:47, un C2 n'a
    // plus de course pour rejoindre Noerdange. La marge de 5 min évite de proposer au
    // parent de déposer son enfant à la minute où le bus part.
    expect(bornes('c2', 'lundi').depuis).toEqual({
      min: '07:00',
      max: '07:47',
      defaut: '07:00',
    })
  })

  it('se rabat sur le début des cours quand la maison relais est au pied de l’école', () => {
    // Un C4 va à pied du Dillendapp à sa classe : il n'y a pas de bus à attraper,
    // c'est la sonnerie de 07:55 qui fait la limite.
    expect(bornes('c4', 'lundi').depuis!.max).toBe('07:50')
  })

  it('change de borne quand l’enfant change de cycle', () => {
    // C'est tout l'intérêt de les calculer : un C3 doit être déposé bien plus tôt.
    expect(bornes('c3', 'lundi').depuis!.max).toBe('07:29')
    expect(bornes('c1', 'lundi').depuis!.max).toBe('07:45')
  })

  it('ne laisse pas récupérer l’enfant avant qu’il soit arrivé', () => {
    // Le soir, c'est l'heure d'arrivée du bus au Dillendapp qui fait le plancher.
    const lundi = bornes('c2', 'lundi').jusqua!
    expect(lundi.min).toBe('16:31')
    expect(lundi.defaut).toBe('16:31')
    expect(lundi.max).toBe('18:30')
  })

  it('place ce plancher à la navette de midi les jours sans cours l’après-midi', () => {
    expect(bornes('c2', 'mardi').jusqua!.min).toBe('12:31')
    // Sans navette, c'est la fin des cours DU CYCLE : un C4 sort à 12:00 à Beckerich,
    // et non à l'heure d'un autre site.
    expect(bornes('c4', 'mardi').jusqua!.min).toBe('12:00')
  })
})

describe('ajustement des heures au changement de cycle', () => {
  const avecHeures = (cycle: Cycle, depuis: string, jusqua: string): Enfant => {
    const e = enfant(cycle, 'dillendapp')
    e.periscolaireMidi = true
    e.periscolaireHorsMidi = true
    e.dillendappDepuis = Object.fromEntries(JOURS.map((j) => [j, depuis])) as Record<
      Jour,
      string | null
    >
    e.dillendappJusqua = Object.fromEntries(JOURS.map((j) => [j, jusqua])) as Record<
      Jour,
      string | null
    >
    return e
  }

  it('écrête une heure devenue impossible dans le nouveau cycle', () => {
    // 07:47 convenait à un C2 ; passé en C3, l'enfant n'a plus de bus après 07:29.
    const passeEnC3 = { ...avecHeures('c2', '07:47', '17:00'), cycle: 'c3' as Cycle }
    const ajuste = ajusterDillendapp(passeEnC3, HOVELANGE, PLAN_ACTUEL)
    expect(ajuste.dillendappDepuis!.lundi).toBe('07:29')
    // Une heure déjà valable ne bouge pas.
    expect(ajuste.dillendappJusqua!.lundi).toBe('17:00')
  })

  it('remonte une récupération trop précoce au moment où l’enfant arrive', () => {
    const passeEnC2 = { ...avecHeures('c4', '07:10', '15:50'), cycle: 'c2' as Cycle }
    expect(ajusterDillendapp(passeEnC2, HOVELANGE, PLAN_ACTUEL).dillendappJusqua!.lundi).toBe('16:31')
  })

  it('rend l’enfant inchangé quand tout tient déjà dans les bornes', () => {
    const e = avecHeures('c2', '07:10', '17:00')
    expect(ajusterDillendapp(e, HOVELANGE, PLAN_ACTUEL)).toBe(e)
  })

  it('dit l’ancienne et la nouvelle heure, jours identiques regroupés', () => {
    const passeEnC3 = { ...avecHeures('c2', '07:47', '17:00'), cycle: 'c3' as Cycle }
    const ajuste = ajusterDillendapp(passeEnC3, HOVELANGE, PLAN_ACTUEL)
    expect(ajustementsDillendapp(passeEnC3, ajuste)).toEqual([
      { sens: 'depuis', jours: [...JOURS], avant: '07:47', apres: '07:29' },
    ])
  })

  it('regroupe seulement les jours qui passent de la même heure à la même heure', () => {
    const e = { ...avecHeures('c4', '07:10', '15:50'), cycle: 'c2' as Cycle }
    const ajustements = ajustementsDillendapp(e, ajusterDillendapp(e, HOVELANGE, PLAN_ACTUEL))
    const lundi = ajustements.find((a) => a.jours.includes('lundi'))
    expect(lundi).toMatchObject({ sens: 'jusqua', avant: '15:50', apres: '16:31' })
    const jours = ajustements.filter((a) => a.sens === 'jusqua').flatMap((a) => a.jours)
    expect(new Set(jours).size).toBe(jours.length)
  })

  it('ne dit rien quand rien n’a bougé', () => {
    const e = avecHeures('c2', '07:10', '17:00')
    expect(ajustementsDillendapp(e, ajusterDillendapp(e, HOVELANGE, PLAN_ACTUEL))).toEqual([])
  })

  it('ne dit rien d’une heure qui n’avait jamais été saisie', () => {
    const e = { ...avecHeures('c2', '07:10', '17:00'), dillendappDepuis: undefined }
    expect(ajustementsDillendapp(e, { ...e, dillendappDepuis: { lundi: '07:10' } as never })).toEqual([])
  })
})
