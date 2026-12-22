import { useT } from '../i18n'
import { useFoyer } from '../etat'

/**
 * Dit au parent qu'une heure du Dillendapp a été corrigée à sa place.
 *
 * Posé une fois dans la page, et non dans chaque écran qui change un cycle : l'ajout
 * d'un enfant calqué sur un autre navigue aussitôt ailleurs, l'avis doit suivre.
 */
export function AvisAjustement() {
  const { t } = useT()
  const { avisAjustement, fermerAvisAjustement } = useFoyer()
  if (!avisAjustement) return null

  const { prenom, ajustements } = avisAjustement
  return (
    <div className="encart encart--info pile pile--serre" role="status">
      <div className="encart__titre">
        {t('dillendapp.avisTitre', { prenom: prenom.trim() || t('enfant.sansPrenom') })}
      </div>
      <p>{t('dillendapp.avisExplication')}</p>
      <ul className="liste-nue pile pile--serre">
        {ajustements.map((a) => (
          <li key={`${a.sens}-${a.avant}-${a.apres}`}>
            {t(a.apres ? 'dillendapp.avisLigne' : 'dillendapp.avisRetiree', {
              sens: t(a.sens === 'depuis' ? 'dillendapp.avisArrivee' : 'dillendapp.avisRecuperation'),
              jours: a.jours.map((j) => t(`jours.${j}Court`)).join(', '),
              avant: a.avant,
              apres: a.apres ?? '',
            })}
          </li>
        ))}
      </ul>
      <button type="button" className="bouton bouton--discret" onClick={fermerAvisAjustement}>
        {t('commun.fermer')}
      </button>
    </div>
  )
}
