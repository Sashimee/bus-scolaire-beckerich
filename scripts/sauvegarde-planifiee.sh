#!/usr/bin/env bash
# Boucle du conteneur `bus-sauvegarde` : une sauvegarde au démarrage, puis une par jour.
#
#   sauvegarde-planifiee.sh            la boucle (commande du conteneur)
#   sauvegarde-planifiee.sh --sante    sonde : échoue si la dernière quotidienne est trop vieille
#
# Pas de cron : un sleep jusqu'à l'heure suivante suffit, et l'image n'a rien à installer.
# Un passage raté ne tue PAS la boucle (le lendemain pourrait réussir), mais il est crié
# sur stderr et la sonde de santé passe au rouge dans Dokploy dès que la dernière
# quotidienne dépasse l'âge permis.
#
#   HEURE_SAUVEGARDE_UTC   heure du passage quotidien, HH:MM   (défaut 03:15)
#   AGE_MAX_HEURES         âge maximal toléré par la sonde     (défaut 30)
set -euo pipefail

readonly DIR="${DIR_SAUVEGARDES:-/sauvegardes}"
readonly HEURE="${HEURE_SAUVEGARDE_UTC:-03:15}"
readonly AGE_MAX_HEURES="${AGE_MAX_HEURES:-30}"
SCRIPT="$(dirname "$0")/sauvegarde-base.sh"
readonly SCRIPT

if [[ "${1:-}" == "--sante" ]]; then
  recent=$(find "$DIR/quotidien" -name '*.dump' -mmin "-$((AGE_MAX_HEURES * 60))" 2> /dev/null | head -n 1)
  [[ -n "$recent" ]] || {
    echo "aucune sauvegarde quotidienne de moins de ${AGE_MAX_HEURES} h dans $DIR/quotidien" >&2
    exit 1
  }
  exit 0
fi

[[ "$HEURE" =~ ^([01][0-9]|2[0-3]):[0-5][0-9]$ ]] || {
  echo "HEURE_SAUVEGARDE_UTC « $HEURE » invalide : attendu HH:MM." >&2
  exit 1
}

secondes_avant_prochain_passage() {
  local maintenant prochain
  maintenant=$(date -u +%s)
  prochain=$(date -u -d "$(date -u +%F) $HEURE" +%s)
  [[ "$prochain" -gt "$maintenant" ]] || prochain=$((prochain + 86400))
  echo $((prochain - maintenant))
}

passer() {
  "$SCRIPT" quotidienne || echo "sauvegarde-planifiee: le passage a ÉCHOUÉ, nouvel essai au prochain créneau." >&2
}

# Pas de nouvelle quotidienne au démarrage si une a moins de 24 h : sinon sept
# redéploiements dans la semaine évinceraient toute l'historique des copies quotidiennes.
if [[ -z "$(find "$DIR/quotidien" -name '*.dump' -mmin -1440 2> /dev/null | head -n 1)" ]]; then
  passer
fi
while true; do
  sleep "$(secondes_avant_prochain_passage)"
  passer
done
