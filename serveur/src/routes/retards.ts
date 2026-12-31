/**
 * Les retards signalés par les parents : écriture, lecture publique, retrait par la commune.
 *
 * L'identité d'un parent est son endpoint push, comme pour `/essai`. Aucune réponse ne dit
 * pourquoi un signalement n'a pas compté : sans cela, un endpoint qui fuite permettrait de
 * lire la liste de bus d'un foyer, service par service.
 */
import type { Context, Hono } from 'hono'
import { corpsJson, ipDeLaRequete, reseauDeLIp } from '../http.ts'
import { empreinte, empreinteSecrete } from '../crypto.ts'
import { momentLocal } from '../rappels.js'
import { enArrierePlan, envoyerRetard, heureLocale } from '../envois-retards.ts'
import { serviceSignalable } from '../service-retard.ts'
import { baseConfiguree } from '../stockage/client.ts'
import { debitDepasse } from '../stockage/debit.ts'
import { journaliser } from '../stockage/journal.ts'
import {
  annulerSignalement,
  enregistrerVoix,
  lireInscrit,
  signalementsActifs,
  signalementsGardes,
} from '../stockage/retards.ts'
import { exigerCapacite } from './comptes.ts'

const MINUTES = [5, 10, 15, 20, 30]
const SERVICE = /^[\w-]{1,64}$/

const PAR_IP_MAX = 20
const PAR_IP_FENETRE_S = 3600
const PAR_JOUR_MAX = 6
const PAR_SERVICE_MAX = 3

const aLaMinute = (d: Date) => new Date(Math.floor(d.getTime() / 60_000) * 60_000)

const tropDeSignalements = (c: Context) => c.json({ erreur: 'trop-de-signalements' }, 429)

async function signaler(c: Context, maintenant: Date) {
  // Sans secret, l'empreinte d'IP se retrouverait en parcourant l'espace IPv4 : on refuse.
  const secret = process.env.SECRET_SESSION
  if (!secret || !baseConfiguree()) return c.json({ erreur: 'retards-non-configures' }, 503)
  const { iso: jour, minutes: depuisMinuit } = momentLocal(maintenant)

  // L'adresse d'abord : des endpoints inventés rempliraient sinon `debit` sans borne.
  const ip = reseauDeLIp(ipDeLaRequete(c.req.raw.headers))
  const cleIp = await empreinteSecrete(secret, `retard:${ip}${jour}`)
  if (await debitDepasse(cleIp, PAR_IP_MAX, PAR_IP_FENETRE_S)) return tropDeSignalements(c)

  let corps: { endpoint?: unknown; service?: unknown; minutes?: unknown } | null
  try {
    corps = await corpsJson(c, 4 * 1024)
  } catch (e) {
    return c.json({ erreur: String((e as Error).message) }, 400)
  }
  const { endpoint, service, minutes } = corps ?? {}
  if (
    typeof endpoint !== 'string' ||
    !endpoint ||
    typeof service !== 'string' ||
    !SERVICE.test(service) ||
    !MINUTES.includes(minutes as number)
  ) {
    return c.json({ erreur: 'charge-invalide' }, 400)
  }

  // Comptés que l'abonnement existe ou non, pour que le 429 ne dise rien non plus.
  const hash = await empreinte(endpoint)
  const jusquaMinuit = (24 * 60 - depuisMinuit) * 60
  if (await debitDepasse(`retard-jour:${hash}`, PAR_JOUR_MAX, jusquaMinuit)) {
    return tropDeSignalements(c)
  }
  if (await debitDepasse(`retard-service:${service}:${hash}`, PAR_SERVICE_MAX, jusquaMinuit)) {
    return tropDeSignalements(c)
  }

  enArrierePlan(service, () =>
    compter({ hash, service, minutes: minutes as number, jour, maintenant }),
  )
  return c.json({ recu: true }, 202)
}

/** La voix compte si l'abonnement est inscrit sur le bus d'un service signalable. */
async function compter(v: {
  hash: string
  service: string
  minutes: number
  jour: string
  maintenant: Date
}): Promise<void> {
  const { hash, service, minutes, jour, maintenant } = v
  const inscrit = await lireInscrit(hash)
  const ouvert = await serviceSignalable(service, maintenant)
  if (!inscrit || !ouvert || !inscrit.bus.includes(ouvert.bus)) return

  const aNotifier = await enregistrerVoix({
    service,
    jour,
    minutes,
    hash,
    bus: ouvert.bus,
    abonneDepuis: inscrit.creeLe,
    maintenant,
    expireLe: ouvert.expireLe,
  })
  if (!aNotifier) return
  envoyerRetard({
    service,
    jour,
    minutes,
    a: maintenant,
    ttlS: Math.floor((ouvert.expireLe.getTime() - maintenant.getTime()) / 1000),
    retrait: false,
  })
}

/**
 * La même réponse pour tous, sans paramètre : filtrer côté serveur lui dirait les bus du
 * foyer. Ni nombre de voix ni seconde : dans un hameau, ils désigneraient un parent.
 */
async function lire(c: Context, maintenant: Date) {
  if (!baseConfiguree()) return c.json({ erreur: 'retards-non-configures' }, 503)
  const actifs = await signalementsActifs(momentLocal(maintenant).iso, maintenant)
  c.header('Cache-Control', 'no-store')
  return c.json({
    retards: actifs.map((s) => ({
      service: s.service,
      minutes: s.minutes,
      plusieurs: s.voix > 1,
      a: heureLocale(s.mis_a_jour_le),
      statut: s.annule_le ? 'annule' : 'actif',
      expire_le: s.expire_le.toISOString(),
    })),
  })
}

async function listerPourLaCommune(c: Context, maintenant: Date) {
  const r = await exigerCapacite(c, 'perturbations')
  if ('refus' in r) return r.refus
  const gardes = await signalementsGardes(maintenant)
  return c.json({
    retards: gardes.map(({ voix, ...s }) => ({
      ...s,
      // Comme pour le public : un nombre exact désignerait un parent dans un hameau.
      plusieurs: voix > 1,
      // À la minute, comme pour le public : la seconde désignerait un parent.
      signale_le: aLaMinute(s.signale_le),
      mis_a_jour_le: aLaMinute(s.mis_a_jour_le),
      statut: s.annule_le ? 'annule' : s.expire_le > maintenant ? 'actif' : 'termine',
    })),
  })
}

/**
 * Retrait d'un signalement du jour. La réponse ne compte pas les envois : ce serait le
 * nombre exact des inscrits d'un bus.
 */
async function retirer(c: Context, maintenant: Date) {
  const r = await exigerCapacite(c, 'perturbations')
  if ('refus' in r) return r.refus
  const service = c.req.param('service') ?? ''
  if (!SERVICE.test(service)) return c.json({ erreur: 'service-invalide' }, 400)

  const jour = momentLocal(maintenant).iso
  const retire = await annulerSignalement(service, jour, maintenant, r.compte.nom)
  if (!retire) return c.json({ erreur: 'retard-inconnu-ou-termine' }, 404)

  if (retire.notifications > 0) {
    envoyerRetard({
      service,
      jour,
      minutes: retire.minutes,
      a: retire.mis_a_jour_le,
      ttlS: Math.floor((retire.expire_le.getTime() - maintenant.getTime()) / 1000),
      retrait: true,
    })
  }
  // Après la mise en file : un journal en panne ne doit pas faire perdre la correction.
  await journaliser(r.compte, 'retard-annule', `${service} ${jour}`)
  return c.json({ ok: true })
}

export function monterRetards(app: Hono, horloge: () => Date): void {
  app.post('/retards', (c) => signaler(c, horloge()))
  app.get('/retards', (c) => lire(c, horloge()))
  app.get('/edition/retards', (c) => listerPourLaCommune(c, horloge()))
  app.delete('/edition/retards/:service', (c) => retirer(c, horloge()))
}
