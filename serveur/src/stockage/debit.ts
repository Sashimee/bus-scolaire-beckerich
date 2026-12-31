/**
 * Limitation des tentatives de connexion — la réserve R4, levée.
 *
 * Sur le clé-valeur, le compteur se lisait puis se réécrivait. Entre les deux, la
 * cohérence différée laissait passer quelques tentatives de plus que les cinq
 * annoncées : la limite était un ordre de grandeur, pas une règle.
 *
 * Ici tout tient dans un seul énoncé atomique. La fenêtre se referme d'elle-même :
 * si `fenetre_fin` est passée, le compteur repart à 1 au lieu de s'incrémenter — sans
 * quoi une adresse bloquée une fois le resterait pour toujours.
 */
import { base, type Sql } from './client.ts'
import { empreinte } from '../crypto.ts'

export const TENTATIVES_MAX = 5
export const FENETRE_DEBIT_S = 15 * 60

/**
 * Compte une tentative sous `cle` et dit si la fenêtre en a désormais plus que `max`.
 *
 * La clé est rangée TELLE QUELLE : c'est à l'appelant de la rendre opaque. Les compteurs
 * de retard doivent pouvoir s'effacer par suffixe au retrait, ce qu'un second hachage
 * interdirait.
 */
export async function debitDepasse(
  cle: string,
  max: number,
  fenetreS: number,
  db: Sql = base(),
): Promise<boolean> {
  const [ligne] = await db`
    insert into debit (ip_hash, compte, fenetre_fin)
    values (${cle}, 1, now() + make_interval(secs => ${fenetreS}))
    on conflict (ip_hash) do update set
      compte = case when debit.fenetre_fin <= now() then 1 else debit.compte + 1 end,
      fenetre_fin = case
        when debit.fenetre_fin <= now()
        then now() + make_interval(secs => ${fenetreS})
        else debit.fenetre_fin
      end
    returning compte
  `
  return Number(ligne.compte) > max
}

/** Les tentatives de connexion : cinq par quart d'heure et par adresse. */
export async function connexionBloquee(ip: string, db: Sql = base()): Promise<boolean> {
  return debitDepasse(await empreinte(ip), TENTATIVES_MAX, FENETRE_DEBIT_S, db)
}

/**
 * Publications par quart d'heure et par compte. L'éditeur envoie une requête par bouton
 * « Publier » (un plan entier, toute une langue, un arrêt) : une retouche de tous les arrêts
 * à la suite reste très en dessous, un script qui boucle non.
 */
export const PUBLICATIONS_MAX = 300

export async function publicationBloquee(courriel: string, db: Sql = base()): Promise<boolean> {
  const cle = `publication:${await empreinte(courriel)}`
  return debitDepasse(cle, PUBLICATIONS_MAX, FENETRE_DEBIT_S, db)
}

/** Une connexion réussie efface le compteur : c'est le comportement d'avant. */
export async function reussite(ip: string, db: Sql = base()): Promise<void> {
  await db`delete from debit where ip_hash = ${await empreinte(ip)}`
}

export async function balayerDebits(db: Sql = base()): Promise<number> {
  const efface = await db`delete from debit where fenetre_fin <= now()`
  return efface.count
}
