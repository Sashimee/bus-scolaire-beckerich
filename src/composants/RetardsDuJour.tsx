import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useT } from '../i18n'
import { heureUtile } from '../lib/aujourdhui'
import {
  MINUTES_RETARD,
  heureSiRetard,
  peutSignaler,
  signalementDuService,
  type MinutesRetard,
  type Signalement,
} from '../lib/retards'
import {
  dernierEnvoi,
  retardsActifs,
  signalerRetard,
  type IssueSignalement,
} from '../lib/retards-appareil'
import type { Perturbation } from '../lib/urgences'
import type { Trajet } from '../lib/types'

/** La phrase traduite, ses heures rendues en `<time>`. */
function avecHeures(phrase: string, heures: Record<string, string>): ReactNode[] {
  return phrase.split(/(\{\w+\})/).map((morceau, i) => {
    const heure = heures[morceau.slice(1, -1)]
    return heure ? <time key={i}>{heure}</time> : morceau
  })
}

function Bandeau({ signalement, trajet }: { signalement: Signalement; trajet: Trajet }) {
  const { t } = useT()

  if (signalement.statut === 'annule') {
    return (
      <div className="encart encart--info">
        <div className="encart__titre">{t(`trajets.${trajet.type}`)}</div>
        {t('retards.retire')}
      </div>
    )
  }

  const { minutes, plusieurs, a } = signalement
  const prevu = heureUtile(trajet)
  const vers = heureSiRetard(prevu, minutes)
  const auMoins = minutes === 30

  return (
    <div className="encart encart--attention">
      <div className="encart__titre">{t(`trajets.${trajet.type}`)}</div>
      <p className="texte-fort">
        {auMoins ? t('retards.retardAuMoins', { minutes }) : t('retards.retard', { minutes })}
      </p>
      <p>
        {t(plusieurs ? 'retards.signalePlusieurs' : 'retards.signaleUn')} · <time>{a}</time>
      </p>
      {vers && (
        <p>
          {avecHeures(t(auMoins ? 'retards.votreArretAuMoins' : 'retards.votreArret'), {
            prevu: prevu!,
            vers,
          })}{' '}
          {t('retards.peutVarier')}
        </p>
      )}
      <p className="champ__aide">{t('retards.nature')}</p>
    </div>
  )
}

const MESSAGES: Record<IssueSignalement, string> = {
  recu: 'retards.recu',
  trop: 'retards.trop',
  indisponible: 'retards.serviceIndisponible',
  'hors-ligne': 'retards.horsLigne',
  echec: 'retards.echec',
  'sans-abonnement': 'retards.sansAbonnement',
}

function Signaler({ trajet, apresEnvoi }: { trajet: Trajet; apresEnvoi: () => void }) {
  const { t } = useT()
  const [ouvert, setOuvert] = useState(false)
  const [occupe, setOccupe] = useState(false)
  const [issue, setIssue] = useState<IssueSignalement | null>(null)

  const message = useRef<HTMLParagraphElement>(null)

  useEffect(() => {
    if (issue) message.current?.focus()
  }, [issue])

  async function envoyer(minutes: MinutesRetard) {
    setOccupe(true)
    setOuvert(false)
    setIssue(null)
    try {
      const resultat = await signalerRetard(trajet.serviceId, minutes)
      setIssue(resultat)
      if (resultat === 'recu') apresEnvoi()
    } catch (erreur) {
      console.error('Retard non signalé', erreur)
      setIssue('echec')
    } finally {
      setOccupe(false)
    }
  }

  return (
    <div className="pile pile--serre">
      <button
        type="button"
        className="bouton"
        aria-expanded={ouvert}
        disabled={occupe || issue === 'recu'}
        onClick={() => {
          setIssue(null)
          setOuvert((v) => !v)
        }}
      >
        {t('retards.bouton')} · {t(`trajets.${trajet.type}`)}
      </button>
      {ouvert && (
        <>
          <p className="champ__aide">{t('retards.combien')}</p>
          <p className="champ__aide">{t('retards.public')}</p>
          <div className="rangee">
            {MINUTES_RETARD.map((m) => (
              <button
                type="button"
                className="bouton"
                key={m}
                disabled={occupe}
                onClick={() => void envoyer(m)}
              >
                {t(m === 30 ? 'retards.minutesAuMoins' : 'retards.minutes', { minutes: m })}
              </button>
            ))}
          </div>
        </>
      )}
      <p className="champ__aide region-etat" role="status" tabIndex={-1} ref={message}>
        {occupe ? t('commun.chargement') : issue && t(MESSAGES[issue])}
      </p>
    </div>
  )
}

export interface LectureRetards {
  signalements: Signalement[]
  rafraichir: () => void
}

/** Pour les trajets du jour d'un enfant : ce qui est signalé, et de quoi signaler. */
export function RetardsDuJour({
  trajets,
  maintenant,
  perturbations,
  lecture,
}: {
  trajets: Trajet[]
  maintenant: Date
  perturbations: Perturbation[]
  lecture: LectureRetards
}) {
  const actif = retardsActifs()
  const busInscrits = dernierEnvoi()?.bus ?? []
  const suivis = trajets
    .filter((x) => x.concerneParent)
    .map((trajet) => ({
      trajet,
      signalement: signalementDuService(lecture.signalements, trajet.serviceId, maintenant),
    }))

  return (
    <>
      {/* Toujours présente : une région créée avec son texte n'est pas annoncée. */}
      <div className="pile pile--serre region-etat" role="status">
        {suivis.map(
          ({ trajet, signalement }) =>
            signalement && (
              <Bandeau
                key={`${trajet.type}-${trajet.serviceId}`}
                signalement={signalement}
                trajet={trajet}
              />
            ),
        )}
      </div>
      {suivis.map(
        ({ trajet, signalement }) =>
          peutSignaler({
            trajet,
            maintenant,
            actif,
            busInscrits,
            perturbations,
            signalement,
          }) && (
            <Signaler
              key={`${trajet.type}-${trajet.serviceId}`}
              trajet={trajet}
              apresEnvoi={lecture.rafraichir}
            />
          ),
      )}
    </>
  )
}
