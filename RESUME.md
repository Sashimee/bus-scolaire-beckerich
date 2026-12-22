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
- En cours (2026-12-22) : **PR #40** = lot T01 (#21, CI sur PR/dev) + T02 (#22,
  vulnérabilités ; nodemailer 10.6.7, audit 0 en local). PR #39 fermée, reprise dans #40.
  Avant fusion : CI verte, suites locales + banc navigateur quand la charge le permet.
- En cours : agent T10 (#25, relevé plan campus) sur `feat/25-plan-campus-2027`, agent
  T04 (#24, fixtures d'état familial) sur `test/24-fixtures-etat`, tous deux depuis
  `origin/dev`. Leurs PR s'ouvrent à leur retour.
- Next : T03 (#23, sauvegarde base — accès prod), T11 → T12 → T13 → T14 → T15 (**en
  production le 2026-12-30 au plus tard**, rentrée le 2027-01-04).

## State

- `main` = 672ca25, `dev` = 20552ba. Branches : `fix/22-vulnerabilites` (PR #40,
  contient `ci/21-controles-pr-dev`).
- Mise en production (`dev → main`) : seulement par T15 et T25, après la porte
  `gardien-mise-en-production`. Les migrations de prod et tout courriel attendent Alex.
- Les agents de `.claude/agents/` nouveaux (sur `dev`) ne sont pas encore chargés comme
  types : ils sont lancés en `general-purpose` avec leur fichier comme consigne.

## Blockers

- Waiting on Alex: accès à la VPS ou au conteneur `bus-postgres` de production pour la
  sauvegarde (#23) si le jeton Dokploy ne suffit pas.
- Les heures intermédiaires de l'aller bus 3 ne sont pas publiées : incertitude déclarée,
  à confirmer auprès de la commune.

## Files

- `docs/vagues-2027.json`, `docs/plan.md` (fin), `src/data/plan-2025-2026.json`,
  `src/data/ecoles.json`, `src/data/arrets.json`, `src/lib/plan.ts`,
  `serveur/src/migrations/`, `.github/workflows/deploy.yml`.
