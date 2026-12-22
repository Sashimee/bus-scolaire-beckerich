import { useT } from '../i18n'
import { AvisChangement, EcoleTropLoinAPied } from './Trajets'
import {
  arretCoteFamille,
  changementDeLaSemaine,
  cleHorsLimites,
  destinationTrajet,
  nomArret,
} from '../lib/affichage'
import { ecoleAPiedMaxMinutesDeclaree, siteDuCycle } from '../lib/donnees'
import { usePlanDuJour } from '../horloge'
import { aucunBus, contexteDeLaSemaine, semaineEnfant, type ContexteEnfant } from '../lib/plan'
import { JOURS } from '../lib/types'
import type { TypeTrajet } from '../lib/types'

/** Clés d'affichage de la destination, pour tenir dans une cellule de tableau. */
const LIBELLE_DESTINATION = {
  ecole: 'impression.versEcole',
  maison: 'impression.versMaison',
  dillendapp: 'impression.versDillendapp',
} as const

function libelleDestination(type: TypeTrajet): string {
  return LIBELLE_DESTINATION[destinationTrajet(type)]
}

/**
 * Fiche d'un enfant destinée au papier.
 *
 * Volontairement séparée de l'affichage écran plutôt que dérivée de lui : la mise en
 * page confortable d'un téléphone occupe trois pages A4, ce qui est inutilisable sur
 * une porte de frigo. Ici, tout tient sur une page, sans couleur, lisible de loin.
 */
export function FicheImprimable({ ctx: contexteRecu }: { ctx: ContexteEnfant }) {
  const plan = usePlanDuJour()
  const { t, langue } = useT()
  const ctx = contexteDeLaSemaine(contexteRecu)
  const { enfant } = ctx
  const semaine = semaineEnfant(ctx)

  return (
    /* Pas d'`aria-hidden` : `.fiche` est déjà en `display: none` hors impression, donc
       absente de l'arbre d'accessibilité. L'y ajouter privait en revanche de tout
       contenu qui imprime en PDF pour le relire ensuite. */
    <article className="fiche">
      <header className="fiche__entete">
        <h1 className="fiche__nom">{enfant.prenom}</h1>
        <p className="fiche__site">
          {t(`cycles.${enfant.cycle}`)} · {siteDuCycle(enfant.cycle, ctx.date).nom}
        </p>
      </header>

      {aucunBus(ctx) ? (
        <p className="fiche__arret">
          <strong>
            {t(`impression.${ctx.sansTransport ? 'sansTransport' : 'aPied'}`)} :
          </strong>{' '}
          {t(`enfant.${ctx.sansTransport ? 'sansTransport' : 'aPied'}Detail`, {
            minutes: ctx.temps,
            site: siteDuCycle(enfant.cycle, ctx.date).nom,
            prenom: enfant.prenom,
            cycle: t(`cycles.${enfant.cycle}`),
          })}
        </p>
      ) : (
        <p className="fiche__arret">
          <strong>{t('enfant.arretLePlusProche')} :</strong> {nomArret(ctx.arretDomicile, t)} —{' '}
          {t('enfant.tempsMarcheEstimation', { minutes: ctx.temps })}
          {ctx.arretDomicile.precision === 'approximative' &&
            ` (${t('arrets.precisionApproximative').toLowerCase()})`}
        </p>
      )}

      {[...new Set(semaine.flatMap((j) => j.incertitudes))].map((id) => (
        <p className="fiche__arret" key={id}>
          {t(`incertitudes.${id}`, { max: ecoleAPiedMaxMinutesDeclaree() ?? '' })}
        </p>
      ))}
      <AvisChangement changement={changementDeLaSemaine(semaine)} />
      <EcoleTropLoinAPied journee={semaine[0]} />
      {semaine.flatMap((j) =>
        (j.horsLimites ?? []).map((h) => (
          <p className="fiche__arret" key={`${j.jour}-${h.moment}`}>
            <strong>{t(`jours.${j.jour}`)} :</strong>{' '}
            {t(cleHorsLimites(h), { heure: h.heure, limite: h.limite ?? '' })}
          </p>
        )),
      )}

      {!aucunBus(ctx) && (
      <table className="fiche__tableau">
        <thead>
          <tr>
            <th scope="col">{t('impression.jour')}</th>
            <th scope="col">{t('impression.midi')}</th>
            <th scope="col">{t('impression.trajets')}</th>
          </tr>
        </thead>
        <tbody>
          {JOURS.map((jour) => {
            const journee = semaine.find((j) => j.jour === jour)!
            const utiles = journee.trajets.filter((x) => x.concerneParent)
            const sansBus = (enfant.bus?.[jour] ?? 'aller-retour') === 'aucun'

            return (
              <tr key={jour}>
                <th scope="row">{t(`jours.${jour}`)}</th>
                <td>{t(`repas.${enfant.repas[jour]}Court`)}</td>
                <td>
                  {sansBus ? (
                    <span className="fiche__vide">{t('bus.sansBus')}</span>
                  ) : utiles.length ? (
                    <ul className="fiche__trajets">
                      {utiles.map((trajet, i) => {
                        // Même manque que sur la fiche du foyer : la feuille donnait des
                        // heures sans dire de quel arrêt, et ne montrait rien des
                        // adresses réglées jour par jour.
                        const derogation = trajet.adresseDerogatoire
                        const adresse = derogation ? enfant.adresses?.[jour]?.[derogation] : null

                        return (
                          <li key={`${trajet.type}-${i}`}>
                            <b>{trajet.depart.heure ?? '—'}</b> {t(libelleDestination(trajet.type))}
                            <span className="fiche__ligne">
                              {' '}
                              {nomArret(arretCoteFamille(trajet), t)} — {trajet.ligne.nom}
                            </span>
                            {adresse && (
                              <span className="fiche__derogation">
                                <span aria-hidden="true">↳ </span>
                                {adresse.libelle}
                              </span>
                            )}
                          </li>
                        )
                      })}
                    </ul>
                  ) : (
                    <span className="fiche__vide">—</span>
                  )}
                  {journee.depose && (
                    <div className="fiche__note">
                      <b>{t('dillendapp.depose', { heure: journee.depose.heure })}</b>
                    </div>
                  )}
                  {journee.recuperation && (
                    <div className="fiche__note">
                      <b>{t('dillendapp.recuperation', { heure: journee.recuperation.heure })}</b>
                    </div>
                  )}
                  {journee.manquants.includes('retour-soir') && (
                    <div className="fiche__note">{t('manquants.retour-soir')}</div>
                  )}
                </td>
              </tr>
            )
          })}
        </tbody>
      </table>
      )}

      <footer className="fiche__pied">
        <p>
          <strong>{t('avertissement.independance')}</strong> {t('avertissement.priorite')}
        </p>
        <p>
          {t('plan.anneeScolaire', { annee: plan.anneesCouvertes.join(' · ') })} ·{' '}
          {plan.source.url} ·{' '}
          {t('impression.genereLe', { date: new Date().toLocaleDateString(langue) })}
        </p>
      </footer>
    </article>
  )
}
