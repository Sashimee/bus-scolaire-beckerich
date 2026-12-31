import { useState } from 'react'
import { Link } from 'react-router-dom'
import { useT } from '../i18n'
import { Onglets } from '../composants/Onglets'
import { EditeurCredits } from '../composants/EditeurCredits'
import { EditeurArrets } from '../composants/EditeurArrets'
import { EditeurPerturbations } from '../composants/EditeurPerturbations'
import { EditeurHoraires } from '../composants/EditeurHoraires'
import { EditeurTraductions } from '../composants/EditeurTraductions'
import { JournalEdition } from '../composants/JournalEdition'
import { MesureEdition } from '../composants/MesureEdition'
import { AbonnesEdition } from '../composants/AbonnesEdition'
import { RetardsEdition } from '../composants/RetardsEdition'
import {
  chargerSession,
  comptesConfigures,
  lireCreditsEnLigne,
  publierCredits,
} from '../lib/comptes'
import { publierTraductions } from '../lib/edition'

/**
 * Édition gardée par CAPACITÉ. Un seul espace, un seul compte : crédits, corrections
 * d'arrêts, perturbations, horaires et traductions y vivent en onglets, chacun visible
 * seulement à qui porte la capacité correspondante — et le serveur la revérifie de toute
 * façon à chaque requête. C'est ici que se sont repliés l'ancien `/admin` (jeton GitHub)
 * ET les espaces `/commune` et `/traductions` (code personnel) : plus qu'une porte.
 */
export function Edition() {
  const { t, surcouche } = useT()
  const [session] = useState(chargerSession)
  const [creditsModifies, setCreditsModifies] = useState(false)

  if (!comptesConfigures()) {
    return (
      <div className="pile">
        <h2>{t('edition.titre')}</h2>
        <div className="encart encart--attention">{t('comptes.nonConfigure')}</div>
      </div>
    )
  }

  if (!session) {
    return (
      <div className="pile">
        <h2>{t('edition.titre')}</h2>
        <div className="encart encart--attention">
          {t('comptes.erreur.session-expiree', {})}
        </div>
        <Link to="/connexion" className="bouton">
          {t('comptes.allerConnexion')}
        </Link>
      </div>
    )
  }

  const onglets = []
  if (session.capacites.includes('perturbations')) {
    onglets.push({
      cle: 'perturbations',
      libelle: t('comptes.capacite.perturbations'),
      contenu: <EditeurPerturbations session={session} />,
      garder: true,
    })
    onglets.push({
      cle: 'retards',
      libelle: t('retardsCommune.titre'),
      contenu: <RetardsEdition session={session} />,
    })
  }
  if (session.capacites.includes('horaires')) {
    onglets.push({
      cle: 'horaires',
      libelle: t('comptes.capacite.horaires'),
      contenu: <EditeurHoraires session={session} />,
      garder: true,
    })
  }
  if (session.capacites.includes('traductions')) {
    onglets.push({
      cle: 'traductions',
      libelle: t('comptes.capacite.traductions'),
      garder: true,
      contenu: (
        <EditeurTraductions
          surcouche={surcouche}
          publier={(langue, modifications) => publierTraductions(session, langue, modifications)}
        />
      ),
    })
  }
  if (session.capacites.includes('credits')) {
    onglets.push({
      cle: 'credits',
      libelle: t('comptes.capacite.credits'),
      // La publication des crédits écrase sans contrôle de version : une liste intacte se
      // relit au retour, au lieu de garder un état dépassé.
      garder: creditsModifies,
      contenu: (
        <EditeurCredits
          onModifie={setCreditsModifies}
          charger={lireCreditsEnLigne}
          publier={(credits) => publierCredits(session, credits)}
        />
      ),
    })
  }
  if (session.capacites.includes('arrets')) {
    onglets.push({
      cle: 'arrets',
      libelle: t('comptes.capacite.arrets'),
      contenu: <EditeurArrets session={session} />,
      garder: true,
    })
  }
  // Le journal est ouvert à TOUTE session, sans capacité — voir qui a publié quoi (et ce
  // que les rappels ont envoyé, lot 26) n'est pas un droit d'édition. Toujours en dernier.
  onglets.push({
    cle: 'journal',
    libelle: t('commune.journal'),
    contenu: <JournalEdition session={session} />,
  })
  // La fréquentation, ouverte à toute session comme le journal (lots 27-28).
  onglets.push({
    cle: 'mesure',
    libelle: t('mesure.titre'),
    contenu: <MesureEdition session={session} />,
  })
  // Les appareils inscrits aux notifications, ouverts à toute session pour la même raison : le
  // chiffre vivait en base sans être lisible ailleurs qu'en ouvrant `psql` sur la
  // production.
  onglets.push({
    cle: 'abonnes',
    libelle: t('abonnes.titre'),
    contenu: <AbonnesEdition session={session} />,
  })

  return (
    <div className="pile pile--large">
      <header className="pile pile--serre">
        <h2>{t('edition.titre')}</h2>
        <Link to="/connexion" className="bouton bouton--discret">
          {t('comptes.titre')}
        </Link>
      </header>

      <Onglets onglets={onglets} />
    </div>
  )
}
