import { useEffect, useRef } from 'react'
import { useT } from '../i18n'
import { useFoyer } from '../etat'
import { isoDate } from '../lib/calendrier'
import { retraitsEnAttente } from '../lib/notifications'
import { rangerLangue, retardsActifs, synchroniserRetards, retraitEnAttente } from '../lib/retards-appareil'

/**
 * Une synchronisation par ouverture ; la langue suit ensuite, sans réseau. Une
 * application restée en mémoire ne se recharge pas : y revenir un autre jour compte
 * comme une ouverture, sans quoi la liste expirerait malgré un usage quotidien.
 */
export function SynchroRetards() {
  const { langue } = useT()
  const { foyer } = useFoyer()
  const faiteLe = useRef('')
  const aRetenter = useRef(false)

  useEffect(() => {
    const synchroniser = () => {
      faiteLe.current = isoDate(new Date())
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
    const siNouveauJour = () => {
      if (document.visibilityState !== 'visible') return
      if (faiteLe.current !== isoDate(new Date())) synchroniser()
    }
    // Une tentative par retour du réseau, et seulement s'il reste quelque chose à défaire.
    const auReseau = () => {
      if (aRetenter.current || retraitsEnAttente().length || retraitEnAttente()) synchroniser()
    }
    siNouveauJour()
    document.addEventListener('visibilitychange', siNouveauJour)
    window.addEventListener('online', auReseau)
    return () => {
      document.removeEventListener('visibilitychange', siNouveauJour)
      window.removeEventListener('online', auReseau)
    }
  }, [foyer, langue])

  useEffect(() => {
    if (retardsActifs()) void rangerLangue(langue)
  }, [langue])

  return null
}
