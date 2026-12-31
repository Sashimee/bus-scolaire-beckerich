import { useEffect, useMemo, useRef, useState } from 'react'
import { useT } from '../i18n'
import { useBlocageRechargement } from '../rechargement-contexte'
import { planAu } from '../lib/donnees'
import { isoDate } from '../lib/calendrier'
import { dateLisible, nomArretParId } from '../lib/affichage'
import { validerPlan, type Probleme } from '../lib/validation'
import {
  ErreurEdition,
  lireHorairesPublies,
  publierPlan,
  type HorairesPublies,
  type MotifEdition,
  type PlanAutrePeriode,
} from '../lib/edition'
import type { SessionCompte } from '../lib/comptes'
import type { Plan } from '../lib/types'

/** Une heure modifiée, repérée par sa place exacte dans le plan. */
interface Retouche {
  ligne: string
  service: string
  indice: number
  arret: string
  avant: string | null
  apres: string
  /** Un autre agent a changé cette même heure pendant la saisie. */
  concurrente?: boolean
}

interface Base {
  version: string
  plan: Plan
  /** L'autre plan ouvrable : celui publié pour plus tard, ou celui en vigueur quand on a ouvert le premier. */
  autre: Plan | null
}

/** Une saisie qui n'a plus sa place, décrite avec les mots du plan où elle a été faite. */
interface Perdue {
  du: string
  au: string
  nomLigne: string
  periode: string
  jours: string[]
  arret: string
  avant: string | null
  apres: string
}

/**
 * Le plan en vigueur, dans sa version publiée s'il y en a une. Un plan publié d'une
 * période révolue est écarté ; un plan publié pour plus tard ne s'ouvre que sur demande,
 * sans quoi l'agent croirait corriger le bus du jour.
 */
function baseDEdition({ version, plan }: HorairesPublies): Base {
  const jour = isoDate(new Date())
  const enVigueur = planAu(jour)
  if (!plan) return { version, plan: enVigueur, autre: null }
  if (plan.valideDu > jour && plan.valideDu !== enVigueur.valideDu) {
    return { version, plan: enVigueur, autre: plan }
  }
  return { version, plan: plan.valideDu >= enVigueur.valideDu ? plan : enVigueur, autre: null }
}

const clePeriode = (periode: string) => `plan.${periode === 'apres-midi' ? 'apresMidi' : periode}`

/** Reporte la saisie sur un plan rechargé ; ce qui n'y a plus sa place est rendu à part. */
function reporter(retouches: Retouche[], avant: Plan, apres: Plan) {
  const reportees: Retouche[] = []
  const perdues: Perdue[] = []
  let dejaEnLigne = 0
  for (const r of retouches) {
    const a = apres.lignes.find((l) => l.id === r.ligne)?.services.find((s) => s.id === r.service)
      ?.arrets[r.indice]
    // D'une période à l'autre, un même identifiant de course ne désigne pas la même course.
    if (avant.valideDu !== apres.valideDu || a?.arret !== r.arret) {
      const ligne = avant.lignes.find((l) => l.id === r.ligne)!
      const service = ligne.services.find((s) => s.id === r.service)!
      perdues.push({
        du: avant.valideDu,
        au: avant.valideAu,
        nomLigne: ligne.nom,
        periode: service.periode,
        jours: service.jours,
        arret: r.arret,
        avant: r.avant,
        apres: r.apres,
      })
    } else if (a.heure === r.apres) dejaEnLigne++
    else reportees.push({ ...r, avant: a.heure, concurrente: r.concurrente || a.heure !== r.avant })
  }
  return { reportees, perdues, dejaEnLigne }
}

const HEURE = /^([01]\d|2[0-3]):[0-5]\d$/

const motifDe = (erreur: unknown): MotifEdition =>
  erreur instanceof ErreurEdition ? erreur.motif : 'inconnu'

const cleEchecLecture = (motif: MotifEdition) =>
  motif === 'plan-publie-invalide' ? 'commune.horairesPlanInvalide' : 'commune.horairesLectureImpossible'

/**
 * Modifier un horaire, sans jamais voir de JSON.
 *
 * L'éditeur brut reste sur `/admin`, réservé au mainteneur. Ici, une vue tabulaire :
 * ligne → course → arrêts, chaque heure étant un champ modifiable. Ce que l'agent
 * confirme avant publication est un diff en français, pas un objet.
 *
 * La publication passe par le serveur, qui **revalide le plan complet** avec le même
 * `validerPlan()` que celui utilisé ici. La validation côté navigateur sert à montrer
 * les problèmes tout de suite ; c'est celle du serveur qui fait autorité.
 */
export function EditeurHoraires({
  session,
  publier = publierPlan,
  lire = lireHorairesPublies,
}: {
  session: SessionCompte
  /** Injectables pour les tests ; en production, les appels réels au serveur. */
  publier?: typeof publierPlan
  lire?: typeof lireHorairesPublies
}) {
  const { t } = useT()
  const [initiale, setInitiale] = useState<Base | null>(null)
  const [echec, setEchec] = useState<MotifEdition | null>(null)
  const [essai, setEssai] = useState(0)

  useEffect(() => {
    let abandonne = false
    lire().then(
      (recu) => !abandonne && setInitiale(baseDEdition(recu)),
      (erreur) => !abandonne && setEchec(motifDe(erreur)),
    )
    return () => {
      abandonne = true
    }
  }, [lire, essai])

  if (initiale) return <Saisie session={session} initiale={initiale} publier={publier} lire={lire} />

  if (!echec) return <p className="champ__aide">{t('commun.chargement')}</p>

  return (
    <div className="pile">
      <div className="encart encart--alerte" role="alert">
        {t(cleEchecLecture(echec))}
      </div>
      <button
        type="button"
        className="bouton"
        onClick={() => {
          setEchec(null)
          setEssai((n) => n + 1)
        }}
      >
        {t('commune.horairesReessayer')}
      </button>
    </div>
  )
}

function Saisie({
  session,
  initiale,
  publier: publierAuServeur,
  lire,
}: {
  session: SessionCompte
  initiale: Base
  publier: typeof publierPlan
  lire: typeof lireHorairesPublies
}) {
  const { t, langue } = useT()
  const encartAutrePeriode = useRef<HTMLDivElement>(null)

  // Figé au chargement, à dessein : les retouches sont repérées par leur place dans CE plan,
  // et un passage de minuit en cours de saisie en ferait des retouches d'un autre plan.
  const [{ plan, version, autre }, setBase] = useState(initiale)
  const [ligneId, setLigneId] = useState(plan.lignes[0]?.id ?? '')
  const [retouches, setRetouches] = useState<Retouche[]>([])
  const [occupe, setOccupe] = useState(false)
  const [motif, setMotif] = useState<MotifEdition | null>(null)
  const [problemes, setProblemes] = useState<Probleme[]>([])
  const [publie, setPublie] = useState(false)
  const [perdues, setPerdues] = useState<Perdue[]>([])
  const [recharge, setRecharge] = useState<{ dejaEnLigne: number; toutEnLigne: boolean } | null>(null)
  const [echecRechargement, setEchecRechargement] = useState<MotifEdition | null>(null)
  /** Renseigné quand le serveur refuse d'écraser un plan d'une autre période, en attente du choix de l'agent. */
  const [autrePeriode, setAutrePeriode] = useState<PlanAutrePeriode | null>(null)

  // Le refus apparaît sous le bouton, parfois hors de l'écran : sans le focus, un lecteur
  // d'écran n'apprendrait jamais que la publication attend une réponse.
  useEffect(() => {
    if (autrePeriode) encartAutrePeriode.current?.focus()
  }, [autrePeriode])

  useBlocageRechargement((retouches.length > 0 && !publie) || perdues.length > 0, 'commune-horaires')

  const ligne = plan.lignes.find((l) => l.id === ligneId)

  /** L'heure actuellement affichée pour un arrêt : la retouche si elle existe. */
  const heureAffichee = (service: string, indice: number, dorigine: string | null) =>
    retouches.find((r) => r.service === service && r.indice === indice)?.apres ?? dorigine ?? ''

  const retoucher = (service: string, indice: number, arret: string, avant: string | null, apres: string) => {
    setPublie(false)
    setRecharge(null)
    // Une confirmation donnée pour d'anciennes retouches ne vaut pas pour les nouvelles.
    setAutrePeriode(null)
    setRetouches((liste) => {
      const autres = liste.filter((r) => !(r.service === service && r.indice === indice))
      // Revenir à la valeur d'origine efface la retouche : le diff ne doit montrer
      // que ce qui change réellement.
      if (apres === (avant ?? '') || apres === '') return autres
      return [...autres, { ligne: ligneId, service, indice, arret, avant, apres }]
    })
  }

  /** Le plan complet, retouches appliquées. C'est lui qui part au serveur. */
  const planModifie = useMemo((): Plan => {
    if (!retouches.length) return plan
    return {
      ...plan,
      lignes: plan.lignes.map((l) => ({
        ...l,
        services: l.services.map((s) => ({
          ...s,
          arrets: s.arrets.map((a, i) => {
            const r = retouches.find((x) => x.service === s.id && x.indice === i)
            return r ? { ...a, heure: r.apres } : a
          }),
        })),
      })),
    }
  }, [retouches, plan])

  const invalides = retouches.filter((r) => !HEURE.test(r.apres))

  const publier = async (remplacerPlanDu?: string) => {
    setOccupe(true)
    setMotif(null)
    setAutrePeriode(null)
    setProblemes([])
    setRecharge(null)

    // Validation locale d'abord : montrer les problèmes sans attendre l'aller-retour.
    const locaux = validerPlan(planModifie)
    const erreurs = locaux.filter((p) => p.gravite === 'erreur')
    if (erreurs.length) {
      setProblemes(erreurs)
      setOccupe(false)
      return
    }

    try {
      const nouvelle = await publierAuServeur(
        session,
        planModifie,
        retouches.map((r) => `${r.arret} ${r.avant ?? '—'}→${r.apres}`).join(', '),
        version,
        remplacerPlanDu,
      )
      setBase({
        plan: planModifie,
        version: nouvelle,
        autre: planModifie.valideDu > isoDate(new Date()) ? autre : null,
      })
      setPublie(true)
      setRetouches([])
    } catch (erreur) {
      if (erreur instanceof ErreurEdition) {
        setMotif(erreur.motif)
        if (erreur.motif === 'plan-invalide') setProblemes((erreur.detail as Probleme[]) ?? [])
        if (erreur.motif === 'plan-different-publie') setAutrePeriode(erreur.detail as PlanAutrePeriode)
      } else {
        setMotif('inconnu')
      }
    } finally {
      setOccupe(false)
    }
  }

  const recharger = async () => {
    setOccupe(true)
    setEchecRechargement(null)
    try {
      let nouvelle = baseDEdition(await lire())
      // Rester sur la période qu'on était en train de corriger, tant qu'elle est ouvrable.
      if (nouvelle.autre?.valideDu === plan.valideDu) {
        nouvelle = { ...nouvelle, plan: nouvelle.autre, autre: nouvelle.plan }
      }
      const report = reporter(retouches, plan, nouvelle.plan)
      setBase(nouvelle)
      setRetouches(report.reportees)
      setPerdues((liste) => [...liste, ...report.perdues])
      if (!nouvelle.plan.lignes.some((l) => l.id === ligneId)) {
        setLigneId(nouvelle.plan.lignes[0]?.id ?? '')
      }
      setMotif(null)
      setRecharge({
        dejaEnLigne: report.dejaEnLigne,
        toutEnLigne: report.dejaEnLigne > 0 && !report.reportees.length && !report.perdues.length,
      })
    } catch (erreur) {
      setEchecRechargement(motifDe(erreur))
    } finally {
      setOccupe(false)
    }
  }

  const changerDePlan = (cible: Plan) => {
    if (retouches.length && !confirm(t('commune.horairesChangerPlan', { nombre: retouches.length }))) {
      return
    }
    setBase({ version, plan: cible, autre: plan })
    if (!cible.lignes.some((l) => l.id === ligneId)) setLigneId(cible.lignes[0]?.id ?? '')
    setRetouches([])
    setAutrePeriode(null)
    setProblemes([])
    setRecharge(null)
    setPublie(false)
  }

  return (
    // Ce qui serait tapé pendant un envoi ou une relecture serait remplacé par son résultat.
    <fieldset className="fieldset-nu pile pile--large" disabled={occupe}>
      <div className="encart encart--attention">
        <div className="encart__titre">{t('commune.horairesAvertissement')}</div>
        {t('commune.horairesAvertissementDetail')}
      </div>

      <p>
        {t('commune.horairesPeriode', {
          du: dateLisible(plan.valideDu, langue, t),
          au: dateLisible(plan.valideAu, langue, t),
        })}
      </p>

      {autre && (
        <div className="encart encart--attention pile pile--serre">
          {autre.valideDu > plan.valideDu && (
            <p>{t('commune.horairesPlanFutur', { date: dateLisible(autre.valideDu, langue, t) })}</p>
          )}
          <button type="button" className="bouton" onClick={() => changerDePlan(autre)}>
            {autre.valideDu > plan.valideDu
              ? t('commune.horairesOuvrirPlanFutur', { date: dateLisible(autre.valideDu, langue, t) })
              : t('commune.horairesPlanEnVigueur')}
          </button>
        </div>
      )}

      <div className="champ">
        <label htmlFor="horaires-ligne">{t('commune.ligne')}</label>
        <select id="horaires-ligne" value={ligneId} onChange={(e) => setLigneId(e.target.value)}>
          {plan.lignes.map((l) => (
            <option key={l.id} value={l.id}>
              {l.nom}
            </option>
          ))}
        </select>
      </div>

      {ligne?.services.map((service) => (
        <section className="pile pile--serre" key={service.id}>
          <h3 className="titre-carte">
            {t(clePeriode(service.periode))}
          </h3>
          <p className="champ__aide">
            {service.jours.map((j) => t(`jours.${j}Court`)).join(' ')}
          </p>

          <div className="tableau-conteneur">
            <table>
              <thead>
                <tr>
                  <th scope="col">{t('commune.arret')}</th>
                  <th scope="col">{t('commune.heure')}</th>
                </tr>
              </thead>
              <tbody>
                {service.arrets.map((a, i) => (
                  <tr key={`${a.arret}-${i}`}>
                    <th scope="row" className="tableau__arret">
                      {nomArretParId(a.arret, t)}
                    </th>
                    <td>
                      <label
                        className="visuellement-cache"
                        htmlFor={`${service.id}-${i}`}
                      >
                        {nomArretParId(a.arret, t)}
                      </label>
                      <input
                        id={`${service.id}-${i}`}
                        type="time"
                        step={60}
                        value={heureAffichee(service.id, i, a.heure)}
                        onChange={(e) => retoucher(service.id, i, a.arret, a.heure, e.target.value)}
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      ))}

      {/*
       * Le diff, en français. C'est la seule chose que l'agent doit relire avant de
       * publier : « Aller — Bus 2, matin, Hovelange · Kneppchen : 07:32 → 07:35 ».
       */}
      <section className="carte pile pile--serre">
        <h3 className="titre-carte">{t('commune.modifications', { nombre: retouches.length })}</h3>

        {retouches.length === 0 ? (
          <p className="champ__aide">{t('commune.aucuneModification')}</p>
        ) : (
          <ul className="liste-puces pile pile--serre">
            {retouches.map((r) => {
              const l = plan.lignes.find((x) => x.id === r.ligne)
              const s = l?.services.find((x) => x.id === r.service)
              return (
                <li key={`${r.service}-${r.indice}`}>
                  {l?.nom} · {t(clePeriode(s?.periode ?? ''))} ·{' '}
                  {nomArretParId(r.arret, t)} : <b className="heure">{r.avant ?? '—'}</b>
                  <span aria-hidden="true"> → </span>
                  <b className="heure">{r.apres}</b>
                  {r.concurrente && <strong> {t('commune.horairesModifieeAilleurs')}</strong>}
                </li>
              )
            })}
          </ul>
        )}

        {invalides.length > 0 && (
          <div className="encart encart--alerte">{t('commune.heureInvalide')}</div>
        )}

        {problemes.length > 0 && (
          <div className="encart encart--alerte">
            <div className="encart__titre">{t('commune.planRefuse')}</div>
            <ul className="liste-puces">
              {problemes.slice(0, 15).map((p, i) => (
                <li key={i}>
                  <strong>{p.ou}</strong> — {p.message}
                </li>
              ))}
            </ul>
          </div>
        )}

        {motif === 'horaires-modifies' && (
          <div className="encart encart--attention pile pile--serre" role="alert">
            <div className="encart__titre">{t('commune.horairesModifiesTitre')}</div>
            <p>{t('commune.horairesModifies')}</p>
            {echecRechargement && <p>{t(cleEchecLecture(echecRechargement))}</p>}
            <button type="button" className="bouton bouton--primaire" disabled={occupe} onClick={() => void recharger()}>
              {t('commune.horairesRecharger')}
            </button>
          </div>
        )}

        {recharge && (
          <div className="encart encart--info" role="status">
            {recharge.toutEnLigne ? (
              t('commune.horairesDejaTout')
            ) : (
              <>
                {t('commune.horairesRecharges')}
                {recharge.dejaEnLigne > 0 &&
                  ` ${t('commune.horairesDejaEnLigne', { nombre: recharge.dejaEnLigne })}`}
              </>
            )}
          </div>
        )}

        {perdues.length > 0 && (
          <div className="encart encart--alerte pile pile--serre">
            <div className="encart__titre">{t('commune.horairesARessaisir')}</div>
            <ul className="liste-puces">
              {perdues.map((p, i) => (
                <li key={i}>
                  {t('commune.horairesPlanDesDates', {
                    du: dateLisible(p.du, langue, t),
                    au: dateLisible(p.au, langue, t),
                  })}{' '}
                  · {p.nomLigne} · {t(clePeriode(p.periode))} ·{' '}
                  {p.jours.map((j) => t(`jours.${j}Court`)).join(' ')} · {nomArretParId(p.arret, t)} :{' '}
                  {p.avant ?? '—'} → {p.apres}
                </li>
              ))}
            </ul>
            <button type="button" className="bouton" onClick={() => setPerdues([])}>
              {t('commune.horairesPrisNote')}
            </button>
          </div>
        )}

        {motif &&
          motif !== 'plan-invalide' &&
          motif !== 'plan-different-publie' &&
          motif !== 'horaires-modifies' && (
          <div className="encart encart--alerte" role="alert">
            {t(
              motif === 'reseau'
                ? 'commune.horairesSansReponse'
                : `commune.erreur.${
                    motif === 'session-expiree'
                      ? 'sessionExpiree'
                      : motif === 'conflit'
                        ? 'conflit'
                        : 'inconnu'
                  }`,
            )}
          </div>
        )}

        {autrePeriode && (
          <div
            ref={encartAutrePeriode}
            tabIndex={-1}
            className="encart encart--attention pile pile--serre"
            role="alertdialog"
            aria-labelledby="autre-periode-titre"
          >
            <div className="encart__titre" id="autre-periode-titre">
              {t('commune.autrePeriodeTitre')}
            </div>
            <p>
              {t('commune.autrePeriode', {
                publie: dateLisible(autrePeriode.publieDepuis, langue, t),
                edite: dateLisible(autrePeriode.recu, langue, t),
              })}
            </p>
            <button type="button" className="bouton bouton--primaire" onClick={() => setAutrePeriode(null)}>
              {t('commune.autrePeriodeRenoncer')}
            </button>
            <button
              type="button"
              className="bouton bouton--discret"
              disabled={occupe}
              onClick={() => void publier(autrePeriode.publieDepuis)}
            >
              {t('commune.autrePeriodeRemplacer', {
                publie: dateLisible(autrePeriode.publieDepuis, langue, t),
              })}
            </button>
          </div>
        )}

        {publie && <div className="encart encart--info">{t('commune.planPublie')}</div>}

        <p className="champ__aide">{t('commune.reconstruction')}</p>

        <button
          type="button"
          className="bouton bouton--primaire"
          disabled={occupe || motif === 'horaires-modifies' || retouches.length === 0 || invalides.length > 0}
          onClick={() => {
            if (confirm(t('commune.publierPlanConfirmation', { nombre: retouches.length }))) {
              void publier()
            }
          }}
        >
          {occupe ? t('commun.chargement') : t('commune.publierPlan')}
        </button>

        {retouches.length > 0 && (
          <button type="button" className="bouton bouton--discret" onClick={() => {
              setRetouches([])
              setAutrePeriode(null)
            }}>
            {t('commune.annulerModifications')}
          </button>
        )}
      </section>
    </fieldset>
  )
}
