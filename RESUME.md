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

- Fait (2026-12-21) : vérification complète de `origin/main` 672ca25 — 489/489 tests app,
  166/166 serveur sur PostgreSQL 17 réel, typecheck, lint, builds verts ; production saine,
  plan servi = `embarque`. **Échec : `npm audit --audit-level=high` (#22), porte de la CI.**
- Fait : plan, 20 issues (#21–#37 ici, schoulbus#61–#63), six agents nouveaux.
- Next : vague 0 — #21 CI sur PR/dev, #22 vulnérabilités, #23 sauvegarde base, #24
  fixtures d'état familial, schoulbus#61 ; puis vague 1 (plan campus) **en production le
  2026-12-30 au plus tard** (rentrée le 2027-01-04).

## State

- Branche du plan : `docs/plan-campus-2027` (depuis `origin/dev` bc62b5d).
- `main` = 672ca25, `dev` = bc62b5d. PR ouvertes : aucune avant celle du plan.
- Mise en production (`dev → main`) : seulement par les tâches T15 et T25, après la porte
  `gardien-mise-en-production`.

## Blockers

- Waiting on Alex: accès à la VPS ou au conteneur `bus-postgres` de production pour la
  sauvegarde (#23) si le jeton Dokploy ne suffit pas.
- Les heures intermédiaires de l'aller bus 3 ne sont pas publiées : incertitude déclarée,
  à confirmer auprès de la commune.

## Files

- `docs/vagues-2027.json`, `docs/plan.md` (fin), `src/data/plan-2025-2026.json`,
  `src/data/ecoles.json`, `src/data/arrets.json`, `src/lib/plan.ts`,
  `serveur/src/migrations/`, `.github/workflows/deploy.yml`.
