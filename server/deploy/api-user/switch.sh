#!/bin/bash
# Usage (root): switch.sh <api unit> [port] [guard minutes]
# Installs 70-unprivileged.conf, restarts the API as zecblock-api, rolls back
# at once if it is not healthy within 30 s, runs check.sh, then leaves
# guard.sh watching for [guard minutes] (default 60).
set -euo pipefail
unit="${1:?usage: switch.sh <api unit> [port] [guard minutes]}"; port="${2:-3001}"; minutes="${3:-60}"
here="$(cd "$(dirname "$0")" && pwd)"
[[ -s /etc/zecblock/api.env ]] || { echo "run apply.sh first" >&2; exit 1; }
id zecblock-api >/dev/null
# The guard must not run from the checkout it may roll back: copy it out.
gdir=/usr/local/lib/zecblock-api-user; install -d -m 0755 "$gdir"
install -m 0755 "$here/guard.sh" "$here/rollback.sh" "$gdir/"
install -d -m 0755 "/etc/systemd/system/$unit.d"
install -m 0644 "$here/70-unprivileged.conf" "/etc/systemd/system/$unit.d/70-unprivileged.conf"
systemctl daemon-reload
echo "switch: restarting $unit at $(date -u +%FT%TZ)"
systemctl restart "$unit"
for _ in $(seq 1 10); do
  curl -sf -m 5 "http://127.0.0.1:$port/health" >/dev/null \
    && curl -sf -m 10 -o /tmp/api-user-switch-deep.json "http://127.0.0.1:$port/health/deep" && ok=1 && break
  sleep 3
done
if [[ "${ok:-0}" != 1 ]]; then
  echo "switch: not healthy within 30 s; rolling back"
  curl -s -m 10 "http://127.0.0.1:$port/health/deep"; echo
  journalctl -u "$unit" -n 200 --no-pager -o cat | grep -vE ' - (GET|POST|HEAD|OPTIONS) /' | tail -30
  "$gdir/rollback.sh" "$unit"; exit 1
fi
"$here/check.sh" "$unit" "$port" || { echo "switch: check failed; rolling back"; "$gdir/rollback.sh" "$unit"; exit 1; }
systemctl reset-failed zecblock-api-user-guard 2>/dev/null || true
systemd-run --unit zecblock-api-user-guard --description "zecblock-api switch guard" --collect \
  "$gdir/guard.sh" "$unit" "$port" "$minutes"
echo "switch: healthy; guard running for $minutes min (log /var/log/zecblock-api-user-guard.log)"
