import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { useT } from '../i18n'
import { useFoyer } from '../etat'
import { estAppareilIOS } from '../installation-contexte'
import { DemoAgenda } from '../composants/installation/DemoAgenda'
import { TelechargementIcs } from '../composants/TelechargementIcs'
import { evenementsEnfant } from '../lib/agenda'
import {
  chargerJeton,
  demarrerConnexion,
  googleConfigure,
  jetonValide,
  oublierJeton,
  synchroniserEnfant,
  terminerConnexion,
} from '../lib/agenda/google'
import { nomArretParId } from '../lib/affichage'
import type { ContexteEnfant } from '../lib/plan'

type Plateforme = 'ios' | 'android' | 'google' | 'outlook'

const PLATEFORMES: Plateforme[] = ['ios', 'android', 'google', 'outlook']

/** Devine la plateforme la plus probable, sans masquer les autres. */
function detecter(): Plateforme {
  if (estAppareilIOS()) return 'ios'
  if (/Android/.test(navigator.userAgent)) return 'android'
  return 'google'
}

/**
 * Ce qu'il faut faire du fichier une fois téléchargé.
 *
 * Un `.ics` téléchargé ne sert à rien tant qu'il n'est pas importé, et chaque
 * plateforme s'y prend autrement. Sans cette page, le bouton « Télécharger pour mon
 * agenda » produisait un fichier que beaucoup de parents ne retrouvaient jamais.
 */
function Procedure({ cle, principal }: { cle: Plateforme; principal: boolean }) {
  const { t, tListe } = useT()
  return (
    <div className={principal ? 'carte carte--accent pile' : 'pile'}>
      <h3 className="titre-carte">{t(`agenda.${cle}`)}</h3>
      <DemoAgenda plateforme={cle} />
      <ol className="pile pile--serre liste-puces">
        {tListe(`agenda.${cle}Etapes`).map((etape) => (
          <li key={etape}>{etape}</li>
        ))}
      </ol>
    </div>
  )
}

/**
 * Écriture directe dans Google Agenda.
 *
 * N'apparaît que si un ID client est configuré à la construction. Le flux reste dans
 * l'onglet, et la portée demandée ne donne accès qu'aux agendas créés par cette
 * application : l'agenda personnel du parent reste hors d'atteinte.
 */
/**
 * Ce qui s'affiche pour chaque panne : un titre, et une explication quand la cause est
 * connue. Le motif brut renvoyé par Google ne s'affiche qu'à défaut — il est en anglais
 * et écrit pour un développeur, il ne vaut que là où nous n'avons rien de mieux à dire.
 */
const PANNES = {
  portee: { titre: 'agenda.googlePorteeTitre', texte: 'agenda.googlePorteeAbsente' },
  session: { titre: 'agenda.googleSessionTitre', texte: 'agenda.googleSessionExpiree' },
  connexion: { titre: 'agenda.googleConnexionEchec', texte: null },
  synchronisation: { titre: 'agenda.googleEcritureEchec', texte: null },
} as const

function BlocGoogle() {
  const { t } = useT()
  const { foyer, contextes } = useFoyer()
  const [jeton, setJeton] = useState<string | null>(chargerJeton)
  const [occupe, setOccupe] = useState(false)
  const [resultat, setResultat] = useState<string | null>(null)
  /**
   * Les rendez-vous que Google a refusés un par un.
   *
   * `synchroniserEnfant` les comptait déjà ; la page ne lisait que `ecrits`. Un
   * événement rejeté pour lui-même — corps refusé, quota — se soldait donc par un
   * compte rendu qui n'en disait rien : sans conséquence tant que rien n'échoue,
   * trompeur le jour où quelque chose échoue.
   */
  const [echecs, setEchecs] = useState(0)
  /** Les enfants dont l'agenda a été écrit mais pas nettoyé : Google a refusé le listage. */
  const [nettoyagesEchoues, setNettoyagesEchoues] = useState<string[]>([])
  /**
   * Ce qui a échoué : la connexion, ou l'écriture dans l'agenda.
   *
   * Les deux allumaient le même drapeau. Une synchronisation refusée s'annonçait donc
   * comme un échec de connexion, et sans le moindre détail — alors que Google dit
   * précisément ce qui bloque.
   */
  const [erreur, setErreur] = useState<'connexion' | 'synchronisation' | 'session' | null>(null)

  // Le retour de Google porte un code dans l'URL : on l'échange puis on l'efface. Sans
  // code, il reste peut-être une session à reprendre — c'est le cas courant, celui du
  // parent qui rouvre l'application le lendemain.
  useEffect(() => {
    let annule = false
    const reprendre = async () => {
      try {
        if (await terminerConnexion()) {
          if (!annule) setJeton(chargerJeton())
          return
        }
      } catch (e) {
        // Sans cela, un échange refusé renvoyait sur le bouton de connexion sans un
        // mot : le parent recliquait indéfiniment sans savoir ce qui n'allait pas.
        if (annule) return
        setErreur('connexion')
        setResultat(e instanceof Error ? e.message : null)
        return
      }

      try {
        const j = await jetonValide()
        if (j && !annule) setJeton(j)
      } catch {
        // `session-finie` : l'accès a été retiré depuis le compte Google. Le dire ici
        // évite au parent de découvrir en cliquant que sa connexion n'existe plus.
        if (!annule) setErreur('session')
      }
    }
    void reprendre()
    return () => {
      annule = true
    }
  }, [])

  const tous = foyer.enfants
    .map((e) => contextes.get(e.id))
    .filter((c): c is ContexteEnfant => c !== null && c !== undefined)

  const synchroniser = async () => {
    if (!jeton) return
    setOccupe(true)
    setErreur(null)
    setResultat(null)
    setEchecs(0)
    setNettoyagesEchoues([])
    try {
      const options = {
        libelleTrajet: (trajet: { type: string }) => t(`trajets.${trajet.type}`),
        nomArret: (idArret: string) => nomArretParId(idArret, t),
        libelleRecuperation: t('dillendapp.aRecuperer'),
        libelleDepose: t('dillendapp.aDeposer'),
      }
      // Le jeton d'accès ne vit qu'une heure. Un onglet ouvert depuis le matin, ou une
      // application rouverte, en tient un périmé : on le renouvelle sans rien demander
      // plutôt que d'aller échouer en 401 au milieu de l'écriture.
      const actif = (await jetonValide()) ?? jeton
      let total = 0
      let refuses = 0
      let retires = 0
      let enfantsEcrits = 0
      const sansNettoyage: string[] = []
      const idsConnus = foyer.enfants.map((e) => e.id)
      // Tous les enfants, même sans bus aujourd'hui : celui dont les trajets disparaissent
      // au plan du campus doit voir ses anciens rendez-vous retirés, pas oubliés.
      for (const ctx of tous) {
        const r = await synchroniserEnfant(
          actif,
          ctx.enfant,
          evenementsEnfant(ctx, options),
          idsConnus,
        )
        total += r.ecrits
        refuses += r.echecs
        retires += r.supprimes
        if (r.ecrits > 0) enfantsEcrits++
        if (r.nettoyageEchoue) sansNettoyage.push(ctx.enfant.prenom)
      }
      const compteRendu = [
        total > 0 || retires === 0
          ? t('agenda.googleFait', { nombre: total, enfants: enfantsEcrits })
          : null,
        retires > 0 ? t('agenda.googleSupprimes', { nombre: retires }) : null,
      ]
      setResultat(compteRendu.filter(Boolean).join(' '))
      setEchecs(refuses)
      setNettoyagesEchoues(sansNettoyage)
    } catch (e) {
      // On ne jette le jeton que s'il est VRAIMENT refusé. Le jeter à la moindre
      // erreur ramenait le bouton « Connecter » après une portée manquante ou une API
      // non activée, ce qui laissait croire à un problème de connexion — et faisait
      // recommencer une autorisation qui n'y changeait rien.
      const finie = e instanceof Error && e.message === 'session-finie'
      if (finie || (e as { statut?: number })?.statut === 401) {
        // Le jeton est mort : expiré, ou révoqué depuis le compte Google — ce qui
        // arrive justement en suivant la consigne « retirez l'accès, puis
        // reconnectez-vous » avec l'onglet resté ouvert. L'écran annonçait pourtant
        // « vous restez connecté » au-dessus d'un bouton « Connecter mon compte », et
        // recopiait le charabia de Google. Ici la cause est connue : autant la dire.
        oublierJeton()
        setJeton(null)
        setErreur('session')
        setResultat(null)
      } else {
        setErreur('synchronisation')
        setResultat(e instanceof Error ? e.message : null)
      }
    } finally {
      setOccupe(false)
    }
  }

  // La portée manquante se signale par le motif de l'erreur, non par son origine : elle
  // se découvre aussi bien au retour de Google qu'à la première écriture.
  const panne = resultat === 'portee-absente' ? 'portee' : (erreur ?? 'synchronisation')

  return (
    <section className="carte pile pile--serre">
      <h3 className="titre-carte">{t('agenda.googleTitre')}</h3>
      <p className="champ__aide">{t('agenda.googleAide')}</p>
      <p className="champ__aide">{t('agenda.googlePortee')}</p>

      {/* `resultat` porte soit un compte rendu de synchronisation, soit — en cas
          d'échec — le motif renvoyé par Google. Les deux ne se lisent pas pareil. */}
      {erreur && (
        <div className="encart encart--alerte">
          <div className="encart__titre">{t(PANNES[panne].titre)}</div>
          {PANNES[panne].texte ? (
            <p>{t(PANNES[panne].texte)}</p>
          ) : (
            resultat && (
              <p className="champ__aide">
                <code>{resultat}</code>
              </p>
            )
          )}
        </div>
      )}
      {!erreur && resultat && <div className="encart encart--info">{resultat}</div>}

      {/* Une synchronisation à moitié passée n'est pas une réussite : elle se dit à
          part, et sur le ton de l'avertissement. */}
      {!erreur && nettoyagesEchoues.length > 0 && (
        <div className="encart encart--attention">
          <p>{t('agenda.googleNettoyageEchec', { prenoms: nettoyagesEchoues.join(', ') })}</p>
        </div>
      )}
      {!erreur && echecs > 0 && (
        <div className="encart encart--attention">
          <div className="encart__titre">{t('agenda.googleEchecsTitre')}</div>
          <p>{t('agenda.googleEchecs', { nombre: echecs })}</p>
        </div>
      )}

      {jeton ? (
        <>
          <button
            type="button"
            className="bouton bouton--primaire"
            disabled={occupe || tous.length === 0}
            onClick={() => void synchroniser()}
          >
            {occupe ? t('commun.chargement') : t('agenda.googleSynchroniser')}
          </button>
          <button
            type="button"
            className="bouton bouton--discret"
            onClick={() => {
              oublierJeton()
              setJeton(null)
            }}
          >
            {t('agenda.googleDeconnexion')}
          </button>
        </>
      ) : (
        <button
          type="button"
          className="bouton bouton--primaire"
          onClick={() => void demarrerConnexion()}
        >
          {t('agenda.googleConnexion')}
        </button>
      )}
    </section>
  )
}

export function Agenda() {
  const { t } = useT()
  const [plateforme] = useState(detecter)
  const autres = PLATEFORMES.filter((p) => p !== plateforme)

  return (
    <div className="pile pile--large">
      <header className="pile pile--serre">
        <h2>{t('agenda.titre')}</h2>
        <p>{t('agenda.intro')}</p>
      </header>

      <section className="carte pile pile--serre">
        <h3 className="titre-carte">{t('agenda.pourquoiTitre')}</h3>
        <ul className="liste-puces pile pile--serre">
          <li>{t('agenda.atoutVacances')}</li>
          <li>{t('agenda.atoutRappel')}</li>
          <li>{t('agenda.atoutSupprimer')}</li>
        </ul>
        <p className="champ__aide">{t('agenda.remarqueMiseAJour')}</p>
      </section>

      {/*
          Les deux voies, de la plus directe à la plus manuelle.

          Google arrivait APRÈS la marche à suivre d'import d'un fichier .ics — des
          instructions qui ne le concernent en rien, puisqu'il n'y a aucun fichier à
          importer. Un parent qui voulait Google devait donc traverser une procédure
          sans rapport pour découvrir qu'elle ne s'appliquait pas à lui.
      */}
      {googleConfigure() && <BlocGoogle />}

      <section className="pile pile--serre">
        {/* « Ou importer… » ne veut rien dire s'il n'y a pas de premier choix
            au-dessus : sans Google configuré, cette voie est la seule. */}
        <h3 className="titre-carte">
          {t(googleConfigure() ? 'agenda.icsTitre' : 'agenda.icsTitreSeul')}
        </h3>
        <p className="champ__aide">{t('agenda.icsIntro')}</p>

        {/* Le fichier d'abord, la marche à suivre ensuite : les étapes ci-dessous
            parlent d'un fichier téléchargé, il faut donc pouvoir l'avoir sous la main
            avant de les lire. */}
        <TelechargementIcs />

        <span className="etiquette">{t('installer.detecte')}</span>
        <Procedure cle={plateforme} principal />
      </section>

      <details className="repli carte">
        <summary>{t('installer.autres')}</summary>
        <div className="pile pile--large">
          {autres.map((p) => (
            <Procedure key={p} cle={p} principal={false} />
          ))}
        </div>
      </details>

      <Link to="/reglages" className="bouton bouton--discret">
        {t('nav.reglages')}
      </Link>
    </div>
  )
}
