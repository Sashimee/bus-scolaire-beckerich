# RESUME — bus-scolaire-beckerich

## Goal

Demande d'Alex du 2026-12-21 : (1) adapter l'application à la brochure communale
« D'Suebelmouk spezial 2026|2027 » (`docs/sources/suebelmouk-spezial-2026-2027.pdf`) —
nouveau campus au 4 janvier 2027, nouveaux itinéraires et horaires, nouveau règlement ;
(2) un parent qui attend le bus signale « X minutes de retard », les autres parents du même
trajet reçoivent une notification. **L'application est en production : rien n'y part sans
vérification, aucune famille ne doit pouvoir perdre ses données.**

Plan en données : `docs/vagues-2027.json` (une tâche = une issue). Décisions et motifs :
`docs/plan.md`, section « Campus 2027 et retards signalés ». Agents : `.claude/agents/`.

## Status

- Fait (2026-12-21) : vérification complète de `origin/main` 672ca25 (489/489 app,
  166/166 serveur sur PostgreSQL réel) ; plan, 20 issues, six agents. Échec connu :
  `npm audit --audit-level=high` (#22).
- **/loop autonome lancé le 2026-12-22** (Orchestrator) : décisions tranchées par l'agent,
  notées « decided-by-agent, Alex may revise » dans l'issue ou la PR ; au plus 2 agents ;
  travail lourd seulement quand la charge ≤ 12.
- **Vague 0 presque faite (2026-12-22)** : T01 + T02 (#40 → 8e292f9), T10 (#41 → f9d6241),
  T04 (#44 → fce66a6) fusionnées dans `dev`, issues #21 #22 #24 #25 closes à la main
  (`Closes` ne joue que sur `main`). Portes : auditeur-serveur PASS (mineurs corrigés),
  banc-navigateur PASS partiel — **réserve** : la continuité des foyers sous le *nouveau*
  bundle n'est pas prouvée (horloge figée du banc) → à rejouer sans `setFixedTime` au banc
  de T15. Ce que T12 doit protéger : commentaire sur #27.
- Trouvailles à solder **avant T15** : #42 (perturbation → arrêt inconnu → page blanche),
  #43 (cache d'horaires ancien masque le plan 2027).
- Next : T11 (#26, releveur-brochure) et T13 (#28, developpeur-interface) — débloquées ;
  T03 (#23, sauvegarde — accès prod) ; puis T12 → T14 → T15 (**en production le
  2026-12-30 au plus tard**, rentrée le 2027-01-04).
- Travail lourd (banc navigateur, grosses suites) : créneau demandé à l'Orchestrator,
  répondre « slot free » à la fin.

## State

- `main` = 672ca25, `dev` = fce66a6. Aucune PR ouverte.
- Mise en production (`dev → main`) : seulement par T15 et T25, après la porte
  `gardien-mise-en-production`. Les migrations de prod et tout courriel attendent Alex.
- Tableau de bord : https://claude.ai/artifact/ThVm33xiQp9XWYmX9FVxLs — rafraîchir :
  `python3 donnees.py <dépôt> out "<phase>" "<maintenant>" <tâches-agents>` (script hors
  dépôt, scratchpad de session `tableau/`), téléverser les 4 JSON (`asset: true`), puis
  mettre à jour `datasets/<id>.source.url` + `updated` par ArtifactData.
- Les agents de `.claude/agents/` sont chargés comme types (banc-navigateur,
  releveur-brochure, developpeur-interface, …).

## Blockers

- Waiting on Alex: accès à la VPS ou au conteneur `bus-postgres` de production pour la
  sauvegarde (#23) si le jeton Dokploy ne suffit pas.
- Les heures intermédiaires de l'aller bus 3 ne sont pas publiées : incertitude déclarée,
  à confirmer auprès de la commune.

## Files

- `docs/vagues-2027.json`, `docs/plan.md` (fin), `src/data/plan-2025-2026.json`,
  `src/data/ecoles.json`, `src/data/arrets.json`, `src/lib/plan.ts`,
  `serveur/src/migrations/`, `.github/workflows/deploy.yml`.
