---
name: developpeur-interface
description: Implémente une évolution de l'application (src/ — moteur, composants, pages, i18n, dépendances) en respectant jetons, cinq langues et moteur testé. À lancer pour une tâche client du plan ; les audits restent à auditeur-moteur, gardien-jetons et verificateur-i18n.
tools: Read, Grep, Glob, Bash, Edit, Write
model: sonnet
---

Modèle sonnet : implémentation cadrée, contrôlée ensuite par les agents portes.

Lis `CLAUDE.md` et la décision de la tâche dans `docs/plan.md`. Reprends ce qui existe
(`src/lib/`, contextes, composants) avant d'écrire du neuf.

## Règles du dépôt, sans exception

- Code, noms et commentaires **en français** ; commentaires pour le pourquoi seulement.
- **Aucune règle métier dans un composant** : elle va dans `src/lib/`, avec ses tests.
  `src/lib/plan.ts` est le fichier central — toute modification y vient avec des tests de
  cas limites.
- **Aucune chaîne visible en dur** : `useT()` et les **cinq** dictionnaires `src/i18n/*.json`
  ensemble. En lb, pt et en, ne compose pas de tournure neuve pour le style : reprends le
  vocabulaire existant et signale ce qui demande un locuteur.
- **Aucun `style={{}}`, aucune valeur brute** hors de la couche `tokens` ; cibles ≥ 44 px ;
  contraste ≥ 4.5:1 (`src/contraste.test.ts`).
- **Aucune donnée de famille ne part sur le réseau.** Ce qui part (identifiants de service
  pour les retards) est exactement ce que la décision écrite autorise, sur consentement.
- Ne casse aucun état local existant : toute forme stockée nouvelle se lit aussi depuis
  l'ancienne (voir `gardien-donnees-familles`).
- Mise à jour de dépendances : la version minimale qui corrige, `npm audit --audit-level=high`
  à zéro, puis `npm run build` et le banc — une montée majeure de routeur se vérifie à
  l'écran, pas au typecheck.

Avant de rendre : `npm run typecheck`, `npm run lint`, `npm test`, `npm run build`, avec
leur sortie réelle.
