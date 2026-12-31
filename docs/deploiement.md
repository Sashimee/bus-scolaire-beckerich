# Déployer le serveur sur la VPS (Dokploy)

Ce document décrit **la mécanique Dokploy** : comment l'image arrive sur la VPS, quel
fichier Dokploy monte, et comment le domaine route vers le conteneur. Il complète
[ADMIN.md](../ADMIN.md), qui décrit ce qui se prépare *en dehors* de Dokploy — les clés
VAPID, l'application OAuth, la liste des variables du service et la reprise de l'ancien
état clé-valeur. Les deux se lisent ensemble ; celui-ci ne répète pas la table des
variables.

> **Le lot 22 puis le lot 23.** Le lot 22 a fait *répondre* le serveur sur
> `app.schoulbus.lu/api`, le site restant sur GitHub Pages. Le **lot 23** est la bascule
> d'origine : le site lui-même vit désormais sous la RACINE d'`app.schoulbus.lu`, à la
> même origine que l'API, servi par un conteneur `bus-site` (Caddy). Le CORS n'a plus
> d'objet et la CSP se resserre. Le déploiement GitHub Pages reste vivant en parallèle,
> comme filet de repli, jusqu'à ce que le DNS bascule et que le nouveau site soit
> vérifié.

## La chaîne, en une phrase

Un push sur `main` → la CI teste (l'application ET le serveur, ce dernier contre un vrai
PostgreSQL) → si c'est vert, elle **construit deux images et les pousse sur GHCR** →
Dokploy les tire et les fait tourner derrière Traefik. Ce qui sert les parents est donc,
à l'octet près, ce que les tests ont validé — jamais une seconde construction faite sur
une machine où personne ne regarde.

- Travaux de construction dans [`.github/workflows/deploy.yml`](../.github/workflows/deploy.yml) :
  `image-serveur` (dépend des tests `serveur`) et `image-site` (dépend des tests
  `controle`). Une image ne part jamais sans que ses tests soient passés.
- Images publiées : `ghcr.io/sashimee/bus-api` (le serveur) et `ghcr.io/sashimee/bus-site`
  (le site), chacune étiquetée `latest` et `sha-<commit>`.
- Fichier monté par Dokploy : [`compose.deploiement.yaml`](../compose.deploiement.yaml)
  — qui **tire** les images (`image:`) et ne les construit pas (`build:`), à la
  différence du `compose.yaml` local, réservé au développement et aux tests.

### Le routage : une origine, deux conteneurs

Traefik répartit `app.schoulbus.lu` par priorité, sans ambiguïté :

- `Host(app.schoulbus.lu) && PathPrefix(/api)` → `bus-api` (priorité 100) ;
- `Host(app.schoulbus.lu)` → `bus-site` (priorité 1), tout ce que `/api` ne capte pas.

Le site (`bus-site`) est **purement statique** : il ne touche ni la base ni aucun
secret, et ne tient que sur le réseau de Traefik. L'origine et le chemin de base y sont
figés au moment du build (Vite les inline dans le JavaScript) — c'est pourquoi
`Dockerfile.site` reçoit `BASE_PATH=/` et `VITE_URL_API=https://app.schoulbus.lu/api` en
`ARG`, et non en variables d'exécution : les poser dans le compose n'aurait aucun effet.

## Mise en place, une fois

1. **DNS.** Un enregistrement `A` (et `AAAA` s'il y a de l'IPv6) `app.schoulbus.lu` vers
   l'adresse de la VPS. Traefik obtient le certificat TLS tout seul au premier accès
   (`certresolver=letsencrypt` dans le compose) — il faut donc que le DNS résolve
   *avant* le premier déploiement, sinon l'émission du certificat échoue.

2. **L'image doit être lisible par la VPS.** Deux cas :
   - **Paquet GHCR public** — rien à faire, Dokploy tire sans authentification.
   - **Paquet privé** (le défaut d'un paquet neuf) — ajouter dans Dokploy un identifiant
     de registre : `ghcr.io`, un compte GitHub, et un jeton personnel avec le seul droit
     `read:packages`. Sans cela, le déploiement échoue sur un `denied` opaque.

3. **La base de données.** Le compose déclare un service `bus-postgres` avec un volume
   `postgres` persistant, **jamais exposé hors du réseau interne** (aucun `ports:`).
   Poser `POSTGRES_PASSWORD` (voir plus bas). Le schéma s'applique tout seul : le serveur
   joue ses migrations au démarrage, avant d'écouter.

4. **Créer l'application Compose dans Dokploy.** Type *Docker Compose*, source = ce
   dépôt, fichier `compose.deploiement.yaml`. Renseigner les variables d'environnement
   dans l'interface Dokploy — c'est là qu'elles vivent, **pas dans un `.env` du dépôt** :
   aucun secret n'entre dans le dépôt. La liste complète et le rôle de chacune sont dans
   [ADMIN.md § « Les variables du service `bus-api` »](../ADMIN.md). Le compose refuse de
   monter si une variable requise manque (`${… :?}`) — c'est voulu : mieux vaut un refus
   net qu'un serveur à demi configuré qui répond des erreurs illisibles.

   | Variable propre au déploiement | Valeur |
   | --- | --- |
   | `POSTGRES_PASSWORD` | un mot de passe fort, connu de Dokploy seul |
   | `IMAGE_SERVEUR` | facultatif ; épingle un condensat précis (`ghcr.io/sashimee/bus-api@sha256:…`) au lieu de `:latest`, pour qu'un redéploiement rejoue exactement la même image |

5. **Déployer, puis contrôler.**

   ```bash
   curl https://app.schoulbus.lu/api/sante
   ```

   `"base"`, `"push"` et `"comptes"` au vert (il n'y a plus de champ `"depot"` ni
   `"commune"` depuis le lot 25). Le détail de ce que chaque champ prouve est dans ADMIN.md.

6. **Reprendre les abonnés de l'ancien serveur.** L'étape la plus facile à oublier, et
   la plus lourde de conséquences : sans elle, tous les parents sont désabonnés en
   silence. La procédure (`exporter-kv.mjs` → `importer-kv.mjs`) reprend les abonnements
   et les états de rappel ; les anciens **codes d'agents ne sont plus repris** (les
   espaces à code personnel ont été retirés — recréer chaque agent en compte à capacités,
   voir ADMIN.md). Son seul vrai contrôle est qu'un **envoi d'essai atteigne un abonné
   repris**. Voir [ADMIN.md § « Reprendre l'état de l'ancien serveur »](../ADMIN.md).
   La base de production n'ayant pas de port exposé, l'import se lance depuis un conteneur
   *sur le réseau interne* (un terminal Dokploy sur le service, ou un conteneur jetable
   attaché au réseau `interne`), avec `DATABASE_URL` pointant sur `bus-postgres:5432`.

## Ce qui reste à éprouver sur le vrai serveur

Le paquet, l'image et le compose sont vérifiés en local (`docker build`, la pile montée,
`/api/sante` au vert, la sonde de l'image qui passe). Restent trois choses qu'aucun banc
local ne peut prouver, et qui se lèvent au premier déploiement réel :

- **R39 — la reprise clé-valeur → PostgreSQL.** N'a tourné que contre une base vide.
  Après l'import, vérifier qu'un **envoi d'essai atteint un abonné repris** (les codes
  d'agents, eux, ne sont plus repris — voir ci-dessus).
- **R40 — l'adresse du client derrière Traefik.** Le serveur lit `X-Forwarded-For` en
  partant de la fin, sur `NB_PROXYS_FIABLES` rangs (défaut 1). À vérifier par **deux
  connexions échouées depuis deux réseaux différents** (domicile et 4G) : la seconde ne
  doit pas hériter du compteur de la première. Si elle en hérite, la limitation de débit
  est devenue un seul seau global — cinq tentatives pour la planète — et il faut revoir
  `NB_PROXYS_FIABLES`.
- **R41 — la concurrence d'envoi sous charge.** Les notifications partent en boucle à
  vingt envois simultanés. Regarder le journal du conteneur au premier envoi réel de
  plus de cinquante abonnés : ce qui compte n'est pas la durée mais le nombre d'échecs.
  Un service de push qui répond `429` dit que la concurrence est trop haute.

## Relancer un déploiement

Un push sur `main` reconstruit tout. Pour ne redéployer que le serveur sans changer
l'image — après un simple changement de variable — le bouton de redéploiement de Dokploy
suffit. Pour forcer une nouvelle image sans nouveau commit : `Actions → Déploiement →
Run workflow`, puis redéployer côté Dokploy pour qu'il tire le `latest` fraîchement
poussé.

## Sauvegarde et restauration

T03 (#23). La base porte les abonnements push, les comptes de la commune, le journal et
les contenus publiés : une migration ratée les perdrait sans retour. Adresse, prénoms et
cycles n'y entrent jamais (ils vivent dans les navigateurs). Depuis la migration 006, elle
porte en revanche la liste des bus des appareils qui suivent les retards : elle laisse
deviner où habite un foyer, et une sauvegarde la contient.

### Ce qui est sauvegardé, et pour combien de temps

- **Contenu des tables sauvegardé** : tout, **sauf `ephemere` et `debit`**, dont seul le
  schéma est gardé (`--exclude-table-data`). Jetons de vérification et de réinitialisation,
  états de rappel, empreintes d'adresses IP : durée de vie de minutes à 30 jours, aucune
  valeur à restaurer, aucune raison de les copier. Après une restauration, les rappels
  repartent de zéro et les jetons en cours sont à redemander : c'est voulu.
- **Aucune sauvegarde ne vit plus de 14 jours.** Quotidiennes : 7 (plafond 14) ;
  hebdomadaires : 2 (plafond 2) ; avant déploiement : 5 (plafond 14). En plus du nombre, tout
  dump de plus de 13 jours est effacé (13 et non 14 : la purge ne tourne qu'au passage quotidien de 03:15, une copie faite à 10:00 vit donc jusqu'à un jour de plus que le seuil, soit 14 au plus). Les scripts refusent des réglages qui dépasseraient.
- Un dump contient quand même des données personnelles (courriels des agents, empreintes de
  mot de passe, endpoints push et liste des bus) : fichiers en `umask 077`, et jamais dans le dépôt.

### Ce que monte le compose

Le service `bus-sauvegarde` (`postgres:17`, même version majeure que `bus-postgres`) lance
`scripts/sauvegarde-planifiee.sh` : une sauvegarde au démarrage, puis une par jour à 03:15
UTC (`HEURE_SAUVEGARDE_UTC`). Il lit les variables **déjà** posées pour la base
(`POSTGRES_USER`, `POSTGRES_PASSWORD`, `POSTGRES_DB`) : aucun secret nouveau. Les dumps vont
dans le volume nommé `sauvegardes` (`quotidien/`, `hebdomadaire/`, `avant-deploiement/`).
Chaque dump est relu par `pg_restore --list` avant d'être gardé ; un échec sort en erreur,
n'efface rien et fait passer la sonde de santé du conteneur au rouge dans Dokploy au bout de
30 h sans sauvegarde quotidienne.

### Avant chaque déploiement du serveur

Sauvegarde manuelle, **moins d'une heure avant** de fusionner `dev → main` ou de redéployer
(règle du plan « Campus 2027 »). Depuis le terminal Dokploy du service `bus-sauvegarde`, ou
par SSH sur la VPS :

```bash
docker exec "$(docker ps -qf name=bus-sauvegarde)" /scripts/sauvegarde-base.sh avant-deploiement
```

Elle doit afficher `sauvegarde-base: OK — …/avant-deploiement/bus-<horodatage>.dump`. Pas
de OK, pas de déploiement. (Je n'ai pas pu vérifier que Dokploy offre un crochet de
pré-déploiement pour un service Compose : la commande manuelle est la seule voie décrite.)

### Première mise en production de la sauvegarde (T15) : dump manuel avant la fusion

Tant que `main` n'a pas reçu T15, le service `bus-sauvegarde` n'existe pas en production :
la commande ci-dessus ne peut donc pas servir à la sauvegarde qui précède la fusion de T15
elle-même. Cette fois-là seulement, le dump se fait depuis le conteneur `bus-postgres` de la
pile Dokploy, qui porte `pg_dump` 17.

**Ne pas viser la pile orpheline** `bus-beckerich-…` (R50 dans `docs/plan.md`) : un filtre
sur `bus-postgres` renvoie les deux conteneurs, et l'orpheline ne contient que l'état d'août.

```bash
C=$(docker ps --format '{{.Names}}' --filter name=bus-postgres | grep -v '^bus-beckerich-')
printf '%s\n' "$C"          # exactement UN nom, celui de la pile Dokploy ; sinon s'arrêter
umask 077
mkdir -p ~/sauvegardes-t15 && chmod 700 ~/sauvegardes-t15
F=~/sauvegardes-t15/bus-avant-t15-$(date -u +%Y%m%dT%H%M%SZ).dump
docker exec "$C" sh -c 'pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Fc \
  --exclude-table-data=ephemere --exclude-table-data=debit' > "$F"
test -s "$F" && docker exec -i "$C" pg_restore --list < "$F" | head -5
```

Puis la restauration éprouvée, dans une base jetable de la même instance, à comparer avec la
base vive et à supprimer le jour même :

```bash
docker exec "$C" sh -c 'createdb -U "$POSTGRES_USER" bus_restau_t15'
docker exec -i "$C" sh -c 'pg_restore -U "$POSTGRES_USER" -d bus_restau_t15 \
  --single-transaction --no-owner --exit-on-error' < "$F"
for B in bus_restau_t15 '"$POSTGRES_DB"'; do
  docker exec "$C" sh -c "psql -U \"\$POSTGRES_USER\" -d $B -Atc \"select
    (select count(*) from abonnement), (select count(*) from utilisateur),
    (select count(*) from perturbation), (select count(*) from document),
    (select count(*) from journal)\""
done
docker exec "$C" sh -c 'dropdb -U "$POSTGRES_USER" bus_restau_t15'
```

Les deux lignes doivent être identiques (le journal de la base vive peut avoir avancé de
quelques lignes entre le dump et la comparaison). Le fichier `~/sauvegardes-t15/` reste sur la
VPS avec les mêmes données personnelles qu'un dump : l'effacer dès que `bus-sauvegarde` a
produit sa première copie quotidienne, et au plus tard 13 jours après
(`find ~/sauvegardes-t15 -name '*.dump' -mmin +18720 -delete`).

### Retour arrière

Aucune migration n'est à défaire entre `672ca25` et T15 : l'image précédente lit la base
telle quelle. Dans Dokploy, poser
`IMAGE_SERVEUR=ghcr.io/sashimee/bus-api:sha-672ca25` et
`IMAGE_SITE=ghcr.io/sashimee/bus-site:sha-672ca25`, puis redéployer. Le service
`bus-sauvegarde` et le volume `sauvegardes` peuvent rester : ils ne gênent pas l'ancienne
image.

**Condition** : ne publier aucun plan d'horaires par `/edition` tant que la décision de garder
la nouvelle version n'est pas prise. Sinon l'ancienne image servirait un document publié par
la nouvelle, et l'ancien bundle n'a pas été éprouvé contre lui.

Critères de retour arrière : `/api/sante` qui ne répond pas tout à `true`, `/api/horaires` qui
ne sert pas le plan attendu, ou le courriel réel « mot de passe oublié » qui n'arrive pas
(`nodemailer` passe de 9 à 10 avec T15, R86).

### Mise en production de T25 (retards signalés) : ordre et retour arrière

À ne lancer que sur demande d'Alex. Ordre :

1. Sauvegarde `avant-deploiement` affichant `OK`, puis restauration éprouvée dans une base
   jetable. Sans `bus-sauvegarde` en production, la recette de T15 ci-dessus sert encore.
2. Fusionner `dev → main`, attendre les deux images, puis mettre à jour **le serveur avant le
   site** : l'éditeur d'horaires envoie `versionBase`, que l'ancien serveur ignore.
3. Constater `migrations appliquées : 006-retards.sql` dans le journal de `bus-api`, et
   `/api/sante` tout à `true`.

**Retour arrière.** Poser `IMAGE_SERVEUR=ghcr.io/sashimee/bus-api:sha-211abcc` et
`IMAGE_SITE=ghcr.io/sashimee/bus-site:sha-211abcc`, puis redéployer. **Ne pas défaire la
migration 006** : l'ancienne image s'en accommode. Éprouvé le 2026-12-31 avec cette image de
serveur sur une base jetable migrée par `dev` : démarrage, inscription, réinscription,
désinscription, `/api/urgences` et `/api/horaires` répondent, aucune ligne perdue.

Ce que l'ancienne image ne fait plus, et qui demande un geste :

- **Elle ne périme pas les listes de bus** (60 jours) et ignore une demande de retrait de la
  liste (`bus: []`) tout en répondant `ok`. Seule la désinscription complète efface la ligne.
  Un retour arrière qui dure plus de quelques jours doit donc vider les listes. C'est un
  effacement de données : décision d'Alex, après une sauvegarde. Les abonnements aux urgences
  restent ; les parents devront réactiver les retards.

  ```sql
  update abonnement set bus = '[]', bus_vus_le = null where bus <> '[]';
  ```

- **Elle ne purge pas `signalement_retard`** et n'affiche plus aucun retard. La table ne nomme
  personne ; le balayage reprend dans l'heure qui suit le retour de la nouvelle version.

La condition sur `/edition` énoncée plus haut vaut aussi ici : pas de plan d'horaires publié
tant que la nouvelle version n'est pas gardée. Non éprouvés : l'ancien **site** face à un
appareil qui a déjà ouvert le nouveau, et l'envoi push réel après un retour arrière.

### Restaurer

Toujours **d'abord dans une base jetable**, pour vérifier que le dump se relit :

```bash
C=$(docker ps -qf name=bus-sauvegarde)
docker exec "$C" ls /sauvegardes/quotidien
docker exec "$C" /scripts/restauration-base.sh --cible bus_restau_$(date +%Y%m%d) \
  /sauvegardes/quotidien/bus-<horodatage>.dump
docker exec "$C" psql -d bus_restau_$(date +%Y%m%d) -c 'select count(*) from abonnement'
docker exec "$C" dropdb bus_restau_$(date +%Y%m%d)
```

Le script refuse une cible qui existe déjà, un nom de base système, et la base vive tant que
`--ecraser-la-base-vive` n'est pas donné. Ce dernier cas **remplace les données actuelles**
(en une transaction : un échec laisse la base intacte) : arrêter `bus-api` avant, et refaire
une sauvegarde `avant-deploiement` juste avant.

### Copier les dumps hors de la VPS (à faire par Alex)

Un volume sur le même disque que la base ne protège pas d'une perte du disque. Rien dans ce
dépôt n'envoie de donnée ailleurs : la copie est une action d'Alex. **Elle contient les
mêmes données personnelles que le dump** : chiffrer à l'écriture, dossier d'arrivée fermé.
Depuis son poste (clé publique `age`, la clé privée reste hors de la copie) :

```bash
umask 077
mkdir -p ~/sauvegardes-schoulbus && chmod 700 ~/sauvegardes-schoulbus
ssh <vps> 'docker exec $(docker ps -qf name=bus-sauvegarde) tar -C /sauvegardes -cf - .' \
  | age -r <clé publique> > ~/sauvegardes-schoulbus/sauvegardes-$(date -u +%Y%m%dT%H%M%SZ).tar.age
```

Chaque archive contient jusqu'à 14 jours de dumps : une copie gardée 14 jours peut donc
contenir des données vieilles d'environ **28 jours**. Garder les archives moins longtemps
si c'est trop. Même purge qu'à la source, au seuil de **13 jours**, à lancer **même
sans nouvelle copie** (un rappel **quotidien** : au rythme hebdomadaire, une archive vit jusqu'à
environ 20 jours), sinon la dernière archive reste indéfiniment :

```bash
find ~/sauvegardes-schoulbus -name '*.tar.age' -mmin +18720 -delete
```

### Ce qu'un dump contient comme données personnelles

Courriels, empreintes de mot de passe, `utilisateur.nom` et `service` des agents ;
`journal.qui` et `journal.detail` (qui a publié quoi) ; endpoints push et leurs clés
(`abonnement.cles`) ; contenus publiés. Jamais de donnée de famille, jamais le contenu de
`ephemere` ni de `debit`.

### Limites de la preuve

- La CI éprouve un client PostgreSQL **18** contre un serveur **17** (le client 17 est
  introuvable sur le runner ; décision de l'agent, Alex peut la réviser). Le couple 17/17 de
  la production n'est prouvé que par la restauration qu'Alex fera en production.
- Une base de restauration jetable se supprime **le jour même** : elle contient les mêmes
  données qu'un dump.
- Avant une restauration sur la base vive, **arrêter `bus-api`** (sinon il écrit pendant le
  remplacement), puis refaire une sauvegarde `avant-deploiement`.

### En attente d'Alex (rien de ceci n'est fait en production)

- [ ] Avant la fusion de T15 : dump manuel et restauration éprouvée depuis `bus-postgres`
      (section « Première mise en production de la sauvegarde » ci-dessus).
- [ ] Après la fusion, redéployer le compose : `bus-sauvegarde` apparaît, premier dump
      visible dans `/sauvegardes/quotidien`.
- [ ] Vérifier que le montage `./scripts:/scripts:ro` fonctionne avec le dossier cloné par
      Dokploy (non vérifié : testé en local seulement). Sinon, copier les scripts dans le
      volume ou construire une petite image.
- [ ] Faire UNE restauration réelle des dumps de production dans une base jetable, comparer
      les comptes de lignes (`abonnement`, `utilisateur`, `perturbation`, `document`,
      `journal`), supprimer la base jetable. Tant que ce n'est pas fait, la sauvegarde de
      production n'est pas prouvée.
- [ ] Choisir et mettre en place la copie hors VPS ci-dessus.
- [ ] Lancer la sauvegarde `avant-deploiement` avant chaque déploiement serveur.

## Déploiement réel — 2026-08-24

Premier déploiement en production, sur le vrai Dokploy (`dok.seil.pro`, projet
**Schoulbus**, service Compose `bus-app`). **En service** sur `https://app.schoulbus.lu` :
site à la racine, API sous `/api`, PostgreSQL interne, Traefik + certificat automatique.
`/api/sante` répond `base/push/comptes/courriel/rappels` au vert.

Choix de ce premier jet, à connaître :

- **Images construites sur la VPS**, pas tirées de GHCR (la CI n'avait pas encore publié).
  Un redéploiement qui retire les images locales échouerait tant que GHCR n'est pas
  peuplé : pousser sur `main` pour que la CI publie, ou reconstruire sur place.
- **Départ à neuf** : aucune reprise des données de l'ancien Worker Cloudflare (réserve
  R39 non levée, assumé). Pas d'abonnés ni de codes d'agents repris ; l'ancien Worker
  tourne toujours, intact.
- **Connexion GitHub et Google Agenda éteintes** (`oauth:false`, `google:false`) : aucun
  identifiant OAuth posé. `/admin` en dépend et part au lot 25 (7b) de toute façon.
- **SMTP** vers le conteneur `mailrelay`, expéditeur `noreply@schoulbus.lu`.

### À faire pour rendre l'espace agents utilisable

Le premier administrateur s'amorce par la CLI, qui n'est pas dans l'image (seul le paquet
l'est) — on l'y copie le temps de l'exécuter, contre la base déjà branchée dans le
conteneur :

```bash
C=compose-hack-neural-pixel-ai3w3f-bus-api-1
sudo docker cp serveur/creer-utilisateur.mjs "$C:/app/creer-utilisateur.mjs"
sudo docker exec "$C" node creer-utilisateur.mjs "alex.baskewitsch@gmail.com" "Alex" \
  "comptes,perturbations,arrets,horaires,traductions,credits"
sudo docker exec "$C" rm -f /app/creer-utilisateur.mjs
```

Le mot de passe s'affiche une seule fois. Se connecter ensuite sur
`https://app.schoulbus.lu/connexion`.

### Réserves encore ouvertes après ce déploiement

- **R44 — le relai courriel n'a reçu aucun envoi réel.** `courriel:true` dit seulement
  que le SMTP est configuré. À éprouver : créer un compte depuis `/comptes` et vérifier
  que le courriel d'activation arrive (et que `noreply@schoulbus.lu` est bien un
  expéditeur autorisé du relai).
- **R40 — l'adresse client derrière Traefik.** `NB_PROXYS_FIABLES=1` (Traefik seul).
  À éprouver : deux connexions échouées depuis deux réseaux différents ; la seconde ne
  doit pas hériter du compteur de la première.
- **R43 (reste)** — installer la PWA depuis `app.schoulbus.lu` sur un vrai appareil.

## Déploiement — 2026-09-14

Mise en production de l'audit du 2026-09-08, du banc navigateur et des alias d'arrêts.
Commit déployé : **`f7290cd`** (fusion de la PR #6). Le précédent datait du 2026-09-08
(`0795834`) — six jours de travail entre les deux.

### Ce qui s'est passé, dans l'ordre

1. PR #3 (alias d'arrêts) fusionnée dans `dev`, puis PR #4 `dev` → `main`.
2. **La CI a refusé le déploiement en 32 secondes**, sur `npm audit --audit-level=high`.
   Deux failles `high` publiées depuis la dernière mise en ligne, dont `nodemailer` — qui
   envoie les liens de réinitialisation de mot de passe. **Rien n'a atteint les parents** :
   les travaux qui construisent les images dépendent des tests, et les tests n'avaient pas
   commencé. La barrière a fait exactement ce pour quoi elle est là.
3. PR #5 : verrous de version relevés, sans aucune montée de majeure. PR #6 : `dev` → `main`.
4. Les six travaux de la CI au vert, les deux images poussées sur GHCR.
5. Redéploiement Dokploy déclenché par l'API (`compose.redeploy`, compose `bus-app`
   `NlpH0DNxs0fJ28bJt6LAo`). Aucune image n'étant épinglée par `IMAGE_SERVEUR` ni
   `IMAGE_SITE`, `pull_policy: always` a tiré les `latest` fraîchement publiées.

### Ce qui a été vérifié APRÈS la mise en ligne

| Contrôle | Résultat |
| --- | --- |
| `/api/sante` | `base`, `push`, `comptes`, `courriel`, `rappels` au vert (`google: false`, aucun identifiant OAuth posé — inchangé) |
| `/version.json` | `f7290cd`, construit le 2026-09-14T08:55:06Z |
| Paquet réellement servi | contient `aussiAppele` et `sansTransport` — les deux nouveautés sont bien en ligne, et non seulement dans le dépôt |
| Navigateur, sur `app.schoulbus.lu` | 5 écrans × 2 thèmes : **aucune erreur de page, aucune erreur de console** |
| Message du précoce | présent sur Accueil, Semaine et Configurer, dans les deux thèmes |
| Pied de page | « Plan valable jusqu'au 2026-12-18 » partout |
| Carte | **0 requête OpenStreetMap** avant un geste, sur les dix chargements |

### Ce que ce déploiement ne prouve toujours pas

Il ne lève **aucune** des réserves qui attendaient la production. Elles attendent un
usage réel, pas une mise en ligne :

- **R44** — aucun courriel réel n'est parti. `courriel: true` dit que le SMTP est
  configuré, rien de plus. `nodemailer` vient de passer en 9.1.1 : le premier courriel
  d'activation envoyé depuis la production est le seul contrôle de ce changement.
- **R71** — le filtre des points de terminaison push n'a toujours vu aucun vrai service.
- **R39, R40, R41** — la reprise des abonnés, l'adresse client derrière Traefik, la
  concurrence d'envoi sous charge.
- **R50** — la pile orpheline `bus-beckerich` n'a pas été touchée : regarder ce qu'elle
  contient avant d'y toucher reste à faire, et ce n'était pas l'objet de ce déploiement.

## Déploiement — 2026-09-15

Mise en production de la charte de la vitrine. Commit déployé : **`0f7c5df`** (fusion de
la PR #12), construit le 2026-09-14T22:12:07Z — soit 00:12 heure locale. Le précédent
datait du même jour à 16:15 (`fdc720d`).

C'est le premier déploiement dont l'objet est **uniquement visuel** : aucun calcul de
trajet, aucune donnée, aucune route de serveur ne change. Ce que voit un parent change
entièrement — crème et sarcelle au lieu du verre bleu, en clair comme en sombre.

### Ce qui s'est passé, dans l'ordre

1. PR #11 (`feat/charte-vitrine`) fusionnée dans `dev`, puis PR #12 `dev` → `main`.
2. CI `34902779022` : **au vert en 1 min 58**, `npm audit` compris — les verrous relevés
   la veille tiennent toujours.
3. Les deux images poussées sur GHCR, puis redéploiement Dokploy du compose `bus-app`.
4. Les deux gestes ont été faits **par Alex depuis son téléphone** : le classificateur de
   l'auto mode refuse la fusion de PR et le redéploiement, et `bypassPermissions` dans les
   réglages ne couvre pas ce refus — ce sont deux portes distinctes. À savoir pour la
   prochaine fois : ni `gh pr merge` ni `compose.redeploy` ne passeront depuis une session
   en mode auto.

### Ce qui a été vérifié APRÈS la mise en ligne

| Contrôle | Résultat |
| --- | --- |
| `/version.json` | `0f7c5df`, construit le 2026-09-14T22:12:07Z |
| `/api/sante` | `base`, `push`, `comptes`, `courriel`, `rappels` au vert (`google: false`, inchangé) |
| Barre système | `theme-color` `#121a19` / `#fbf6ef` — les jetons de la nouvelle charte, lus à la construction |
| Icône servie | `favicon.svg` ne contient plus que `#0f5a61` et `#fbf6ef` : pastille sarcelle, carrosserie crème |
| Navigateur, sur `app.schoulbus.lu` | 6 écrans × 2 thèmes, **1 442 zones de texte mesurées**, aucune erreur de page, aucune erreur de console |
| Contraste en sombre | pire couple réellement rendu : **5,83:1** (écran Réglages), très au-dessus des 4,5:1 exigés |
| Contraste en clair | les seules zones sous le seuil sont celles que la plaque « Pas d'école aujourd'hui » floute **volontairement** — le même banc les signalait déjà avant la charte |

### Ce que ce déploiement ne prouve toujours pas

- **La charte n'a été vue que sous Chromium.** Ni Safari ni WebKit (R1). Sur un dépôt dont
  les parents sont en majorité sur iPhone, c'est la réserve qui pèse le plus ici.
- **R78** — l'étiquette de ligne de bus a perdu son violet pour une sarcelle forte, qui
  voisine l'encre en thème clair. Aucun test ne la garde.
- **R79** — quatre `backdrop-filter` flouttent désormais sous des surfaces opaques.
- Les réserves qui attendaient un usage réel n'ont pas bougé : **R44** (aucun courriel
  réel), **R71** (le filtre push n'a vu aucun vrai service), **R39 à R41**, **R50**.
- **Hors de ce dépôt** : les captures d'écran de l'application qui illustrent la vitrine
  montrent encore le verre bleu, et la copie `jetons.css` de la vitrine a dérivé. Les deux
  se règlent dans `schoulbus`, pas ici.

## Déploiement — 2026-09-15 (second)

L'onglet « Abonnés » de `/edition`. Commit déployé : **`0c0e4ab`** (fusion de la PR #15),
construit le 2026-09-15T03:27:33Z. Le précédent datait de la même nuit, 03:12 plus tôt
(`0f7c5df`, la charte de la vitrine).

Premier déploiement depuis longtemps qui change **l'image du serveur** et pas seulement le
site : une route nouvelle, `GET /edition/abonnes`. Le redéploiement Dokploy n'était donc
pas optionnel — sans lui, le site aurait affiché un onglet que l'API ne connaît pas.

Le journal du déploiement précédent (PR #13) est parti avec : de la documentation seule,
qu'on avait décidé de ne pas publier pour elle-même, et qui a voyagé gratuitement avec un
changement de code. C'est le bon moment pour ce genre de commit — il ne fait pas signer
une « nouvelle version » à lui tout seul.

### Ce qui a été vérifié APRÈS la mise en ligne

| Contrôle | Résultat |
| --- | --- |
| CI `34924967642` | verte en 2 min 02, `npm audit` compris |
| `/version.json` | `0c0e4ab`, construit le 2026-09-15T03:27:33Z |
| `/api/edition/abonnes` sans session | **401** `session-expiree` — la route existe et elle est gardée |
| `/api/edition/nimporte-quoi` | **404** — c'est ce témoin qui donne sa valeur au 401 ci-dessus : sans lui, un 401 global aurait pu le simuler |
| `/api/sante` | `ok`, `push`, `base`, `comptes`, `courriel`, `rappels` au vert |

### Ce que ce déploiement ne prouve pas

- **Le chiffre lui-même n'a pas été lu.** Il faut une session pour ouvrir l'onglet, et
  aucune n'a été ouverte ici. Combien de navigateurs sont abonnés reste inconnu de ce
  journal — c'est Alex qui le verra le premier.
- **R7 tient toujours** : aucun rappel réel n'est jamais parti. Tant que c'est vrai,
  l'onglet affichera « 0 ont déjà reçu une notification », quel que soit le total.
- La charte du déploiement précédent n'a toujours été vue que sous **Chromium** (R1).
