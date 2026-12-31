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
}

/**
 * Le plan publié, sauf si un plan du paquet a pris le relais depuis : un plan publié
 * d'une période révolue ne doit pas empêcher de corriger celui que les familles lisent.
 */
function baseDEdition({ version, plan }: HorairesPublies): Base {
  const enVigueur = planAu(isoDate(new Date()))
  return { version, plan: plan && plan.valideDu >= enVigueur.valideDu ? plan : enVigueur }
}

/** Reporte la saisie sur un plan rechargé ; ce qui n'y a plus sa place est rendu à part. */
function reporter(retouches: Retouche[], avant: Plan, apres: Plan) {
  const reportees: Retouche[] = []
  const perdues: Retouche[] = []
  for (const r of retouches) {
    const a = apres.lignes.find((l) => l.id === r.ligne)?.services.find((s) => s.id === r.service)
      ?.arrets[r.indice]
    // D'une période à l'autre, un même identifiant de course ne désigne pas la même course.
    if (avant.valideDu !== apres.valideDu || a?.arret !== r.arret) perdues.push(r)
    else if (a.heure !== r.apres) {
      reportees.push({ ...r, avant: a.heure, concurrente: r.concurrente || a.heure !== r.avant })
    }
  }
  return { reportees, perdues }
}

const HEURE = /^([01]\d|2[0-3]):[0-5]\d$/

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
  const [echec, setEchec] = useState(false)
  const [essai, setEssai] = useState(0)

  useEffect(() => {
    let abandonne = false
    lire().then(
      (recu) => !abandonne && setInitiale(baseDEdition(recu)),
      () => !abandonne && setEchec(true),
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
        {t('commune.horairesLectureImpossible')}
      </div>
      <button
        type="button"
        className="bouton"
        onClick={() => {
          setEchec(false)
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
  const [{ plan, version }, setBase] = useState(initiale)
  const [ligneId, setLigneId] = useState(plan.lignes[0]?.id ?? '')
  const [retouches, setRetouches] = useState<Retouche[]>([])
  const [occupe, setOccupe] = useState(false)
  const [motif, setMotif] = useState<MotifEdition | null>(null)
  const [problemes, setProblemes] = useState<Probleme[]>([])
  const [publie, setPublie] = useState(false)
  const [perdues, setPerdues] = useState<Retouche[]>([])
  const [recharge, setRecharge] = useState(false)
  const [rechargementEchoue, setRechargementEchoue] = useState(false)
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
    setRecharge(false)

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
      setBase({ plan: planModifie, version: nouvelle })
      setPublie(true)
      setRetouches([])
      setPerdues([])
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
    setRechargementEchoue(false)
    try {
      const nouvelle = baseDEdition(await lire())
      const report = reporter(retouches, plan, nouvelle.plan)
      setBase(nouvelle)
      setRetouches(report.reportees)
      setPerdues((liste) => [...liste, ...report.perdues])
      if (!nouvelle.plan.lignes.some((l) => l.id === ligneId)) {
        setLigneId(nouvelle.plan.lignes[0]?.id ?? '')
      }
      setMotif(null)
      setRecharge(true)
    } catch {
      setRechargementEchoue(true)
    } finally {
      setOccupe(false)
    }
  }

  return (
    <div className="pile pile--large">
      <div className="encart encart--attention">
        <div className="encart__titre">{t('commune.horairesAvertissement')}</div>
        {t('commune.horairesAvertissementDetail')}
      </div>

      <div className="champ">
        <label htmlFor="ligne">{t('commune.ligne')}</label>
        <select id="ligne" value={ligneId} onChange={(e) => setLigneId(e.target.value)}>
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
            {t(`plan.${service.periode === 'apres-midi' ? 'apresMidi' : service.periode}`)}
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
                  {l?.nom} · {t(`plan.${s?.periode === 'apres-midi' ? 'apresMidi' : s?.periode}`)} ·{' '}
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
            {rechargementEchoue && <p>{t('commune.horairesLectureImpossible')}</p>}
            <button type="button" className="bouton bouton--primaire" disabled={occupe} onClick={() => void recharger()}>
              {t('commune.horairesRecharger')}
            </button>
          </div>
        )}

        {recharge && <div className="encart encart--info" role="status">{t('commune.horairesRecharges')}</div>}

        {perdues.length > 0 && (
          <div className="encart encart--alerte">
            <div className="encart__titre">{t('commune.horairesARessaisir')}</div>
            <ul className="liste-puces">
              {perdues.map((r) => (
                <li key={`${r.service}-${r.indice}`}>
                  {nomArretParId(r.arret, t)} : {r.avant ?? '—'} → {r.apres}
                </li>
              ))}
            </ul>
          </div>
        )}

        {motif &&
          motif !== 'plan-invalide' &&
          motif !== 'plan-different-publie' &&
          motif !== 'horaires-modifies' && (
          <div className="encart encart--alerte" role="alert">
            {t(
              `commune.erreur.${
                motif === 'session-expiree'
                  ? 'sessionExpiree'
                  : motif === 'conflit'
                    ? 'conflit'
                    : motif === 'reseau'
                      ? 'reseau'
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
                publie: dateLisible(autrePeriode.publieDepuis, langue),
                edite: dateLisible(autrePeriode.recu, langue),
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
                publie: dateLisible(autrePeriode.publieDepuis, langue),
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
              setPerdues([])
              setAutrePeriode(null)
            }}>
            {t('commune.annulerModifications')}
          </button>
        )}
      </section>
    </div>
  )
}
