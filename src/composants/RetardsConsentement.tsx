import { useEffect, useState, useSyncExternalStore } from 'react'
import { useT } from '../i18n'
import { useFoyer } from '../etat'
import { useDateDuJour } from '../horloge'
import { busCalcules, busProposes, choixDepuis, listeDesBus, planDeReference } from '../lib/retards'
import {
  abonnementAbsent,
  choixBus,
  consentir,
  eteindreRetards,
  retardsActifs,
  etatRetrait,
  suivreConsentement,
  type IssueEnvoi,
} from '../lib/retards-appareil'

const MESSAGES_RETRAIT = {
  abonnement: 'retards.desabonnementEnAttente',
  'ancien-abonnement': 'retards.ancienAbonnementEnAttente',
  liste: 'retards.retraitEnAttente',
  impossible: 'retards.retraitImpossible',
}

/**
 * Le consentement aux retards signalés : cocher l'interrupteur montre la liste, et seul
 * « Envoyer cette liste » fait sortir quelque chose de l'appareil.
 */
export function RetardsConsentement({ abonne }: { abonne: boolean }) {
  const { t, langue } = useT()
  const { foyer } = useFoyer()
  const date = useDateDuJour()
  const plan = planDeReference(date)
  const calcules = busCalcules(foyer, plan)
  // « Désactiver les notifications » l'éteint hors de ce composant.
  const actif = useSyncExternalStore(suivreConsentement, retardsActifs)
  const [ouvert, setOuvert] = useState(false)
  const [selection, setSelection] = useState<string[] | null>(null)
  const [occupe, setOccupe] = useState(false)
  const [issue, setIssue] = useState<IssueEnvoi | null>(null)
  const retrait = useSyncExternalStore(suivreConsentement, () => etatRetrait(new Date(), abonne))
  // `abonne` ne suffit pas : il est faux aussi quand le serveur est injoignable.
  const [absent, setAbsent] = useState(false)
  useEffect(() => {
    if (!actif || abonne) return
    let vivant = true
    void abonnementAbsent().then((v) => vivant && setAbsent(v))
    return () => {
      vivant = false
    }
  }, [actif, abonne])
  const perdu = actif && !abonne && absent
  // Des notifications réactivées périment ce qui a été dit de l'abonnement précédent.
  const [abonneVu, setAbonneVu] = useState(abonne)
  if (abonne !== abonneVu) {
    setAbonneVu(abonne)
    if (abonne) setIssue(null)
  }

  const proposes = busProposes(plan)
  const coches = selection ?? listeDesBus(calcules, choixBus(), plan)

  async function basculer(vers: boolean) {
    setIssue(null)
    if (vers) return setOuvert(true)
    setOuvert(false)
    setSelection(null)
    if (!actif) return
    const extinction = eteindreRetards()
    setOccupe(true)
    try {
      await extinction
    } finally {
      setOccupe(false)
    }
  }

  async function envoyer() {
    setOccupe(true)
    setIssue(null)
    try {
      const resultat = await consentir(coches, choixDepuis(coches, calcules), langue)
      setIssue(resultat)
      // Refusé : le panneau et la sélection restent, pour réessayer.
      if (resultat !== 'envoye') return
      setOuvert(false)
      setSelection(null)
    } catch (erreur) {
      console.error('Liste des retards non envoyée', erreur)
      setIssue('refuse')
    } finally {
      setOccupe(false)
    }
  }

  if (proposes.length === 0 && !actif && !retrait) return null

  // « Désactiver les notifications » vit hors de ce composant : ce qu'il a défait ne s'annonce plus.
  const annonce =
    issue === 'sans-abonnement' || (issue === 'envoye' ? actif : abonne) ? issue : null

  const message =
    annonce === 'envoye'
      ? `✓ ${t('retards.envoye')}`
      : annonce === 'refuse'
        ? t('retards.envoiEchec')
        : annonce === 'sans-abonnement'
          ? t('retards.envoiSansAbonnement')
          : perdu
            ? t('retards.abonnementPerdu')
            : retrait && !occupe
            ? t(MESSAGES_RETRAIT[retrait])
            : ''

  return (
    <div className="pile pile--serre">
      <label className="case">
        <input
          type="checkbox"
          checked={actif || (ouvert && abonne)}
          disabled={(!abonne && !actif) || occupe}
          onChange={(e) => void basculer(e.target.checked)}
        />
        <span>
          {t('retards.interrupteur')}
          {!abonne && !actif && !retrait && <span className="champ__aide">{t('retards.dabord')}</span>}
        </span>
      </label>

      <div
        className={
          annonce === 'refuse' || annonce === 'sans-abonnement' || perdu
            ? 'encart encart--attention'
            : 'champ__aide region-etat'
        }
        role="status"
      >
        {message}
      </div>

      {abonne && proposes.length > 0 && (actif || ouvert) && (
        <div className="pile pile--serre">
          <div className="encart encart--info">
            <p>{t('retards.cePart')}</p>
            <p>{t('retards.miseAJour')}</p>
            <p>{t('retards.laisseDeviner')}</p>
            <p>{t('retards.neParPas')}</p>
            <p>{t('retards.deuxSens')}</p>
            <p>{t('retards.signaler')}</p>
            <p className="texte-fort">{t('retards.rouvrir')}</p>
          </div>

          <fieldset className="pile pile--serre fieldset-nu">
            <legend className="texte-fort">{t('retards.listeTitre')}</legend>
            {proposes.map((b) => (
              <label className="case" key={b.id}>
                <input
                  type="checkbox"
                  checked={coches.includes(b.id)}
                  disabled={occupe}
                  onChange={(e) => {
                    setIssue(null)
                    setSelection(
                      e.target.checked ? [...coches, b.id] : coches.filter((x) => x !== b.id),
                    )
                  }}
                />
                <span>
                  {t('retards.bus', { numero: b.numero })}
                  <span className="champ__aide">{b.villages.join(', ')}</span>
                </span>
              </label>
            ))}
          </fieldset>

          <button
            type="button"
            className="bouton bouton--primaire"
            disabled={occupe || coches.length === 0}
            onClick={() => void envoyer()}
          >
            {occupe ? t('commun.chargement') : t('retards.envoyer')}
          </button>

          {!actif && <p className="champ__aide">{t('retards.pasEncore')}</p>}
        </div>
      )}
    </div>
  )
}
