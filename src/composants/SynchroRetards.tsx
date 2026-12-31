import { useEffect, useRef, useSyncExternalStore } from 'react'
import { useT } from '../i18n'
import { useFoyer } from '../etat'
import { isoDate } from '../lib/calendrier'
import { retraitRetientRechargement, retraitsEnAttente, retraitsNonNotes } from '../lib/notifications'
import { useBlocageRechargement } from '../rechargement-contexte'
import {
  essaiPermis,
  rangerLangue,
  retardsActifs,
  synchroniserRetards,
  retraitEnAttente,
  suivreConsentement,
} from '../lib/retards-appareil'

/**
 * Une synchronisation par ouverture ; la langue suit ensuite, sans réseau. Une
 * application restée en mémoire ne se recharge pas : y revenir un autre jour compte
 * comme une ouverture, sans quoi la liste expirerait malgré un usage quotidien. Ce qui a
 * échoué s'y retente aussi, à intervalle borné.
 */
export function SynchroRetards() {
  const { langue } = useT()
  const { foyer } = useFoyer()
  const faiteLe = useRef('')
  const aRetenter = useRef(false)
  const essayeeA = useRef(0)
  // Ici et non dans les réglages : un rechargement ferait oublier la demande, gardée en
  // mémoire, quel que soit l'écran.
  useBlocageRechargement(
    useSyncExternalStore(suivreConsentement, retraitRetientRechargement),
    'retrait-non-note',
  )

  useEffect(() => {
    const synchroniser = () => {
      faiteLe.current = isoDate(new Date())
      essayeeA.current = Date.now()
      aRetenter.current = false
      synchroniserRetards(foyer, langue).then(
        (tout) => {
          aRetenter.current = !tout
        },
        (erreur) => {
          aRetenter.current = true
          console.error('Liste des retards non synchronisée', erreur)
        },
      )
    }
    const auPremierPlan = () => {
      if (document.visibilityState !== 'visible') return
      const nouveauJour = faiteLe.current !== isoDate(new Date())
      const reste = aRetenter.current || retraitsNonNotes()
      if (nouveauJour || (reste && essaiPermis(essayeeA.current, Date.now()))) {
        synchroniser()
      }
    }
    // Une tentative par retour du réseau, et seulement s'il reste quelque chose à défaire.
    const auReseau = () => {
      const attente = retraitsEnAttente().length || retraitsNonNotes() || retraitEnAttente()
      if (aRetenter.current || attente) synchroniser()
    }
    auPremierPlan()
    document.addEventListener('visibilitychange', auPremierPlan)
    window.addEventListener('online', auReseau)
    return () => {
      document.removeEventListener('visibilitychange', auPremierPlan)
      window.removeEventListener('online', auReseau)
    }
  }, [foyer, langue])

  useEffect(() => {
    if (retardsActifs()) void rangerLangue(langue)
  }, [langue])

  return null
}
