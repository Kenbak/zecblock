#!/bin/bash
# Usage (root): guard.sh <api unit> <port> <minutes>
# Watches a freshly switched API and runs rollback.sh on the first sign that
# running as zecblock-api broke something:
#   - an EACCES / EPERM / "permission denied" / seccomp line in the API journal
#     since the guard started (seccomp denials return EPERM; see the unit);
#   - 4 consecutive /health/deep failures (15 s apart) that a permission
#     problem could cause: not HTTP 200 and not solely explained by the
#     subsidy job reporting its own data "unhealthy" (anchor mismatch, gaps;
#     testnet sees ~40 such minutes a week, independent of the API's user);
#   - 3 or more API restarts.
# switch.sh starts it as a transient unit (zecblock-api-user-guard) so it
# survives the SSH session. Log: /var/log/zecblock-api-user-guard.log
set -uo pipefail
unit="${1:?unit}"; port="${2:?port}"; minutes="${3:?minutes}"
here="$(cd "$(dirname "$0")" && pwd)"
log=/var/log/zecblock-api-user-guard.log
note() { printf '%s %s\n' "$(date -u +%FT%TZ)" "$*" >> "$log"; }
since="$(date -u '+%Y-%m-%d %H:%M:%S')"
restarts0="$(systemctl show -p NRestarts --value "$unit")"
end=$(( $(date +%s) + minutes * 60 )); bad=0; probes=0
note "guard start unit=$unit port=$port minutes=$minutes restarts=$restarts0"
rollback() { note "ROLLBACK: $*"; "$here/rollback.sh" "$unit" >> "$log" 2>&1; note "rollback done"; exit 1; }
while (( $(date +%s) < end )); do
  probes=$((probes+1))
  body="$(curl -s -m 10 -w '\n%{http_code}' "http://127.0.0.1:$port/health/deep")"; code="${body##*$'\n'}"
  if [[ "$code" == 200 ]]; then bad=0
  elif [[ "$body" == *'"subsidy_allocations":{"status":"unhealthy"'* && "$body" != *'"status":"down"'* ]]; then
    note "health/deep $code: subsidy job reports its data unhealthy; not counted"
  else bad=$((bad+1)); note "health/deep $code ($bad consecutive): $(printf '%s' "${body%$'\n'*}" | head -c 300)"; fi
  (( bad >= 4 )) && rollback "4 consecutive /health/deep failures"
  restarts="$(systemctl show -p NRestarts --value "$unit")"
  (( restarts - restarts0 >= 3 )) && rollback "$((restarts - restarts0)) restarts"
  hits="$(journalctl -u "$unit" --since "$since" --no-pager -o cat 2>/dev/null \
    | grep -E 'EACCES|EPERM|[Pp]ermission denied|[Oo]peration not permitted|SIGSYS|seccomp' | head -3)"
  [[ -n "$hits" ]] && rollback "journal: $(echo "$hits" | tr '\n' '|' | cut -c1-300)"
  sleep 15
done
note "guard finished: $probes probes, no rollback, restarts $(( $(systemctl show -p NRestarts --value "$unit") - restarts0 ))"
