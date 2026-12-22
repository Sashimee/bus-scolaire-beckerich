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
- **Fusionnées le 2026-12-22** : #58 (#51, plan du serveur choisi par date) → 31c8704,
  #60 (#42, perturbation à arrêt inconnu) → a7a9006, #59 (#56, avis du campus stable)
  → 89bb8ed. Suites : #61 (éditeur : 409 sans issue), #63 (tests et sens de
  `jourDEcoleDuCampus`).
- **En cours (2 agents)** : PR #62 (#61, developpeur-serveur) — porte auditeur-serveur
  en ÉCHEC sur une confirmation périmée (`remplacerPlanDu` vérifié atomiquement), en
  correction ; #49 (developpeur-interface, agenda Google et `.ics` coupés au changement
  de plan, identifiants stables).
- **À solder avant T15** (liste sur #30) : #62/#61, #49, #52 (onglet ouvert à minuit garde
  l'ancien plan), #63. #48 (termes pt) : basse priorité.
- Next : porte et fusion de #62 ; #49 → portes (gardien-donnees-familles, auditeur-moteur) ;
  #52 ; #63 ; T03 (#23) ; T14 (#29, banc — créneau Orchestrator ; réserve : fiche du foyer
  sur une page A4 avec 3 enfants) ; T15 (#30, **en production le 2026-12-30 au plus tard**).
- Travail lourd (banc navigateur, grosses suites) : créneau demandé à l'Orchestrator,
  répondre « slot free » à la fin.

## State

- `main` = 672ca25, `dev` = 89bb8ed. PR ouvertes : #62. Issues ouvertes avant T15 : #49 #52 #61 #63.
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
