/**
 * L'arrêt propre, borné : Docker tue le processus dix secondes après `SIGTERM`.
 */

export const DELAI_ARRET_MS = 8_000

export interface Etapes {
  /** Résolue quand le serveur HTTP ne sert plus aucune requête. */
  fermerServeur: () => Promise<void>
  viderEnvois: () => Promise<void>
  fermerBase: () => Promise<void>
}

/**
 * Dans cet ordre : une requête encore servie peut mettre un envoi en file, et un envoi lit la
 * base.
 */
export async function arreterProprement(
  etapes: Etapes,
  echeance: Promise<void> = new Promise((r) => setTimeout(r, DELAI_ARRET_MS).unref()),
): Promise<void> {
  const fini = (async () => {
    await etapes.fermerServeur()
    await etapes.viderEnvois()
    await etapes.fermerBase()
    return true
  })()
  if (!(await Promise.race([fini, echeance.then(() => false)]))) {
    console.log('arrêt : délai dépassé, envois non terminés.')
  }
}
