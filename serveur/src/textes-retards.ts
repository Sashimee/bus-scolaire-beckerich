/**
 * Le texte des notifications de retard, dans les cinq langues : le serveur ignore celle de
 * l'appareil, qui choisit à la réception.
 *
 * TODO(T22): lb et pt sont à relire par un locuteur.
 */
import fr from '../../src/i18n/fr.json'
import de from '../../src/i18n/de.json'
import lb from '../../src/i18n/lb.json'
import pt from '../../src/i18n/pt.json'
import en from '../../src/i18n/en.json'
import type { Periode } from '../../src/lib/types.ts'

interface Gabarit {
  periodes: { matin: string; midi: string; apresMidi: string; soir: string }
  titre: (course: string, minutes: number) => string
  corps: (heure: string) => string
  titreRetrait: (bus: string, periode: string) => string
  corpsRetrait: string
}

const GABARITS: Record<'fr' | 'de' | 'lb' | 'pt' | 'en', Gabarit> = {
  fr: {
    periodes: fr.plan,
    titre: (c, m) => `${c} : ${m === 30 ? '30 min ou plus' : `environ ${m} min`} de retard`,
    corps: (h) =>
      `Signalé par un parent à ${h}, non vérifié. Ce n'est pas une information du transporteur.`,
    titreRetrait: (b, p) => `Retard du Bus ${b}, ${p}`,
    corpsRetrait: 'Signalement retiré par la commune.',
  },
  de: {
    periodes: de.plan,
    titre: (c, m) => `${c}: ${m === 30 ? '30 Min. oder mehr' : `etwa ${m} Min.`} Verspätung`,
    corps: (h) =>
      `Von einem Elternteil um ${h} gemeldet, nicht überprüft. Keine Information des Busunternehmens.`,
    titreRetrait: (b, p) => `Verspätung von Bus ${b}, ${p}`,
    corpsRetrait: 'Meldung von der Gemeinde zurückgezogen.',
  },
  lb: {
    periodes: lb.plan,
    titre: (c, m) => `${c}: ${m === 30 ? '30 Min. oder méi' : `ongeféier ${m} Min.`} Verspéidung`,
    corps: (h) =>
      `Vun engem Elterendeel um ${h} gemellt, net iwwerpréift. Dat ass keng Informatioun vum Busbedreiwer.`,
    titreRetrait: (b, p) => `Verspéidung vum Bus ${b}, ${p}`,
    corpsRetrait: "D'Meldung gouf vun der Gemeng zeréckgezunn.",
  },
  pt: {
    periodes: pt.plan,
    titre: (c, m) => `${c}: ${m === 30 ? '30 min ou mais' : `cerca de ${m} min`} de atraso`,
    corps: (h) =>
      `Assinalado por um pai ou uma mãe às ${h}, não verificado. Não é uma informação da transportadora.`,
    titreRetrait: (b, p) => `Atraso do autocarro ${b}, ${p}`,
    corpsRetrait: 'Sinalização retirada pelo município.',
  },
  en: {
    periodes: en.plan,
    titre: (c, m) => `${c}: ${m === 30 ? '30 min or more' : `about ${m} min`} late`,
    corps: (h) => `Reported by a parent at ${h}, not verified. Not information from the operator.`,
    titreRetrait: (b, p) => `Bus ${b} delay, ${p}`,
    corpsRetrait: 'Report withdrawn by the municipality.',
  },
}

export interface Annonce {
  /** Le `nom` de la ligne dans le plan. */
  nom: string
  bus: string
  periode: Periode
  minutes: number
  heure: string
  retrait: boolean
}

export function textesRetard(a: Annonce): Record<string, { titre: string; corps: string }> {
  const cle = a.periode === 'apres-midi' ? 'apresMidi' : a.periode
  return Object.fromEntries(
    Object.entries(GABARITS).map(([langue, g]) => {
      const periode = g.periodes[cle].toLowerCase()
      return [
        langue,
        a.retrait
          ? { titre: g.titreRetrait(a.bus.replace('bus-', ''), periode), corps: g.corpsRetrait }
          : { titre: g.titre(`${a.nom}, ${periode}`, a.minutes), corps: g.corps(a.heure) },
      ]
    }),
  )
}
