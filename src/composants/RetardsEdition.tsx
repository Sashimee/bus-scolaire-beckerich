import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { useT } from '../i18n'
import {
  cleErreurRetards,
  descriptionService,
  lireRetards,
  retirerRetard,
  type SignalementCommune,
} from '../lib/retards-edition'
import { dateLisible } from '../lib/affichage'
import type { SessionCompte } from '../lib/comptes'

const heure = (instant: string) =>
  new Date(instant).toLocaleTimeString([], {
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
    timeZone: 'Europe/Luxembourg',
  })

/**
 * Les retards signalés par les parents. La commune n'en est pas prévenue : elle les voit
 * en ouvrant cet onglet, et peut en retirer un tant que son créneau court.
 */
export function RetardsEdition({ session }: { session: SessionCompte }) {
  const { t, langue } = useT()
  const [retards, setRetards] = useState<SignalementCommune[] | null>(null)
  const [erreur, setErreur] = useState<string | null>(null)
  const [occupe, setOccupe] = useState(false)

  const charger = async () => {
    setRetards(null)
    try {
      setRetards(await lireRetards(session))
    } catch (e) {
      setErreur(cleErreurRetards(e, 'lecture'))
    }
  }

  const recharger = () => {
    setErreur(null)
    void charger()
  }

  useEffect(() => {
    void charger()
    // La session ne change pas sous cet onglet ; on charge une fois au montage.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const nomTrajet = ({ service, jour }: SignalementCommune) => {
    const connu = descriptionService(service, jour)
    if (!connu) return service
    const periode = connu.periode === 'apres-midi' ? 'apresMidi' : connu.periode
    return `${connu.nom}, ${t(`plan.${periode}`)}`
  }

  const retirer = async (s: SignalementCommune) => {
    if (!confirm(t('retardsCommune.confirmation', { trajet: nomTrajet(s) }))) return
    setOccupe(true)
    setErreur(null)
    try {
      await retirerRetard(session, s.service)
    } catch (e) {
      setErreur(cleErreurRetards(e, 'retrait'))
    }
    // Refusé ou non, l'état a pu changer côté serveur : on le relit.
    await charger()
    setOccupe(false)
  }

  return (
    <div className="pile pile--serre">
      <div className="rangee rangee--espacee">
        <p className="champ__aide">{t('retardsCommune.aide')}</p>
        <button type="button" className="bouton bouton--discret" onClick={recharger}>
          {t('retardsCommune.recharger')}
        </button>
      </div>

      {erreur && (
        <div className="encart encart--attention" role="alert">
          <p>{t(erreur)}</p>
          {erreur === 'commune.erreur.sessionExpiree' && (
            <Link to="/connexion" className="bouton">
              {t('comptes.allerConnexion')}
            </Link>
          )}
        </div>
      )}
      {!erreur && retards === null && <p className="champ__aide">{t('commun.chargement')}</p>}
      {retards?.length === 0 && <p className="champ__aide">{t('retardsCommune.vide')}</p>}

      {retards?.map((s) => (
        <article className="carte pile pile--serre" key={`${s.jour}-${s.service}`}>
          <span className="rangee">
            <span className="etiquette">{t(`retardsCommune.statut.${s.statut}`)}</span>
            <span className="texte-fort">{nomTrajet(s)}</span>
          </span>
          <p>
            {t(s.minutes === 30 ? 'retards.retardAuMoins' : 'retards.retard', {
              minutes: s.minutes,
            })}
          </p>
          <p>{t(s.plusieurs ? 'retards.signalePlusieurs' : 'retards.signaleUn')}</p>
          <p className="champ__aide">
            {t('retardsCommune.heures', {
              jour: dateLisible(s.jour, langue, t),
              premier: heure(s.signale_le),
              dernier: heure(s.mis_a_jour_le),
            })}
          </p>
          <p className="champ__aide">
            {t('retardsCommune.avis', { nombre: s.notifications })}
          </p>
          {s.annule_par && (
            <p className="champ__aide">{t('retardsCommune.retirePar', { nom: s.annule_par })}</p>
          )}
          {s.statut === 'actif' && (
            <button
              type="button"
              className="bouton bouton--danger"
              disabled={occupe}
              onClick={() => void retirer(s)}
            >
              {t('retardsCommune.retirer')}
            </button>
          )}
        </article>
      ))}
    </div>
  )
}
