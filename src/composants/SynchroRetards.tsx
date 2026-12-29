import { useEffect, useRef } from 'react'
import { useT } from '../i18n'
import { useFoyer } from '../etat'
import { isoDate } from '../lib/calendrier'
import { rangerLangue, retardsActifs, synchroniserRetards } from '../lib/retards-appareil'

/**
 * Une synchronisation par ouverture ; la langue suit ensuite, sans réseau. Une
 * application restée en mémoire ne se recharge pas : y revenir un autre jour compte
 * comme une ouverture, sans quoi la liste expirerait malgré un usage quotidien.
 */
export function SynchroRetards() {
  const { langue } = useT()
  const { foyer } = useFoyer()
  const faiteLe = useRef('')

  useEffect(() => {
    const synchroniser = () => {
      const jour = isoDate(new Date())
      if (document.visibilityState !== 'visible' || faiteLe.current === jour) return
      faiteLe.current = jour
      synchroniserRetards(foyer, langue).catch((erreur) =>
        console.error('Liste des retards non synchronisée', erreur),
      )
    }
    synchroniser()
    document.addEventListener('visibilitychange', synchroniser)
    return () => document.removeEventListener('visibilitychange', synchroniser)
  }, [foyer, langue])

  useEffect(() => {
    if (retardsActifs()) void rangerLangue(langue)
  }, [langue])

  return null
}
