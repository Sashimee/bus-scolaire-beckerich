/**
 * La lecture des retards signalés. La même pour tous les foyers, sans paramètre ni
 * condition : filtrer chez le serveur lui dirait les bus du foyer.
 */
import { useCallback, useEffect, useState } from 'react'
import { URL_API } from './config'
import { lireSignalements, type Signalement } from './lib/retards'

const INTERVALLE_MS = 60_000

export function useSignalements() {
  const [signalements, setSignalements] = useState<Signalement[]>([])
  const [indisponible, setIndisponible] = useState(false)

  const rafraichir = useCallback(async () => {
    if (!URL_API) return
    let lus: Signalement[] | null = null
    try {
      const rep = await fetch(`${URL_API}/retards`, { cache: 'no-store' })
      if (rep.ok) lus = lireSignalements(await rep.json())
    } catch {
      lus = null
    }
    setSignalements(lus ?? [])
    setIndisponible(lus === null)
  }, [])

  useEffect(() => {
    const siVisible = () => {
      if (document.visibilityState === 'visible') void rafraichir()
    }
    void rafraichir()
    const minuterie = setInterval(siVisible, INTERVALLE_MS)
    document.addEventListener('visibilitychange', siVisible)
    return () => {
      clearInterval(minuterie)
      document.removeEventListener('visibilitychange', siVisible)
    }
  }, [rafraichir])

  return { signalements, indisponible, rafraichir }
}
