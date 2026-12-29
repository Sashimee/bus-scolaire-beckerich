/**
 * Adresses des foyers fictifs des fixtures.
 *
 * Toutes sortent du jeu BD-Adresses embarqué, avec le libellé que la recherche produit
 * depuis 8ce25ff (`numéro, rue`) : un foyer réel ne peut pas en avoir d'autre. Aucune
 * famille n'y habite pour les besoins des tests — ce sont des points sur une carte.
 */
import type { Adresse } from '../types'

/** À deux pas de l'arrêt `hovelange-op-der-halte`. */
export const AM_KIEM: Adresse = {
  libelle: '77, Am Kiem',
  localite: 'Hovelange',
  coord: [49.72478, 5.90038],
}

/** À l'adresse même de la maison relais, arrêt `beckerich-dillendapp`. */
export const DIKRECHERSTROOSS: Adresse = {
  libelle: '3A, Dikrecherstrooss',
  localite: 'Beckerich',
  coord: [49.73182, 5.88282],
}

/** À l'adresse même de l'école d'Oberpallen, arrêt `oberpallen-ecole`. */
export const KIERCHEWEE: Adresse = {
  libelle: '28, Kierchewee',
  localite: 'Oberpallen',
  coord: [49.73078, 5.84022],
}

export const ARELERSTROOSS: Adresse = {
  libelle: '16D, Arelerstrooss',
  localite: 'Noerdange',
  coord: [49.74158, 5.92163],
}

export const HAAPTSTROOSS: Adresse = {
  libelle: '74, Haaptstrooss',
  localite: 'Elvange',
  coord: [49.72436, 5.91736],
}

export const SELLERSTROOSS: Adresse = {
  libelle: '2, Sëllerstrooss',
  localite: 'Schweich',
  coord: [49.72093, 5.92177],
}

export const ADRESSES_EMBARQUEES = [
  AM_KIEM,
  DIKRECHERSTROOSS,
  KIERCHEWEE,
  ARELERSTROOSS,
  HAAPTSTROOSS,
  SELLERSTROOSS,
] as const

/**
 * Un arrêt choisi COMME adresse : depuis c2513d4, un parent dont la rue manque au jeu
 * d'adresses désigne l'arrêt, qui est alors enregistré sous son nom affiché et ses
 * coordonnées. C'est la seule trace d'un arrêt qu'un état local puisse porter — d'où
 * son intérêt le jour où cet arrêt disparaît du plan.
 */
export const ARRET_OP_DER_HALTE_COMME_ADRESSE: Adresse = {
  libelle: 'Hovelange · Op der Halte',
  localite: 'Hovelange',
  coord: [49.725, 5.900091],
}
