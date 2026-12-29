/**
 * L'envoi d'un retard signalé, ou de son retrait.
 *
 * Il part en arrière-plan : attendre les services de push avant de répondre dirait, par la
 * seule durée, qu'un signalement a compté.
 *
 * Journal : une ligne par envoi, et rien qui rattache un appareil à un service.
 */
import { envoyer } from './envois.ts'
import { momentLocal } from './rappels.js'
import { textesRetard } from './textes-retards.ts'
import { trouverService } from './service-retard.ts'
import { destinataires } from './stockage/retards.ts'

const TTL_MIN_S = 5 * 60

export const heureLocale = (instant: Date) => {
  const { minutes } = momentLocal(instant)
  const deux = (n: number) => String(n).padStart(2, '0')
  return `${deux(Math.floor(minutes / 60))}:${deux(minutes % 60)}`
}

export interface EnvoiRetard {
  service: string
  jour: string
  minutes: number
  /** Le dernier signalement. */
  a: Date
  ttlS: number
  retrait: boolean
}

async function partir(e: EnvoiRetard): Promise<void> {
  const trouve = await trouverService(e.service, e.jour)
  if (!trouve) {
    console.log(`retard ${e.service} ${e.jour} : service absent du plan, aucun envoi`)
    return
  }
  const textes = textesRetard({
    nom: trouve.ligne.nom,
    bus: trouve.bus,
    periode: trouve.service.periode,
    minutes: e.minutes,
    heure: heureLocale(e.a),
    retrait: e.retrait,
  })
  // Le retrait va à tous les inscrits du bus : un confirmant a pu recevoir la première
  // notification avant de signaler à son tour.
  const liste = await destinataires(trouve.bus, e.service, e.jour, !e.retrait)
  const r = await envoyer(
    {
      // Même identifiant à chaque envoi : le téléphone remplace au lieu d'empiler.
      id: `retard-${e.service}-${e.jour}`,
      ...textes.fr,
      textes,
      retard: {
        service: e.service,
        jour: e.jour,
        minutes: e.minutes,
        a: heureLocale(e.a),
        annule: e.retrait,
      },
      gravite: 'attention',
      url: './',
    },
    liste,
    { retard: { ttl: Math.max(TTL_MIN_S, e.ttlS) } },
  )
  console.log(
    `retard ${e.service} ${e.jour} : ${e.minutes} min, ${r.envoyees} envois, ` +
      `${r.echecs} échecs, ${r.purgees} purgés`,
  )
}

const files = new Map<string, Promise<void>>()

/** En file par service et par jour : un retrait ne doit pas doubler l'annonce qu'il corrige. */
export function envoyerRetard(e: EnvoiRetard): void {
  const cle = `${e.service} ${e.jour}`
  const suite = (files.get(cle) ?? Promise.resolve())
    .then(() => partir(e))
    // Le nom de l'erreur seul : son message peut porter une URL de push.
    .catch((erreur) => console.log(`retard ${cle} : envoi impossible (${(erreur as Error).name})`))
    .finally(() => {
      if (files.get(cle) === suite) files.delete(cle)
    })
  files.set(cle, suite)
}

export async function attendreEnvoisRetards(): Promise<void> {
  await Promise.all(files.values())
}
