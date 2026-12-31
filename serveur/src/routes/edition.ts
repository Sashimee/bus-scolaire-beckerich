/**
 * Édition gardée par CAPACITÉ : ce que l'ancien `/admin` faisait par jeton GitHub
 * personnel, et ce que les espaces `/commune` et `/traductions` faisaient par code
 * personnel, repliés sur un seul système — les comptes à capacités du lot 24. Chaque
 * route exige une capacité nommée et écrit en base, jamais dans le dépôt.
 *
 * Une capacité par nature de donnée : `credits`, `arrets`, `perturbations`, `horaires`,
 * `traductions`. Le rôle figé d'avant (`commune` valait perturbations + horaires,
 * `traductions` valait traductions) est ainsi subsumé — un compte reçoit exactement ce
 * qu'on lui accorde, ni plus ni moins, et le serveur revérifie la capacité DANS LA BASE
 * à chaque requête : retirer une capacité prend effet tout de suite.
 *
 * Comme partout dans ce serveur, la charge est REVALIDÉE ici quoi qu'ait fait le
 * navigateur — un `curl` parle à ces routes comme le ferait notre client — et l'auteur
 * inscrit au journal est celui de la session, jamais celui que le client prétend.
 */
import type { Context, Hono } from 'hono'
// Mêmes règles que le navigateur, importées et non réécrites : une seconde
// implémentation aurait divergé au premier ajustement.
import { relireCredits } from '../../../src/lib/credits.ts'
import { coordValide, dateIsoValide, texteSur } from '../../../src/lib/nettoyage.ts'
import { validerPlan } from '../../../src/lib/validation.ts'
import { appliquerModifications, relireSurcouche } from '../../../src/lib/traductions.ts'
import { corpsJson } from '../http.ts'
import { exigerCapacite, exigerSession } from './comptes.ts'
import type { Capacite } from '../comptes/capacites.ts'
import { VERSION_PLAN_EMBARQUE } from './publiques.ts'
import {
  ecrireDocument,
  enregistrerCorrection,
  enregistrerPerturbation,
  lireDocument,
  listerPerturbations,
  supprimerCorrection,
  supprimerPerturbation,
} from '../stockage/publications.ts'
import { base, type Sql } from '../stockage/client.ts'
import { envoyerATous } from '../envois.ts'
import { journaliser, lireJournal } from '../stockage/journal.ts'
import { FENETRE_DEBIT_S, publicationBloquee } from '../stockage/debit.ts'
import { lireMesures } from '../stockage/mesure.ts'
import { resume as resumeAbonnements, tranchesParBus } from '../stockage/abonnements.ts'
import { busConnus } from '../service-retard.ts'
import { momentLocal } from '../rappels.js'
import { LANGUES, perturbationPropre, validerPerturbation } from '../validation-perturbation.ts'

const TAILLE_CORPS_MAX = 64 * 1024
const TAILLE_PLAN_MAX = 512 * 1024

/** La capacité, puis le plafond du compte : un refus n'écrit et n'envoie rien. */
async function exigerPublication(c: Context, capacite: Capacite) {
  const r = await exigerCapacite(c, capacite)
  if ('refus' in r) return r
  if (await publicationBloquee(r.compte.courriel)) {
    const minutes = Math.ceil(FENETRE_DEBIT_S / 60)
    return { refus: c.json({ erreur: 'trop-de-publications', minutes }, 429) }
  }
  return r
}

/**
 * Une publication et sa ligne de journal ne font qu'une : sans journal, rien n'est publié.
 * Rien d'irréversible ne doit partir d'ici : l'annulation ne rattraperait pas un push.
 *
 * `tx` (transaction) et `Sql` (pool) partagent l'interface de requête mais pas toute la
 * surface du type : le cast dit ce que le code fait déjà, appeler les mêmes fonctions de
 * stockage sous transaction.
 */
const enTransaction = <T>(ecrire: (tx: Sql) => Promise<T>) =>
  base().begin((tx) => ecrire(tx as unknown as Sql)) as Promise<T>

async function publierCredits(c: Context) {
  const r = await exigerPublication(c, 'credits')
  if ('refus' in r) return r.refus

  const charge = await corpsJson<{ credits?: unknown }>(c, TAILLE_CORPS_MAX).catch(() => null)
  // Revalidé ici, quoi qu'ait fait le navigateur : `relireCredits` écarte les entrées
  // sans nom, tronque les textes trop longs, et ne garde des liens que ce que la page
  // publique rendra cliquable. C'est la même fonction que l'application, importée.
  const propre = relireCredits(charge?.credits)
  await enTransaction(async (tx) => {
    await ecrireDocument('credits', propre, new Date().toISOString(), tx)
    const detail = `${propre.developpement.length} dév · ${propre.remerciements.length} remerciements`
    await journaliser(r.compte, 'credits', detail, tx)
  })
  return c.json({ ok: true, credits: propre })
}

/**
 * Correction de position d'un arrêt (capacité `arrets`), refuge de l'ancien `/admin`.
 * Revalidée par les mêmes garde-fous que le navigateur — un arrêt ne peut être déplacé
 * hors du Luxembourg —, et l'auteur est celui de la session, jamais celui que le client
 * prétend.
 */
async function publierCorrection(c: Context) {
  const r = await exigerPublication(c, 'arrets')
  if ('refus' in r) return r.refus

  const charge = await corpsJson<{ correction?: Record<string, unknown> }>(c, TAILLE_CORPS_MAX).catch(
    () => null,
  )
  const brut = charge?.correction ?? {}
  const arret = texteSur(brut.arret, 64)
  if (!arret || !coordValide(brut.coord)) return c.json({ erreur: 'charge-invalide' }, 400)

  const correction = {
    arret,
    coord: brut.coord,
    publieLe: new Date().toISOString(),
    publiePar: r.compte.nom,
    ...(dateIsoValide(brut.jusqua) ? { jusqua: brut.jusqua } : {}),
    ...(texteSur(brut.note, 200) ? { note: texteSur(brut.note, 200) } : {}),
  }
  const detail = `${arret} → ${brut.coord.join(', ')}`
  await enTransaction(async (tx) => {
    await enregistrerCorrection(arret, correction, tx)
    await journaliser(r.compte, 'correction-arret', detail, tx)
  })
  return c.json({ ok: true })
}

async function retirerCorrection(c: Context) {
  const r = await exigerPublication(c, 'arrets')
  if ('refus' in r) return r.refus
  const arret = texteSur(decodeURIComponent(c.req.param('arret') ?? ''), 64)
  if (!arret) return c.json({ erreur: 'arret-invalide' }, 400)
  await enTransaction(async (tx) => {
    await supprimerCorrection(arret, tx)
    await journaliser(r.compte, 'correction-retrait', arret, tx)
  })
  return c.json({ ok: true })
}

/**
 * Titres des notifications, par type de perturbation. Repris à l'identique du workflow
 * `notifier.yml` qu'ils remplacent — la publication et l'envoi étaient deux opérations
 * (écriture GitHub, puis Action déclenchée sur push) ; ils n'en font plus qu'une.
 */
const TITRES: Record<string, string> = {
  annulation: 'Bus annulé',
  retard: 'Bus en retard',
  'arret-deplace': 'Arrêt déplacé',
  message: 'Information bus scolaire',
}

/** Publication d'une perturbation (capacité `perturbations`), avec notification à la première pose. */
async function publierPerturbation(c: Context) {
  const r = await exigerPublication(c, 'perturbations')
  if ('refus' in r) return r.refus

  const charge = await corpsJson<{ perturbation?: Record<string, unknown> }>(c, TAILLE_CORPS_MAX)
  const motifs = validerPerturbation(charge?.perturbation)
  if (motifs.length) return c.json({ erreur: 'charge-invalide', motifs }, 400)

  const p: Record<string, any> = {
    ...perturbationPropre(charge.perturbation as Record<string, unknown>),
    publieLe: new Date().toISOString(),
    // Jamais celui que le client prétend : c'est la session qui fait foi.
    publiePar: r.compte.nom,
  }

  const { nouvelle, total } = await enTransaction(async (tx) => {
    const { nouvelle } = await enregistrerPerturbation(p.id, p, tx)
    await journaliser(r.compte, 'publication', `${p.type} ${p.du}→${p.au} (${p.id})`, tx)
    return { nouvelle, total: (await listerPerturbations(tx)).length }
  })

  // Notification : SEULEMENT à la première pose d'un identifiant, et seulement si un
  // message français existe — c'était la règle de `notifier.yml`. Republier une
  // perturbation corrigée ne re-réveille pas les téléphones. L'envoi ne doit pas faire
  // échouer la publication : le bandeau dans l'application reste, quoi qu'il arrive au
  // push. On journalise l'échec, on ne le propage pas.
  let notification: unknown = null
  const notifiee = Boolean(nouvelle && p.message?.fr)
  if (notifiee) {
    notification = await envoyerATous({
      id: p.id,
      titre: TITRES[p.type] ?? 'Bus scolaire Beckerich',
      corps: p.message.fr,
      gravite: p.gravite,
      url: './',
    }).catch((e) => {
      console.log(`notification perturbation ${p.id} : échec — ${e?.stack ?? e}`)
      return { erreur: String(e) }
    })
  }

  return c.json({ ok: true, total, notifiee, notification })
}

async function retirerPerturbation(c: Context) {
  const r = await exigerPublication(c, 'perturbations')
  if ('refus' in r) return r.refus
  const id = decodeURIComponent(c.req.param('id') ?? '')
  if (!texteSur(id, 64)) return c.json({ erreur: 'id-invalide' }, 400)
  // Un retrait ne notifie personne : réveiller tout le monde pour dire qu'une alerte
  // n'a plus lieu d'être serait du bruit.
  const total = await enTransaction(async (tx) => {
    await supprimerPerturbation(id, tx)
    await journaliser(r.compte, 'retrait', id, tx)
    return (await listerPerturbations(tx)).length
  })
  return c.json({ ok: true, total })
}

/**
 * Remplacement du plan complet (capacité `horaires`).
 *
 * Le serveur revalide le plan avec le MÊME `validerPlan()` que l'application, importé
 * depuis `src/lib/` : une seconde implémentation aurait divergé au premier ajout de
 * règle, et c'est justement ici qu'une divergence coûterait le plus cher.
 */
async function publierHoraires(c: Context) {
  const r = await exigerPublication(c, 'horaires')
  if ('refus' in r) return r.refus

  const charge = await corpsJson<{
    plan?: unknown
    resume?: string
    remplacerPlanDu?: unknown
    versionBase?: unknown
  }>(c, TAILLE_PLAN_MAX)
  const problemes = validerPlan(charge?.plan as never)
  const erreurs = problemes.filter((x) => x.gravite === 'erreur')
  if (erreurs.length) {
    return c.json({ erreur: 'plan-invalide', problemes: erreurs.slice(0, 30) }, 400)
  }

  // Le document `horaires` ne porte qu'UN plan. Écrire un plan de dates différentes
  // effacerait en silence celui qui est publié (un plan 2025/26 édité par-dessus celui du
  // campus lui rendrait les horaires d'usine). On refuse, sauf si l'agent a confirmé
  // CE plan-là : `remplacerPlanDu` porte la date qu'il a vue, pas un blanc-seing. Sans
  // cela, un second agent qui publie entre le refus et la confirmation serait écrasé.
  // Lecture, contrôle et écriture partagent un verrou : deux publications simultanées ne
  // peuvent plus se croiser entre la lecture et l'écriture.
  const confirme = charge.remplacerPlanDu
  if (confirme !== undefined && typeof confirme !== 'string') {
    return c.json({ erreur: 'charge-invalide', motifs: ['remplacerPlanDu'] }, 400)
  }
  // Aucune version du tout : un onglet resté sur l'ancien éditeur. Il ne sait dire la vraie
  // cause qu'en affichant tels quels les motifs d'un « plan-invalide » ; le 409 ordinaire
  // lui ferait annoncer une publication que personne n'a faite.
  if (charge.versionBase === undefined) {
    return c.json(
      {
        erreur: 'plan-invalide',
        problemes: [
          {
            gravite: 'erreur',
            ou: 'Page',
            message:
              'Cette page date d’avant une mise à jour de l’application : rien n’a été ' +
              'publié. Notez vos modifications, puis rechargez la page.',
          },
        ],
      },
      409,
    )
  }
  const nouveauDu = (charge.plan as { valideDu: string }).valideDu
  // Un plan part entier : publier depuis une version dépassée annulerait sans le dire les
  // heures qu'un autre agent vient de corriger.
  const issue = await enTransaction(async (tx) => {
    await tx`select pg_advisory_xact_lock(hashtext('document:horaires'))`
    const doc = await lireDocument('horaires', tx)
    if (charge.versionBase !== (doc?.version ?? VERSION_PLAN_EMBARQUE)) return { perime: true as const }
    const publie = doc?.contenu as { valideDu?: string } | undefined
    if (publie?.valideDu && publie.valideDu !== nouveauDu && confirme !== publie.valideDu) {
      return { publieDepuis: publie.valideDu }
    }
    const version = new Date().toISOString()
    await ecrireDocument('horaires', charge.plan, version, tx)
    await journaliser(r.compte, 'horaires', charge?.resume ?? '', tx)
    return { version }
  })
  if ('perime' in issue) {
    return c.json(
      {
        erreur: 'horaires-modifies',
        quoiFaire:
          'Les horaires publiés ont changé depuis leur chargement. Relisez /horaires, reportez ' +
          'vos modifications, puis renvoyez avec sa « version » dans « versionBase ».',
      },
      409,
    )
  }
  if ('publieDepuis' in issue) {
    const refus = issue.publieDepuis
    return c.json(
      {
        erreur: 'plan-different-publie',
        publieDepuis: refus,
        recu: nouveauDu,
        quoiFaire:
          `Le plan publié commence le ${refus}, celui reçu le ${nouveauDu} : l'écrire ` +
          'remplacerait le premier. Éditez le plan publié, ou renvoyez avec ' +
          `« remplacerPlanDu »: "${refus}" si ce remplacement est voulu.`,
      },
      409,
    )
  }
  return c.json({
    ok: true,
    version: issue.version,
    avertissements: problemes.filter((x) => x.gravite === 'avertissement'),
  })
}

/**
 * Publication des corrections de traduction (capacité `traductions`).
 *
 * On relit l'état courant SOUS VERROU avant de fusionner : deux traducteurs connectés
 * en même temps ne doivent pas se recouvrir, ce que GitHub assurait autrefois par sa
 * concurrence optimiste (`sha`, 409). On revalide entrée par entrée avec la MÊME règle
 * que le navigateur, importée de `src/lib/traductions.ts`. Une entrée refusée est
 * écartée, les autres passent — le fichier publié ne contient jamais que du recevable.
 */
async function publierTraductions(c: Context) {
  const r = await exigerPublication(c, 'traductions')
  if ('refus' in r) return r.refus

  const charge = await corpsJson<{ langue?: string; modifications?: Record<string, unknown> }>(
    c,
    TAILLE_CORPS_MAX,
  )
  if (!LANGUES.includes(charge?.langue as string)) {
    return c.json({ erreur: 'charge-invalide', motifs: ['langue'] }, 400)
  }

  // Transaction avec verrou consultatif : la surcouche est relue SOUS verrou, fusionnée,
  // réécrite — ce qui sérialise les publications concurrentes. Le verrou se libère à la
  // fin de la transaction, quoi qu'il arrive.
  const propre = await enTransaction(async (tx) => {
    await tx`select pg_advisory_xact_lock(hashtext('document:traductions'))`
    const doc = await lireDocument('traductions', tx)
    const fusionnee = appliquerModifications(
      relireSurcouche(doc?.contenu ?? { langues: {} }),
      charge.langue as never,
      (charge.modifications ?? {}) as never,
    )
    await ecrireDocument('traductions', { langues: fusionnee }, new Date().toISOString(), tx)
    const detail = `${charge.langue} · ${Object.keys(charge.modifications ?? {}).length} clé(s)`
    await journaliser(r.compte, 'traductions', detail, tx)
    return fusionnee
  })

  const langues = Object.keys(propre)

  // On renvoie l'état fusionné : le client s'en sert comme nouvelle base, plutôt que de
  // rester sur celui qu'il avait chargé à l'ouverture.
  const retenues = langues.reduce(
    (n, l) => n + Object.keys((propre as Record<string, object>)[l]).length,
    0,
  )
  return c.json({ ok: true, retenues, surcouche: propre })
}

/**
 * Journal des publications et des retraits. Lisible par TOUT compte connecté, sans
 * exiger de capacité particulière : voir qui a publié quoi n'est pas un droit d'édition,
 * et le cacher à un éditeur qui n'aurait pas la capacité `comptes` n'ajouterait aucune
 * sûreté — le journal ne contient que ce que ces mêmes éditeurs ont publié.
 */
async function journal(c: Context) {
  const r = await exigerSession(c)
  if ('refus' in r) return r.refus
  return c.json({ entrees: await lireJournal() })
}

/**
 * La fréquentation agrégée (lots 27-28). Lisible par toute session connectée, comme le
 * journal : ce sont des chiffres d'usage, pas un droit d'édition, et rien de personnel
 * n'y figure — la normalisation est faite à l'écriture.
 */
async function mesures(c: Context) {
  const r = await exigerSession(c)
  if ('refus' in r) return r.refus
  const jours = Number(c.req.query('jours') ?? 30)
  return c.json(await lireMesures(Number.isFinite(jours) ? jours : 30))
}

/**
 * Le compte des abonnements aux notifications. Lisible par toute session connectée,
 * comme le journal et la fréquentation : savoir combien de téléphones sont abonnés n'est
 * pas un droit d'édition, et aucun point de terminaison ne sort d'ici — que des agrégats.
 * Seules les tranches par bus exigent `perturbations`.
 */
async function abonnes(c: Context) {
  const r = await exigerSession(c)
  if ('refus' in r) return r.refus
  const resume = await resumeAbonnements()
  // Le détail par bus n'intéresse que qui traite les retards.
  if (!r.compte.capacites.includes('perturbations')) return c.json(resume)
  const bus = await busConnus(momentLocal(new Date()).iso)
  return c.json({ ...resume, parBus: await tranchesParBus(bus) })
}

export function monterEdition(app: Hono): void {
  app.post('/edition/credits', publierCredits)
  app.post('/edition/corrections', publierCorrection)
  app.delete('/edition/corrections/:arret', retirerCorrection)
  app.post('/edition/perturbations', publierPerturbation)
  app.delete('/edition/perturbations/:id', retirerPerturbation)
  app.post('/edition/horaires', publierHoraires)
  app.post('/edition/traductions', publierTraductions)
  app.get('/edition/journal', journal)
  app.get('/edition/mesure', mesures)
  app.get('/edition/abonnes', abonnes)
}
