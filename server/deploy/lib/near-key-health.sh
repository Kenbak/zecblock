#!/usr/bin/env bash
# NEAR Intents explorer key health, used by check-ops-health.sh.
#
# The key is a JWT with a hard `exp`. When it expires NEAR answers HTTP 400
# INVALID_TOKEN and cross-chain swap sync stops without an obvious error.
#
# assess_near_key KEY NOW_EPOCH WARN_DAYS SYNC_LOG
# Prints zero or more lines (never the key):
#   exp|<epoch>|<utc text>   expiry claim, when present
#   fail|<detail>            key expired, unreadable, or rejected on the last sync
#   remind|<days_left>       valid key that expires within WARN_DAYS
assess_near_key() {
  local key="$1" now="$2" warn_days="$3" sync_log="$4"
  local payload claims exp exp_utc days_left last_outcome

  payload="$(printf '%s' "${key}" | cut -s -d. -f2 | tr '_-' '/+')"
  while (( ${#payload} % 4 )); do payload+="="; done
  claims="$(printf '%s' "${payload}" | base64 -d 2>/dev/null | jq -ce 'objects' 2>/dev/null || true)"
  if [[ -z "${payload}" || -z "${claims}" ]]; then
    echo "fail|NEAR Intents key is not a readable JWT"
  else
    exp="$(printf '%s' "${claims}" | jq -r '.exp // empty')"
    if [[ "${exp}" =~ ^[0-9]+$ ]]; then
      exp_utc="$(date -u -d "@${exp}" '+%Y-%m-%d %H:%M UTC' 2>/dev/null \
        || date -u -r "${exp}" '+%Y-%m-%d %H:%M UTC' 2>/dev/null \
        || echo "epoch ${exp}")"
      echo "exp|${exp}|${exp_utc}"
      days_left=$(( (exp - now) / 86400 ))
      if (( exp <= now )); then
        echo "fail|NEAR Intents key expired ${exp_utc}"
      elif (( days_left <= warn_days )); then
        echo "remind|${days_left}"
      fi
    fi
  fi

  # A revoked or wrong replacement key fails before exp; the legacy sync log
  # names NEAR's error code on the last run's outcome line.
  if [[ -r "${sync_log}" ]]; then
    last_outcome="$(tail -n 400 "${sync_log}" | grep -E '=== Done|NEAR API [0-9]' | tail -n 1 || true)"
    if [[ "${last_outcome}" =~ (INVALID_TOKEN|MISSING_TOKEN) ]]; then
      echo "fail|Last swap sync: NEAR rejected the key (${BASH_REMATCH[1]})"
    fi
  fi
}

if [[ "${BASH_SOURCE[0]}" == "$0" ]]; then
  assess_near_key "$@"
fi
