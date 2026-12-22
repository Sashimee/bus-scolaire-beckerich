import { Link } from 'react-router-dom'
import { useT } from '../i18n'
import { cleHorsLimites, dateLisible, nomArret, sensTrajet } from '../lib/affichage'
import { ecoleAPiedMaxMinutesDeclaree, incertitude } from '../lib/donnees'
import {
  heureArriveeEffective,
  heureEffective,
  messagePerturbation,
  perturbationsDuTrajet,
  type Perturbation,
} from '../lib/urgences'
import type { ChangementBascule, JourneeEnfant, Trajet, TrajetAvantApres } from '../lib/types'

/**
 * Une heure de trajet, telle qu'elle doit se lire une fois les urgences appliquées :
 * barrée si le bus est annulé, barrée puis corrigée s'il est retardé.
 */
function HeureTrajet({
  heure,
  effective,
  annule,
  libelle,
}: {
  heure: string | null
  effective: string | null
  annule: boolean
  libelle: string
}) {
  const { t } = useT()
  const decale = !annule && effective !== null && effective !== heure

  return (
    <>
      <span className="visuellement-cache">
        {heure ? `${libelle} ` : `${libelle} ${t('trajets.heureNonPubliee')}`}
      </span>
      {annule ? (
        <s aria-label={t('urgences.annule')}>{heure ?? '—'}</s>
      ) : decale ? (
        <>
          <s>{heure}</s> {effective}
        </>
      ) : (
        (heure ?? '—')
      )}
    </>
  )
}

/** Une ligne de trajet : heure, intitulé, arrêts, ligne et notes éventuelles. */
export function LigneTrajet({
  trajet,
  perturbations = [],
}: {
  trajet: Trajet
  perturbations?: Perturbation[]
}) {
  const { t, langue } = useT()
  const interne = !trajet.concerneParent

  const concernees = perturbationsDuTrajet(perturbations, trajet)
  const annule = concernees.some((p) => p.type === 'annulation')
  const nouvelleHeure = heureEffective(trajet, concernees)
  const nouvelleArrivee = heureArriveeEffective(trajet, concernees)

  // Sur un retour, c'est l'heure d'arrivée que le parent doit voir en premier : c'est
  // elle qui lui dit quand être à l'arrêt.
  const retour = sensTrajet(trajet.type) === 'retour'
  const classeDepart = retour ? 'trajet__heure--secondaire' : 'trajet__heure--principale'
  const classeArrivee = retour ? 'trajet__heure--principale' : 'trajet__heure--secondaire'

  // L'étiquette « horaire modifié » suit l'heure mise en avant, pas systématiquement
  // celle du départ.
  const heureEnAvant = retour ? trajet.arrivee.heure : trajet.depart.heure
  const effectiveEnAvant = retour ? nouvelleArrivee : nouvelleHeure
  const decale = !annule && effectiveEnAvant !== null && effectiveEnAvant !== heureEnAvant

  return (
    <div className={`trajet${interne ? ' trajet--interne' : ''}`}>
      <span className={`trajet__heure ${classeDepart}`}>
        <HeureTrajet
          heure={trajet.depart.heure}
          effective={nouvelleHeure}
          annule={annule}
          libelle={t('trajets.depart')}
        />
      </span>

      <div className="trajet__corps">
        <div className="trajet__titre rangee">
          <span>{t(`trajets.${trajet.type}`)}</span>
          {annule && <span className="etiquette etiquette--danger">{t('urgences.annule')}</span>}
          {decale && (
            <span className="etiquette etiquette--attention">{t('urgences.horaireModifie')}</span>
          )}
          {/* Sans cette mention, un arrêt inhabituel se lit comme une erreur de calcul
              plutôt que comme le réglage que le parent a lui-même saisi. */}
          {trajet.adresseDerogatoire && (
            <span className="etiquette">{t(`trajetAdresse.${trajet.adresseDerogatoire}`)}</span>
          )}
        </div>
      </div>

      <span className={`trajet__heure ${classeArrivee}`}>
        <span aria-hidden="true">→ </span>
        <HeureTrajet
          heure={trajet.arrivee.heure}
          effective={nouvelleArrivee}
          annule={annule}
          libelle={t('trajets.arrivee')}
        />
      </span>

      {concernees.map((p) => (
        <p key={p.id} className="trajet__detail trajet__detail--attention">
          {messagePerturbation(p, langue)}
        </p>
      ))}

      <div className="trajet__detail">
        {nomArret(trajet.depart.arret, t)} → {nomArret(trajet.arrivee.arret, t)}{' '}
        <span className="etiquette etiquette--ligne">{trajet.ligne.nom}</span>
      </div>

      {trajet.notes.map((note) => (
        <p key={note} className="trajet__detail">
          {t(`notes.${note}`)}
        </p>
      ))}

      {trajet.alternatives.length > 0 && (
        <p className="trajet__detail">
          {t('trajets.alternative', {
            ligne: trajet.alternatives[0].ligne.nom,
            heure: trajet.alternatives[0].heureDepart ?? '—',
          })}
        </p>
      )}
    </div>
  )
}

/**
 * Ce que le plan ne dit pas, ou dit autrement qu'avant, pour un jour. Rendu à part : un
 * enfant qui va à pied n'a aucun trajet, et c'est pourtant lui que la bascule du campus
 * a le plus de raisons de surprendre.
 */
export function IncertitudesDuJour({ ids }: { ids: string[] }) {
  const { t } = useT()
  return (
    <>
      {ids.map((id) => (
        <div className="encart encart--info" key={id}>
          <div className="encart__titre">{t('incertitudes.titre')}</div>
          {t(`incertitudes.${id}`, { max: ecoleAPiedMaxMinutesDeclaree() ?? '' })}
          {incertitude(id)?.aVerifierAupres && (
            <p className="champ__aide">{incertitude(id)!.aVerifierAupres}</p>
          )}
        </div>
      ))}
    </>
  )
}

/**
 * Les heures de présence que le jour n'autorise pas : à corriger, jamais corrigées ici.
 * Le lien mène à l'assistant, où l'heure se modifie ; sans `enfantId` (fiche imprimée),
 * le texte seul suffit.
 */
export function PresencesHorsLimites({
  journee,
  enfantId,
}: {
  journee: JourneeEnfant
  enfantId?: string
}) {
  const { t } = useT()
  return (
    <>
      {journee.horsLimites?.map((h) => (
        <div className="encart encart--attention" key={h.moment}>
          <div className="encart__titre">{t('dillendapp.horsLimites')}</div>
          {t(cleHorsLimites(h), { heure: h.heure, limite: h.limite ?? '' })}
          {enfantId && (
            <p>
              <Link to={`/enfant/${enfantId}/assistant`}>
                {t('dillendapp.corrigerHeure')}
              </Link>
            </p>
          )}
        </div>
      ))}
    </>
  )
}

function ligneAvantApres(trajet: TrajetAvantApres, t: ReturnType<typeof useT>['t']) {
  const vue = (v: TrajetAvantApres['avant']) =>
    v
      ? t('changement.trajetPrecis', {
          heure: v.heure ?? t('trajets.heureNonPubliee'),
          depart: nomArret(v.depart, t),
          arrivee: nomArret(v.arrivee, t),
        })
      : t('changement.aucunTrajet')
  return t('changement.trajet', {
    trajet: t(`trajets.${trajet.type}`),
    avant: vue(trajet.avant),
    apres: vue(trajet.apres),
  })
}

/**
 * Ce que la bascule vers le plan du campus change pour cette journée : l'ancien et le
 * nouveau côte à côte, pour que le parent n'ait rien à deviner. Titre à part, sans la
 * formule « à vérifier » des incertitudes : ce changement est un fait du plan, seule
 * l'ouverture du campus reste sous réserve.
 */
export function AvisChangement({ changement }: { changement?: ChangementBascule }) {
  const { t, langue } = useT()
  if (!changement) return null
  const mode = (m: 'pied' | 'bus' | 'sans') => t(`changement.mode${m[0].toUpperCase()}${m.slice(1)}`)
  return (
    <div className="encart encart--attention">
      <div className="encart__titre">{t('changement.titre', { date: dateLisible(changement.du, langue) })}</div>
      <ul className="liste-puces pile pile--serre">
        {changement.mode && (
          <li>
            {t('changement.mode', { avant: mode(changement.mode.avant), apres: mode(changement.mode.apres) })}
          </li>
        )}
        {changement.ecole && (
          <li>
            {t('changement.ecole', {
              avant: nomArret(changement.ecole.avant, t),
              apres: nomArret(changement.ecole.apres, t),
            })}
          </li>
        )}
        {changement.trajets.map((x, i) => (
          <li key={`${x.type}-${i}`}>{ligneAvantApres(x, t)}</li>
        ))}
        {changement.manquants && <li>{t('changement.manquants')}</li>}
      </ul>
      <p className="champ__aide">
        {t('changement.fenetre', { date: dateLisible(changement.jusquau, langue) })}
      </p>
    </div>
  )
}

/** La mention d'une école trop loin pour la marche, avec sa durée. */
export function EcoleTropLoinAPied({ journee }: { journee: JourneeEnfant }) {
  const { t } = useT()
  if (!journee.ecoleTropLoinAPied) return null
  return (
    <p className="champ__aide">
      {t('trajets.ecoleTropLoin', {
        minutes: journee.ecoleTropLoinAPied.minutes,
        max: journee.ecoleTropLoinAPied.max,
      })}
    </p>
  )
}

/** Les trajets d'une journée, séparant ce qui concerne le parent du reste. */
export function JourneeTrajets({
  journee,
  perturbations = [],
  enfantId,
}: {
  journee: JourneeEnfant
  perturbations?: Perturbation[]
  enfantId?: string
}) {
  const { t } = useT()
  const parent = journee.trajets.filter((x) => x.concerneParent)
  const internes = journee.trajets.filter((x) => !x.concerneParent)

  const aucunTrajet = !journee.trajets.length && !journee.manquants.length

  return (
    <div className="pile pile--serre">
      {aucunTrajet && <p className="champ__aide">{t('trajets.aucun')}</p>}

      {parent.map((trajet, i) => (
        <LigneTrajet key={`${trajet.type}-${i}`} trajet={trajet} perturbations={perturbations} />
      ))}

      {internes.length > 0 && (
        <details className="repli">
          <summary className="champ__aide">{t('trajets.interne')}</summary>
          {internes.map((trajet, i) => (
            <LigneTrajet key={`${trajet.type}-${i}`} trajet={trajet} perturbations={perturbations} />
          ))}
        </details>
      )}

      {journee.depose && (
        <div className="encart encart--info">
          <div className="encart__titre">{t('dillendapp.aDeposer')}</div>
          {t('dillendapp.depose', { heure: journee.depose.heure })}
        </div>
      )}

      {journee.recuperation && (
        <div className="encart encart--info">
          <div className="encart__titre">{t('dillendapp.aRecuperer')}</div>
          {t('dillendapp.recuperation', { heure: journee.recuperation.heure })}
        </div>
      )}

      <PresencesHorsLimites journee={journee} enfantId={enfantId} />

      <AvisChangement changement={journee.changement} />
      <EcoleTropLoinAPied journee={journee} />

      {journee.manquants.map((type) => (
        <div className="encart encart--attention" key={type}>
          <div className="encart__titre">{t('manquants.titre')}</div>
          {t(`manquants.${type}`) === `manquants.${type}`
            ? t('manquants.generique')
            : t(`manquants.${type}`)}
        </div>
      ))}

      <IncertitudesDuJour ids={journee.incertitudes} />
    </div>
  )
}
