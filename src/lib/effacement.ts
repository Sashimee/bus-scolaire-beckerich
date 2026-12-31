import { DELAI_RESILIATION_TOTAL_MS, reessayerRetraitsNonNotes, retraitsNonNotes } from './notifications'
import { toutEffacer } from './stockage'

/** L'appelant recharge ensuite : un essai qui ne revient pas ne doit pas l'en empêcher. */
async function borner(essai: Promise<unknown>): Promise<void> {
  let minuteur: ReturnType<typeof setTimeout> | undefined
  const echeance = new Promise((resoudre) => {
    minuteur = setTimeout(resoudre, DELAI_RESILIATION_TOTAL_MS)
  })
  await Promise.race([essai, echeance])
  clearTimeout(minuteur)
}

/**
 * « Tout effacer », puis, si une suppression n'a pu ni aboutir ni être notée, redemander
 * tant que le parent le veut : après le rechargement, il serait trop tard.
 */
export async function effacerPuisInsister(demander: () => boolean): Promise<void> {
  await toutEffacer()
  while (retraitsNonNotes() && demander()) await borner(reessayerRetraitsNonNotes())
}
