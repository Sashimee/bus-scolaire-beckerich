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
- **Vague 0 faite sauf T03** : T01 + T02 (#40), T10 (#41), T04 (#44) dans `dev`.
  Réserve du banc #40 : continuité des foyers sous le *nouveau* bundle à rejouer sans
  `setFixedTime` au banc de T14/T15.
- **Vague 1** : T11 (#47 → 92f25fa) et T13 (#46 → 9820c6c) fusionnées, #26 #28 closes.
  **T12 fusionnée le 2026-12-22 : PR #50 → 559da68**, #27 #43 closes. Les deux portes
  sont passées au tour 6. Décisions de l'agent (à revoir par Alex) dans les commentaires
  de #50 : marche vers l'école bornée à 10 min et seulement sous le plan du campus, avis
  `changement-campus` du 2026-12-21 au 2027-01-31 avec jours par trajet partiel, heures
  SEA hors bornes signalées sans réécriture. Suites : #56 (avis : stabilité, ordre,
  tests ; avant T15), #54 (ajustement SEA silencieux au changement de cycle), #55 (perf).
- **Fusionnées le 2026-12-22** : #58 (#51) → 31c8704, #60 (#42) → a7a9006, #59 (#56)
  → 89bb8ed, #62 (#61, `remplacerPlanDu` vérifié sous verrou) → 6c2431b, #66 (#49, agenda
  Google et `.ics` coupés au changement de plan, identifiants stables, événements périmés
  retirés) → 305d55d, #68 (#63, jour d'école du campus = jour de cours) → 19d3692.
  Suites : #65 (éditeur, publication concurrente), #69 (suites de #66).
- **En cours (2 agents)** : PR #67 (#52, plan du jour vivant à minuit) — porte
  auditeur-moteur PASSÉE au 2e tour, dernier test demandé (`FournisseurFoyer` à minuit,
  `Semaine` sur la date du foyer) avant fusion ; T03 (#23, developpeur-serveur) —
  scripts de sauvegarde et restauration, service dans `compose.deploiement.yaml`,
  restauration éprouvée en local, côté dépôt seulement.
- **Next** : fusionner #67, fermer #52 → message « ready for T14 bench » à l'Orchestrator
  (créneau quand la charge 1 min < 8) → T14 (#29, banc : continuité des foyers sans
  `setFixedTime`, fiche A4 à 3 enfants, minuit, avis du campus, page Agenda ; répondre
  « slot free » à la fin) → T15 (#30, **en production le 2026-12-30 au plus tard**).
  #48 (termes pt), #54, #55 : après T15.
- Repli décidé par l'agent (sur #30) : si R82 n'est pas faite le 2026-12-30, T15 part
  avec la suppression d'événements Google désactivée (écritures seules).
- Travail lourd (banc navigateur, grosses suites) : créneau demandé à l'Orchestrator,
  répondre « slot free » à la fin.

## State

- `main` = 672ca25, `dev` = 19d3692. PR ouverte : #67. Issues ouvertes avant T15 : #52,
  #23 (T03), #29 (T14), #30 (T15).
- Mise en production (`dev → main`) : seulement par T15 et T25, après la porte
  `gardien-mise-en-production`. Les migrations de prod et tout courriel attendent Alex.
- Tableau de bord : https://claude.ai/artifact/ThVm33xiQp9XWYmX9FVxLs — rafraîchir :
  `python3 donnees.py <dépôt> out "<phase>" "<maintenant>" <tâches-agents>` (script hors
  dépôt, scratchpad de session `tableau/`), téléverser les 4 JSON (`asset: true`), puis
  mettre à jour `datasets/<id>.source.url` + `updated` par ArtifactData.
- Les agents de `.claude/agents/` sont chargés comme types (banc-navigateur,
  releveur-brochure, developpeur-interface, …).

## Blockers

- Waiting on Alex: R82 — vérifier la synchronisation Google Agenda avec un vrai compte
  (recette de 10 min dans `docs/plan.md`) avant T15 ; elle supprime des événements dans
  l'agenda des familles.
- Waiting on Alex: activer la sauvegarde de la base en production et y éprouver une
  restauration (#23 ; la liste sera dans `docs/deploiement.md` une fois la PR fusionnée).
- Les heures intermédiaires de l'aller bus 3 ne sont pas publiées : incertitude déclarée,
  à confirmer auprès de la commune.

## Files

- `docs/vagues-2027.json`, `docs/plan.md` (fin), `src/data/plan-2025-2026.json`,
  `src/data/ecoles.json`, `src/data/arrets.json`, `src/lib/plan.ts`,
  `serveur/src/migrations/`, `.github/workflows/deploy.yml`.
