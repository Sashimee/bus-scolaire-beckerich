#!/usr/bin/env bash
# Restaure un dump de `sauvegarde-base.sh` dans une base NOMMÉE.
#
#   restauration-base.sh --cible NOM_BASE fichier.dump
#   restauration-base.sh --cible NOM_BASE --ecraser-la-base-vive fichier.dump
#
# Par défaut la cible ne doit pas exister : elle est créée, puis remplie. C'est ce qui
# permet d'éprouver une sauvegarde sans rien risquer. Viser la base vive (PGDATABASE)
# exige le drapeau explicite, parce qu'une restauration y REMPLACE les données actuelles.
# Connexion : PGHOST, PGPORT, PGUSER, PGPASSWORD, PGDATABASE — jamais affichés.
set -euo pipefail
umask 077

echec() {
  echo "restauration-base: ECHEC — $*" >&2
  exit 1
}

cible=""
fichier=""
ecraser_vive=0
while [[ $# -gt 0 ]]; do
  case "$1" in
    --cible)
      [[ $# -ge 2 ]] || echec "--cible attend un nom de base."
      cible="$2"
      shift 2
      ;;
    --ecraser-la-base-vive)
      ecraser_vive=1
      shift
      ;;
    -*) echec "option inconnue « $1 »." ;;
    *)
      [[ -z "$fichier" ]] || echec "un seul fichier de dump à la fois."
      fichier="$1"
      shift
      ;;
  esac
done

[[ -n "$cible" ]] || echec "indiquer la base cible : --cible NOM (une base jetable, par exemple bus_restau_20260101)."
[[ -n "$fichier" ]] || echec "indiquer le fichier de dump à restaurer."
[[ -r "$fichier" ]] || echec "dump illisible : $fichier."
[[ "$cible" =~ ^[a-z_][a-z0-9_]{0,62}$ ]] || echec "nom de base « $cible » refusé : minuscules, chiffres et _ seulement, 63 caractères au plus."
case "$cible" in
  postgres | template0 | template1) echec "« $cible » est une base du système : jamais une cible." ;;
esac
for v in PGHOST PGUSER PGPASSWORD PGDATABASE; do
  [[ -n "${!v:-}" ]] || echec "$v est vide : renseigner PGHOST, PGUSER, PGPASSWORD et PGDATABASE (la base vive)."
done

if [[ "$cible" == "$PGDATABASE" && "$ecraser_vive" -ne 1 ]]; then
  echec "« $cible » est la base VIVE. Une restauration y remplace les données actuelles : relancer avec --ecraser-la-base-vive si c'est voulu, après une sauvegarde avant-deploiement."
fi

[[ "$PGDATABASE" =~ ^[a-z_][a-z0-9_]{0,62}$ ]] || echec "PGDATABASE invalide : minuscules, chiffres et _ seulement, 63 caractères au plus."

pg_restore --list "$fichier" > /dev/null || echec "$fichier n'est pas un dump lisible par pg_restore."

existe=$(psql --no-psqlrc --dbname=postgres --tuples-only --no-align \
  --set=cible="$cible" <<< "select 1 from pg_database where datname = :'cible'") \
  || echec "connexion refusée à $PGHOST : vérifier PGHOST, PGUSER et PGPASSWORD."

if [[ "$cible" == "$PGDATABASE" ]]; then
  [[ -n "$existe" ]] || echec "la base vive « $cible » n'existe pas."
  echo "restauration-base: ATTENTION — remplacement des données de la base vive « $cible »." >&2
  # Transaction unique : un échec à mi-chemin annule tout, la base vive reste telle quelle.
  pg_restore --dbname="$cible" --clean --if-exists --no-owner --no-privileges --single-transaction "$fichier" \
    || echec "pg_restore a échoué ; la transaction unique a tout annulé, la base est intacte."
else
  [[ -z "$existe" ]] || echec "la base « $cible » existe déjà : choisir un autre nom. Rien n'a été modifié."
  createdb "$cible" || echec "création de « $cible » impossible."
  pg_restore --dbname="$cible" --no-owner --no-privileges --single-transaction "$fichier" \
    || echec "pg_restore a échoué ; « $cible » est vide ou à supprimer (dropdb $cible)."
fi

echo "restauration-base: OK — $fichier restauré dans « $cible »."
