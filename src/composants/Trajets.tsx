import { Link } from 'react-router-dom'
import { useT } from '../i18n'
import { useDateDuJour } from '../horloge'
import { cleHorsLimites, dateLisible, nomArret, sensTrajet } from '../lib/affichage'
import { ecoleAPiedMaxMinutesDeclaree, incertitude } from '../lib/donnees'
import {
  heureArriveeEffective,
  heureEffective,
  messagePerturbation,
  perturbationsDuTrajet,
  type Perturbation,
} from '../lib/urgences'
import type { ChangementBascule, CoteFamille, JourneeEnfant, ModeDeplacement, Trajet } from '../lib/types'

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
  const date = useDateDuJour()
  return (
    <>
      {ids.map((id) => (
        <div className="encart encart--info" key={id}>
          <div className="encart__titre">{t('incertitudes.titre')}</div>
          {t(`incertitudes.${id}`, { max: ecoleAPiedMaxMinutesDeclaree() ?? '' })}
          {incertitude(id, date)?.aVerifierAupres && (
            <p className="champ__aide">{incertitude(id, date)!.aVerifierAupres}</p>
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

/**
 * Ce que la bascule change : l'ancien et le nouveau l'un sous l'autre, chacun daté, pour
 * que le parent n'ait rien à deviner. Titre à part, sans la formule « à vérifier » des
 * incertitudes : ce changement est un fait du plan, seule l'ouverture du campus reste
 * sous réserve.
 */
export function AvisChangement({
  changement,
  agenda,
}: {
  changement?: ChangementBascule
  /**
   * Ce que le parent doit faire de son agenda : `google` si l'appareil en connaît un, `ics`
   * (formulation neutre) sinon, car un fichier importé ne laisse aucune trace ici. Absent
   * sur la fiche imprimée, où une consigne d'écran n'a rien à faire.
   */
  agenda?: 'google' | 'ics'
}) {
  const { t, langue } = useT()
  if (!changement) return null
  const mode = (m: ModeDeplacement) => t(`changement.mode${m[0].toUpperCase()}${m.slice(1)}`)
  const avant = (texte: string) =>
    t('changement.avant', { date: dateLisible(changement.avantJusquau, langue, t), texte })
  const apres = (texte: string) =>
    t('changement.apres', { date: dateLisible(changement.du, langue, t), texte })
  const sansTrajet = (m: ModeDeplacement) => (m === 'pied' ? t('changement.modePied') : t('changement.pasDeBus'))
  const cote = (cle: 'depart' | 'arrivee', c: CoteFamille | null, m: ModeDeplacement) => {
    if (!c) return sansTrajet(m)
    const heure = c.heure ?? t('trajets.heureNonPubliee')
    return t(cle === 'arrivee' ? 'changement.arrivee' : 'changement.depuis', {
      heure,
      arret: nomArret(c.arret, t),
    })
  }
  const deuxLignes = (titre: string, a: string, b: string, cle: string) => (
    <li key={cle}>
      {titre}
      <ul className="pile pile--serre">
        <li>{avant(a)}</li>
        <li>{apres(b)}</li>
      </ul>
    </li>
  )
  return (
    <div className="encart encart--attention">
      <div className="encart__titre">{t('changement.titre', { date: dateLisible(changement.du, langue, t) })}</div>
      <ul className="liste-puces pile pile--serre">
        {changement.mode &&
          deuxLignes(t('changement.mode'), mode(changement.mode.avant), mode(changement.mode.apres), 'mode')}
        {changement.ecole &&
          deuxLignes(
            t('changement.ecole'),
            nomArret(changement.ecole.avant, t),
            nomArret(changement.ecole.apres, t),
            'ecole',
          )}
        {changement.trajets.map((x, i) =>
          deuxLignes(
            x.jours
              ? t('changement.trajetJours', {
                  trajet: t(`trajets.${x.type}`),
                  jours: x.jours.map((j) => t(`joursEnLigne.${j}`)).join(', '),
                })
              : t(`trajets.${x.type}`),
            cote(x.cote, x.avant, changement.modes.avant),
            cote(x.cote, x.apres, changement.modes.apres),
            `${x.type}-${i}`,
          ),
        )}
        {changement.manquants.length > 0 && (
          <li>
            {t('changement.manquants', { date: dateLisible(changement.du, langue, t) })}
            <ul className="pile pile--serre">
              {changement.manquants.map((m) => (
                <li key={m.type}>
                  {m.jours
                    ? t('changement.trajetJours', {
                        trajet: t(`trajets.${m.type}`),
                        jours: m.jours.map((j) => t(`joursEnLigne.${j}`)).join(', '),
                      })
                    : t(`trajets.${m.type}`)}
                </li>
              ))}
            </ul>
          </li>
        )}
      </ul>
      {agenda && <p>{t(agenda === 'google' ? 'changement.agendaGoogle' : 'changement.agendaIcs')}</p>}
      <p className="champ__aide">
        {t('changement.fenetre', { date: dateLisible(changement.jusquau, langue, t) })}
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
