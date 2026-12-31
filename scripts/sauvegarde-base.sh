#!/usr/bin/env bash
# Sauvegarde de la base : un `pg_dump -Fc`, vérifié, puis la rotation.
#
#   sauvegarde-base.sh [quotidienne|avant-deploiement]
#
# La connexion vient des variables libpq (PGHOST, PGPORT, PGUSER, PGDATABASE) et de
# PGPASSWORD : aucun identifiant n'est écrit ici, et rien de tout cela n'est affiché.
# Vie privée : le contenu de `ephemere` (jetons de vérification et de réinitialisation,
# états de rappel) et de `debit` (empreintes d'adresses IP) n'est JAMAIS sauvegardé — seul
# leur schéma l'est. Ce sont des données à durée de vie de minutes à 30 jours, sans valeur
# à restaurer. Aucun dump ne vit plus de 14 jours, quels que soient les réglages.
# Les dumps contiennent les courriels et les empreintes de mot de passe des comptes de
# la commune, les endpoints push et la liste des bus de ces appareils (elle laisse deviner
# où habite un foyer) — ni adresse ni prénom, qui n'entrent pas en base. D'où `umask 077`.
#
# Réglages (tous facultatifs) :
#   DIR_SAUVEGARDES                 où écrire                    (défaut /sauvegardes)
#   SAUVEGARDES_JOURNALIERES        copies quotidiennes gardées  (défaut 7, max 14)
#   SAUVEGARDES_HEBDOMADAIRES       copies hebdomadaires gardées (défaut 2, max 2)
#   SAUVEGARDES_AVANT_DEPLOIEMENT   copies d'avant déploiement   (défaut 5)
#   SAUVEGARDE_HORODATAGE           horodatage imposé (AAAAMMJJTHHMMSSZ) : l'horloge des tests
set -euo pipefail
umask 077

readonly NATURE="${1:-quotidienne}"
readonly DIR="${DIR_SAUVEGARDES-/sauvegardes}"
readonly GARDER_JOUR="${SAUVEGARDES_JOURNALIERES:-7}"
readonly GARDER_SEMAINE="${SAUVEGARDES_HEBDOMADAIRES:-2}"
readonly GARDER_DEPLOIEMENT="${SAUVEGARDES_AVANT_DEPLOIEMENT:-5}"
# 13 et non 14 : la purge ne tourne qu'au passage quotidien, donc une copie faite en
# milieu de journée vit jusqu'à un jour de plus que le seuil ; 13 tient la promesse de 14.
readonly AGE_MAX_JOURS=13

echec() {
  echo "sauvegarde-base: ECHEC — $*" >&2
  exit 1
}

# Le plafond d'âge efface en masse : jamais sur un dossier vide, la racine ou le home.
dir_nu="${DIR%/}"
if [[ -z "$dir_nu" || "$dir_nu" == "${HOME:-}" || -z "${DIR//\//}" ]]; then
  echec "DIR_SAUVEGARDES « $DIR » refusé : indiquer un dossier dédié aux sauvegardes (ni vide, ni /, ni \$HOME)."
fi

# Une rétention de 0 ferait effacer toutes les sauvegardes à chaque passage.
for v in GARDER_JOUR GARDER_SEMAINE GARDER_DEPLOIEMENT; do
  [[ "${!v}" =~ ^[1-9][0-9]?$ ]] || echec "$v doit être un entier de 1 à 99 (reçu « ${!v} »)."
done

[[ "$GARDER_JOUR" -le 14 ]] || echec "SAUVEGARDES_JOURNALIERES=$GARDER_JOUR dépasse 14 : aucune sauvegarde ne vit plus de 14 jours."
[[ "$GARDER_SEMAINE" -le 2 ]] || echec "SAUVEGARDES_HEBDOMADAIRES=$GARDER_SEMAINE dépasse 2 : deux semaines ISO tiennent déjà en 14 jours."
[[ "$GARDER_DEPLOIEMENT" -le 14 ]] || echec "SAUVEGARDES_AVANT_DEPLOIEMENT=$GARDER_DEPLOIEMENT dépasse 14."

case "$NATURE" in
  quotidienne) sous_dossier=quotidien ;;
  avant-deploiement) sous_dossier=avant-deploiement ;;
  *) echec "nature inconnue « $NATURE » : attendu quotidienne ou avant-deploiement." ;;
esac

for v in PGHOST PGUSER PGPASSWORD PGDATABASE; do
  [[ -n "${!v:-}" ]] || echec "$v est vide : renseigner PGHOST, PGUSER, PGPASSWORD et PGDATABASE."
done
[[ "$PGDATABASE" =~ ^[a-z_][a-z0-9_]{0,62}$ ]] || echec "PGDATABASE invalide : minuscules, chiffres et _ seulement, 63 caractères au plus."
command -v pg_dump > /dev/null || echec "pg_dump introuvable : installer le client PostgreSQL."
command -v pg_restore > /dev/null || echec "pg_restore introuvable : installer le client PostgreSQL."

horodatage="${SAUVEGARDE_HORODATAGE:-$(date -u +%Y%m%dT%H%M%SZ)}"
[[ "$horodatage" =~ ^[0-9]{8}T[0-9]{6}Z$ ]] || echec "SAUVEGARDE_HORODATAGE mal formé « $horodatage »."

mkdir -p "$DIR/quotidien" "$DIR/avant-deploiement" "$DIR/hebdomadaire"

# Plafond d'âge, AVANT le dump : il doit tenir à chaque passage, même si la base est
# injoignable (sinon des dumps vieillis resteraient indéfiniment). Il ne touche pas au
# nombre de copies, donc la dernière bonne copie reste tant qu'elle a moins de 13 jours.
# En minutes, car `-mtime +14` garde jusqu'à 15 jours. Indépendant du nom de la base et
# couvre les restes de dumps interrompus : un changement de POSTGRES_DB ne laisse rien.
find "$DIR" -maxdepth 2 -type f \( -name '*.dump' -o -name '*.partiel' -o -name '*.liste' \) \
  -mmin "+$((AGE_MAX_JOURS * 1440))" -delete
final="$DIR/$sous_dossier/${PGDATABASE}-${horodatage}.dump"
partiel="$final.partiel"
liste="$final.liste"
nettoyer() { rm -f "$partiel" "$liste"; }
trap nettoyer EXIT

[[ ! -e "$final" ]] || echec "$final existe déjà : deux sauvegardes dans la même seconde ? Réessayer."

# Écrit sous un nom provisoire : un dump interrompu ne doit jamais ressembler à une
# sauvegarde valide, ni déclencher la rotation qui effacerait une bonne copie.
pg_dump --format=custom --no-owner --no-privileges \
  --exclude-table-data=ephemere --exclude-table-data=debit --file="$partiel" \
  || echec "pg_dump a échoué (base injoignable, mot de passe refusé, ou client plus ancien que le serveur). Rien n'a été effacé."

[[ -s "$partiel" ]] || echec "le dump est vide. Rien n'a été effacé."
pg_restore --list "$partiel" > "$liste" \
  || echec "pg_restore --list ne relit pas le dump : il est corrompu. Rien n'a été effacé."
grep -q 'TABLE DATA' "$liste" \
  || echec "le dump ne contient aucune donnée de table : la base est-elle vide ou la mauvaise ?"

mv "$partiel" "$final"

# Une copie hebdomadaire par semaine ISO, promue depuis la première quotidienne de la
# semaine : l'historique long coûte alors un dump de plus par semaine, pas sept.
if [[ "$NATURE" == quotidienne ]]; then
  semaine="$(date -u -d "${horodatage:0:8}" +%G-W%V)" || echec "date illisible dans l'horodatage « $horodatage »."
  deja_cette_semaine=$(find "$DIR/hebdomadaire" -name "${PGDATABASE}-${semaine}-*.dump" | wc -l)
  if [[ "$deja_cette_semaine" -eq 0 ]]; then
    cp "$final" "$DIR/hebdomadaire/${PGDATABASE}-${semaine}-${horodatage}.dump"
  fi
fi

# Rotation après coup seulement : si ce qui précède a échoué, rien n'a été perdu. Les
# noms sont horodatés, donc l'ordre alphabétique est l'ordre chronologique.
purger() {
  local dossier="$1" garder="$2" vieux
  while read -r vieux; do
    rm -f -- "$vieux"
  done < <(find "$dossier" -maxdepth 1 -name "${PGDATABASE}-*.dump" | sort -r | tail -n +"$((garder + 1))")
}
purger "$DIR/quotidien" "$GARDER_JOUR"
purger "$DIR/avant-deploiement" "$GARDER_DEPLOIEMENT"
purger "$DIR/hebdomadaire" "$GARDER_SEMAINE"

echo "sauvegarde-base: OK — $final ($(du -h "$final" | cut -f1)), table des matières relue par pg_restore --list ($(wc -l < "$liste") entrées)."
