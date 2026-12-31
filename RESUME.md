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

- **T15 EN PRODUCTION le 2026-12-29 : `main` 211abcc (PR #104)**, demandée par Alex. Site
  constaté : version, santé, 7 foyers fictifs à deux dates (détail sur #30). Sauvegarde
  préalable non faite, par décision d'Alex (#23 ouverte). Retrait Google coupé
  (`RETRAIT_GOOGLE_ACTIF`, #102) tant que R82 n'est pas vérifiée.
- Dokploy : le compose de `bus-app` est saisi à la main (`sourceType: raw`). Un
  redéploiement n'y ajoute pas `bus-sauvegarde` : **aucune sauvegarde quotidienne ne tourne**.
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
- **Fusionnées ensuite (2026-12-22)** : #67 (#52, plan du jour vivant à minuit) → eae23f0,
  #72 (#71, une ligne d'avis par foyer, fiche A4 sur une page) → 455adcf, #73 (portée
  Google dite en entier) → 572e3be, #75 (#74) → 1837f8c, #76 (#54, avis d'heure SEA
  ajustée) → 340f732, #78 (#65 m1+m2, tests de publication concurrente) → 031ab57, #79
  (#55) → cddea8c, #81 (#80, précision d'arrêt redite) → d69a467.
- **T20 (#31) fait le 2026-12-22 : PR #82 → 1bc0e04** — décisions des retards signalés
  dans `docs/plan.md` (« Campus 2027 et retards signalés »), portes gardien-vie-privee et
  gardien-donnees-familles passées en deux tours chacune. T21 et suivantes attendent T15
  en production. #31 close.
- **Fusionnées ensuite (2026-12-22)** : #85 (#83, « Tout effacer » résilie aussi
  l'abonnement push, borne de 8 s) → 3c279d3, #86 (#69 points 1 et 3) → 536fbc2, #87 (#19,
  lb « Zäiten ») → 3679065, #88 (#20, pt « um dos pais », « maison relais ») → 1c11236,
  #89 (#48, pt « município ») → 63f345d. #69 point 2 attend R82. R85 : libellés lb/pt de
  l'effacement à relire par un locuteur.
- **T14 (#29) fait** : banc 5 PASS + 1 FAIL (#71, corrigé par #72), créneau rendu.
- **Portes T15 sur `dev` 4385ab0 (2026-12-23)** : gardien-vie-privee PASS (#85 `POST
  /desabonner` revu), gardien-donnees-familles PASS (point 5 : dispositif accepté,
  exécution en prod à Alex). Répétition de gardien-mise-en-production : aucune migration
  depuis `main`, aucune variable nouvelle, CI verte ; elle a demandé le dump manuel avant
  fusion (le service `bus-sauvegarde` n'existe qu'après), la recette de retour arrière et
  R86 (`nodemailer` 9 → 10) — tout est dans `docs/deploiement.md`, recette du dump éprouvée
  en local contre le schéma réel (#96 → ed60d1f).
- **Banc T15 fait le 2026-12-23 sur ed60d1f : PASS aux 5 points** (continuité des 11 foyers
  sans `setFixedTime`, mise à jour par le service worker à chaud et à froid, A4 sur une
  page, écrans #76/#81/#85, réseau). Détail sur #30. Constats : #98 (plan dit périmé
  pendant Noël, corrigé #99 → f2a9406, après le banc) et #97 (« Tout effacer » garde
  `theme`, après T15). **Côté agent, T15 est prêt** : reste la PR `dev → main` et la porte
  finale, après les étapes d'Alex ci-dessous.
- **T03 (#23) fusionné le 2026-12-23 : PR #92 → 1863ea6.** Scripts `scripts/sauvegarde-base.sh`,
  `restauration-base.sh`, `sauvegarde-planifiee.sh`, service `bus-sauvegarde` dans
  `compose.deploiement.yaml`, recette dans `docs/deploiement.md`. Portes : auditeur-serveur
  PASS (tour 2), gardien-vie-privee PASS (tour 3). Décisions de l'agent sur #92 : purge à
  13 jours (passage quotidien → aucune copie au-delà de 14 j), CI en client 18 contre
  serveur 17. Non éprouvé : saut du dump au démarrage, purge dans le conteneur, montage
  Dokploy, couple 17/17 en prod. #93 → #95 (4385ab0), close au passage vers `main`. #23 reste
  ouverte pour les étapes de prod.
- **T21 (#32) fusionnée le 2026-12-29 : PR #109 → f3ca295** (migration 006, dans `dev`
  seulement). Portes : auditeur-serveur PASS et gardien-vie-privee PASS (tour 2),
  gardien-donnees-familles PASS (tour 1) ; correction finale cb9b1f2 non relue par elles.
  Serveur 252/252 sur PostgreSQL réel. Suite : #110. #97 fait (#106), #30 close.
- **T22 (#33) fusionnée le 2026-12-31 : PR #112 → 8910bdb** (`dev` seulement). Portes PASS :
  gardien-vie-privee et gardien-jetons (768de3c), gardien-donnees-familles (8db8343),
  verificateur-i18n et banc-navigateur, 9 parcours sur 9 (616eab8). Le correctif de #114,
  arrivé après, n'a été relu que par le banc et les tests. Application 922/922.
- **#114** : une inscription refusée s'affichait « activées ». Corrigé dans `dev`, **présent
  en production** jusqu'à T25 ; l'issue reste ouverte jusque-là.
- **#65 m3 fusionné le 2026-12-31 : PR #116 → 5bb3f77**, #65 close. auditeur-serveur PASS.
  Serveur à déployer avant le client. Suites : #118 à #121.
- **T23 (#34) fusionnée le 2026-12-31 : PR #117 → e479b4c** (`dev` seulement). Portes PASS :
  gardien-vie-privee (bbf4093), gardien-donnees-familles (894802f), banc 6/6 (e74c2a4, #116
  compris). verificateur-i18n : un mot refusé sur 894802f, retiré, non relu. Suites : #124
  (avant T25), #125.
- **#123 et #124 corrigées le 2026-12-31 : PR #127 → 402149b** (`dev` seulement, #123
  **encore présent en production** ; issues ouvertes jusqu'à T25). Un abonnement push
  remplacé ou perdu est réinscrit ou signalé à l'ouverture ; renvoi après 7 jours. Portes
  PASS : gardien-vie-privee (88fdfea), gardien-donnees-familles (752b901) ; dernière
  retouche c5a52f2 (clé d'essai) non relue par elles. Application 1074/1074.
- **T24 (#35) faite le 2026-12-31 sur 56d3984** : PASS, un défaut mineur corrigé par la PR
  de cette note. Chromium et faux distributeur : aucun vrai service de push éprouvé.
- **Suites closes le 2026-12-31** (`dev` seulement) : #120, #125 et #121 points 1 à 4 (PR
  #130) ; #110, #118, #119 (PR #132, auditeur-serveur PASS sur 211444e) ; #131 (PR #134).
  Écran de `/edition` non rejoué dans un navigateur depuis : carte des arrêts après un
  aller-retour entre onglets, messages sur écran étroit, 429 contre un vrai serveur.
- **#122 (PR #135) et #133 (PR #136) corrigées le 2026-12-31** (`dev` seulement). #135 :
  gardien-donnees-familles PASS (fd4d53c), rejeu automatique ajouté après non relu par elle.
  #136 : auditeur-serveur PASS (c45d9f4), durcissement ajouté après non relu par lui ;
  serveur 300/300. Ni l'une ni l'autre vue dans un navigateur. #121 close.
- **#137 corrigée** (PR #138, `dev` seulement) : corps trop gros 413,
  illisible 400 ; un corps refusé n'efface plus les crédits ; `%` dans un courriel.
  Côté client, ces refus restent « La publication a échoué. Réessayez ».
- **#139, #140** corrigées (PR #141, `dev` seulement) : menu vu sous Chromium, cinq langues, 320 à 390 px, aucun mot coupé ; texte très agrandi : mots coupés dans leur case, sans chevauchement. Banc du 2026-12-31 PASS sur 39170bb : #135, `/edition` avec vrai 429, 360 px, #136 ; push et permission simulés.
- **Next** : Schoulbus #62 (boucle
  en pause, attend Alex), #63 (T26, à publier avec T25), #69 point 2 (avec R82). T25 (#36) attend Alex, T30 (#37) attend T25.
- Travail lourd (banc navigateur, grosses suites) : créneau demandé à l'Orchestrator,
  répondre « slot free » à la fin.

## State

- `main` = 211abcc, `dev` = 90c8b58 (#141). Recette et retour arrière de T25 : `docs/deploiement.md` (images `sha-211abcc`). Retour arrière de la version en ligne (T15) : images `sha-672ca25`.
  Issues ouvertes : #23, #36, #37, #69, #102, #114, #123, #124.
- Mise en production (`dev → main`) : seulement par T15 et T25, après la porte
  `gardien-mise-en-production`. Les migrations de prod et tout courriel attendent Alex.
- Tableau de bord : https://claude.ai/artifact/ThVm33xiQp9XWYmX9FVxLs — rafraîchir :
  dans `~/.local/share/schoulbus-tableau/`, `python3 donnees.py <dépôt> out "<phase>"
  "<maintenant>" <tâches-agents>`, téléverser les 4 JSON (`upload_asset`), puis mettre à
  jour `datasets/<id>.source.url` + `updated` (`db_write`).
- Les agents de `.claude/agents/` sont chargés comme types (banc-navigateur,
  releveur-brochure, developpeur-interface, …).

## Blockers

- Waiting on Alex: R82 — vérifier la synchronisation Google Agenda avec un vrai compte
  (recette de 10 min dans `docs/plan.md`), pour réactiver le retrait (#102).
- Waiting on Alex: sauvegarde de prod (#23, recette dans `docs/deploiement.md`) —
  dump manuel et restauration éprouvée depuis `bus-postgres` (pas la pile orpheline, R50),
  puis ajouter `bus-sauvegarde` au compose saisi dans Dokploy, le redéployer, constater la première copie, vérifier le montage `./scripts`
  sous Dokploy, éprouver une restauration dans une base jetable (à supprimer le jour
  même), mettre en place la copie hors VPS chiffrée par `age`, lancer la copie
  `avant-deploiement` avant chaque déploiement.
- Waiting on Alex: un vrai courriel « mot de passe oublié » vers un compte de test (R86,
  `nodemailer` 10).
- Waiting on Alex (avant T25) : réserve 9 de `docs/plan.md` — constater sur la VPS que
  ni Traefik, ni PostgreSQL (`log_statement = none`), ni la rotation des journaux Docker
  du conteneur API ne gardent les corps ou adresses des requêtes `/retards`.
- Waiting on Alex (avant T25) : accepter que la liste de bus d'un abonnement laisse
  deviner qu'un foyer a des enfants scolarisés et, pour certains bus, son village
  (décidé par l'agent, R84).
- Waiting on Alex (avant T25) : nommer ou non le responsable des données sur la page
  Limites (aujourd'hui « un parent, à titre privé »), base légale et droits des personnes.
- Les heures intermédiaires de l'aller bus 3 ne sont pas publiées : incertitude déclarée,
  à confirmer auprès de la commune.

## Files

- `docs/vagues-2027.json`, `docs/plan.md` (fin), `src/data/plan-2025-2026.json`,
  `src/data/ecoles.json`, `src/data/arrets.json`, `src/lib/plan.ts`,
  `serveur/src/migrations/`, `.github/workflows/deploy.yml`.
