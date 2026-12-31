import { useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { useSearchParams } from 'react-router-dom'

export interface Onglet {
  cle: string
  libelle: string
  contenu: ReactNode
  /** Reste monté, caché, une fois visité : pour un panneau où l'on saisit. */
  garder?: boolean
}

/**
 * Onglets, au motif ARIA complet.
 *
 * L'onglet actif vit dans la query string, pas dans un `useState` : `/admin` bloque le
 * rechargement automatique pendant une saisie, et un rechargement qui ramènerait
 * l'agent communal sur le premier onglet lui ferait perdre le fil de ce qu'il éditait.
 * C'est aussi ce qui permet d'envoyer un lien direct vers un onglet précis.
 *
 * Un onglet inactif n'est pas monté, sauf s'il demande à être gardé après sa première
 * visite : démonter un éditeur jetterait sa saisie sans le dire. Les autres se
 * remontent, et relisent donc leurs données à chaque retour.
 */
export function Onglets({
  onglets,
  param = 'onglet',
}: {
  onglets: Onglet[]
  /** Nom du paramètre d'URL qui porte l'onglet actif. */
  param?: string
}) {
  const [parametres, setParametres] = useSearchParams()
  const boutons = useRef<(HTMLButtonElement | null)[]>([])

  const demande = parametres.get(param)
  const actif = Math.max(
    0,
    onglets.findIndex((o) => o.cle === demande),
  )

  const cleActive = onglets[actif].cle
  const [visites, setVisites] = useState<ReadonlySet<string>>(() => new Set([cleActive]))
  if (!visites.has(cleActive)) setVisites(new Set(visites).add(cleActive))

  const aller = (i: number) => {
    const suivants = new URLSearchParams(parametres)
    suivants.set(param, onglets[i].cle)
    setParametres(suivants, { replace: true })
  }

  // Flèches gauche/droite, avec bouclage : c'est ce qu'attend quiconque navigue au
  // clavier dans une barre d'onglets.
  const auClavier = (e: React.KeyboardEvent, i: number) => {
    const pas = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0
    if (!pas) return
    e.preventDefault()
    const cible = (i + pas + onglets.length) % onglets.length
    aller(cible)
    boutons.current[cible]?.focus()
  }

  return (
    <div className="pile">
      <div className="segments segments--onglets" role="tablist">
        {onglets.map((o, i) => (
          <button
            key={o.cle}
            ref={(el) => {
              boutons.current[i] = el
            }}
            type="button"
            role="tab"
            id={`onglet-${o.cle}`}
            aria-selected={i === actif}
            aria-controls={`panneau-${o.cle}`}
            // Un seul onglet dans l'ordre de tabulation : la barre entière se parcourt
            // ensuite aux flèches, pas à coups de Tab.
            tabIndex={i === actif ? 0 : -1}
            onClick={() => aller(i)}
            onKeyDown={(e) => auClavier(e, i)}
          >
            {o.libelle}
          </button>
        ))}
      </div>

      {onglets.map(
        (o, i) =>
          (i === actif || (o.garder && visites.has(o.cle))) && (
            <div
              key={o.cle}
              role="tabpanel"
              id={`panneau-${o.cle}`}
              aria-labelledby={`onglet-${o.cle}`}
              tabIndex={0}
              hidden={i !== actif}
            >
              {o.contenu}
            </div>
          ),
      )}
    </div>
  )
}
