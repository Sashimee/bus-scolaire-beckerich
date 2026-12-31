import { useT } from '../i18n'
import { ecoleAPiedMaxMinutesDeclaree, vacances } from '../lib/donnees'
import { usePlanDuJour } from '../horloge'
import { sourceAdresses } from '../lib/adresses'
import { ADRESSE_CONTACT, RESPONSABLE_DONNEES, lienContact } from '../lib/contact'

/** Ce que le site sait faire, et surtout ce qu'il ne sait pas faire. */
export function Limites() {
  const plan = usePlanDuJour()
  const { t, tListe } = useT()

  const sections = [
    'marche',
    'arrets',
    'tempsReel',
    'notifications',
    'plan',
    'incertitudes',
    'dillendapp',
    'adresses',
    'donnees',
  ] as const

  return (
    <div className="pile pile--large">
      <header className="pile pile--serre">
        <h2>{t('limites.titre')}</h2>
        <p>{t('limites.intro')}</p>
      </header>

      {/* En tête des limites, parce que c'est la première : un horaire n'est pas une
          promesse, et c'est la commune qui le dit. */}
      <div className="encart encart--attention">
        <div className="encart__titre">{t('plan.avertissementHoraires')}</div>
        <p>{t('plan.avertissementHorairesDetail')}</p>
      </div>

      {sections.map((cle) => (
        <section className="carte pile pile--serre" key={cle}>
          <h3 className="titre-carte">{t(`limites.${cle}Titre`)}</h3>
          <p>{t(`limites.${cle}Corps`, { max: ecoleAPiedMaxMinutesDeclaree() ?? '' })}</p>
        </section>
      ))}

      {(['serveur', 'durees', 'effacement', 'droits'] as const).map((cle) => (
        <section className="carte pile pile--serre" key={cle}>
          <h3 className="titre-carte">{t(`limites.${cle}Titre`)}</h3>
          <ul className="liste-puces">
            {tListe(`limites.${cle}Liste`).map((phrase) => (
              <li key={phrase}>{phrase}</li>
            ))}
          </ul>
        </section>
      ))}

      <section className="carte pile pile--serre">
        <h3 className="titre-carte">{t('limites.responsableTitre')}</h3>
        <p>{t('limites.responsableCorps', { nom: RESPONSABLE_DONNEES })}</p>
        <a className="bouton bouton--discret" href={`mailto:${ADRESSE_CONTACT}`}>
          {ADRESSE_CONTACT}
        </a>
      </section>

      <section className="carte pile pile--serre">
        <h3 className="titre-carte">{t('reglages.donnees')}</h3>
        <ul className="liste-puces">
          <li>
            {plan.source.document} — <a href={plan.source.url}>{plan.source.url}</a>
          </li>
          <li>
            {sourceAdresses.jeu} ({sourceAdresses.licence}) —{' '}
            <a href={sourceAdresses.url}>data.public.lu</a>
          </li>
          <li>
            {vacances.source.intitule} — <a href={vacances.source.url}>men.public.lu</a>
          </li>
          {plan.source.reglement && (
            <li>
              <a href={`${import.meta.env.BASE_URL}${plan.source.pdf}`}>
                {t('limites.reglementLien', plan.source.reglement)}
              </a>
            </li>
          )}
          <li>OpenStreetMap (ODbL)</li>
        </ul>
      </section>
    </div>
  )
}

/** Mentions d'indépendance. Rendues à partir des données, jamais écrites en dur. */
export function Independance() {
  const plan = usePlanDuJour()
  const { t, langue } = useT()

  return (
    <div className="pile pile--large">
      <header className="pile pile--serre">
        <h2>{t('independance.titre')}</h2>
      </header>

      <section className="carte carte--accent pile pile--serre">
        <p>
          <strong>{t('independance.corps1')}</strong>
        </p>
        <p>{t('independance.corps2')}</p>
        <p>{t('independance.corps3')}</p>
        <p>{t('independance.corps4')}</p>
        <p>
          <strong>{t('independance.corps5')}</strong>
        </p>
      </section>

      <section className="rangee">
        <a
          className="bouton bouton--primaire"
          href={plan.source.url}
          target="_blank"
          rel="noopener noreferrer"
        >
          {t('independance.lienOfficiel')}
        </a>
        <a
          className="bouton"
          href={`${import.meta.env.BASE_URL}${plan.source.pdf}`}
          download
        >
          {t('independance.lienPdf')}
        </a>
        <a
          className="bouton bouton--discret"
          href={lienContact(langue)}
          target="_blank"
          rel="noopener noreferrer"
        >
          {t('independance.contact')}
        </a>
      </section>

      {/* L'application marche hors ligne, le formulaire non : l'adresse en clair est ce
          qui reste lisible et copiable dans un couloir d'école sans réseau. */}
      <p className="champ__aide">
        {t('independance.contactAdresse')}{' '}
        <a href={`mailto:${ADRESSE_CONTACT}`}>{ADRESSE_CONTACT}</a>
      </p>
    </div>
  )
}
