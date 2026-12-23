#!/usr/bin/env bash
# One release procedure for every explorer API host.
#
# The deploy workflow streams this file from its verified checkout over SSH,
# so hosts never execute a copy of the script that could have drifted:
#
#   ssh <host> "bash -s -- status" < server/deploy/release/host.sh
#   ssh <host> "bash -s -- deploy <sha>" < server/deploy/release/host.sh
#
# Target settings come from the environment (see targets.json):
#   NETWORK      mainnet | testnet
#   ROLE         serving | passive
#   SERVICE      API systemd unit
#   PORT         API loopback port (serving only)
#   ALSO_RESTART space-separated units restarted after a healthy API (optional)
#   ENFORCE_MIGRATIONS  1 = refuse to restart while schema files are unrecorded
#   CHECKOUT     defaults to /root/cipherscan
#   ALLOW_ROLLBACK 1 = allow deploying a commit older than the live one
#
# Runs as root, or as the unprivileged zecblock-deploy user on hosts set up by
# server/deploy/api-user/apply.sh. That user owns the checkout and reaches
# systemd and PostgreSQL only through /usr/local/sbin/zecblock-deploy-priv
# (sudo), which takes its unit names from /etc/zecblock/deploy.env.
set -euo pipefail

CHECKOUT="${CHECKOUT:-/root/cipherscan}"
command="${1:-}"
cd "$CHECKOUT"

log() { printf '[%s] %s\n' "${NETWORK:-?}/${ROLE:-?}" "$*"; }

# Packages whose install script must run (native binaries). Everything else is
# installed with --ignore-scripts; server/tests/install-scripts.test.js fails
# when the lockfiles gain a new one.
ROOT_INSTALL_SCRIPTS=(canvas)

if [[ $EUID -eq 0 ]]; then
  priv() {
    case "$1" in
      restart) systemctl restart "$SERVICE" ;;
      restart-also) local unit; for unit in ${ALSO_RESTART:-}; do systemctl restart "$unit" || true; done ;;
      disable) systemctl disable --now "$SERVICE" ;;
      crontab-hash) (crontab -l 2>/dev/null || true) | job_hash ;;
    esac
  }
else
  priv() { sudo -n /usr/local/sbin/zecblock-deploy-priv "$@"; }
fi

# Hash of a unit or crontab without comments and blank lines, as jobs.js does it.
job_hash() { { grep -vE '^[[:space:]]*([#;]|$)' || true; } | sha256sum | cut -d' ' -f1; }

# Installed timers, their services and the crontab, for jobs.json. Never fails
# status: the deploy workflow reads the lines before these.
jobs_status() {
  local file name dropins copy differs path
  for file in /etc/systemd/system/{cipherscan,zecblock}-*.{service,timer}; do
    [[ -r "$file" ]] || continue
    name="$(basename "$file")"
    [[ "$name" == *@.* ]] && continue
    dropins="$(systemctl show -p DropInPaths --value "$name" 2>/dev/null | tr ' ' '\n' | sed 's|.*/||' | paste -sd, -)"
    printf 'unit=%s hash=%s enabled=%s active=%s dropins=%s\n' "$name" "$(job_hash < "$file")" \
      "$(systemctl is-enabled "$name" 2>/dev/null || true)" "$(systemctl is-active "$name" 2>/dev/null || true)" "$dropins"
  done
  printf 'crontab=%s\n' "$(priv crontab-hash 2>/dev/null || echo unavailable)"
  # Jobs that run from a copy of the code instead of the checkout.
  for file in /etc/systemd/system/{cipherscan,zecblock}-*.service; do
    [[ -r "$file" && "$file" != *@.* ]] || continue
    copy="$(systemctl show -p WorkingDirectory --value "$(basename "$file")" 2>/dev/null)"
    [[ "$copy" == /opt/* && -d "$copy/server" ]] || continue
    differs="$(cd "$copy" && { find server lib -name node_modules -prune -o -type f \( -name '*.js' -o -name '*.mjs' -o -name '*.json' -o -name '*.sh' \) -print 2>/dev/null || true; } | while read -r path; do
      [[ -f "$CHECKOUT/$path" ]] || continue
      cmp -s "$path" "$CHECKOUT/$path" || echo "$path"
    done | sort | paste -sd, -)"
    printf 'copy=%s dir=%s differs=%s\n' "$(basename "$file")" "$copy" "$differs"
  done
}

# Tracked modifications are drift; untracked logs and deploy markers are not.
tracked_changes() { git status --porcelain --untracked-files=no; }

node_bin() {
  # The unit's ExecStart (after drop-ins) is the runtime that actually serves.
  local exec
  exec="$(systemctl show -p ExecStart --value "$SERVICE" 2>/dev/null | sed -n 's/.*path=\([^ ;]*\).*/\1/p' | head -1)"
  if [[ -x "$exec" ]]; then echo "$exec"; else command -v node; fi
}

applied_migrations() {
  # Raw recorded versions; the drift report compares them with the release's
  # files. A passive replica mirrors the primary, so it is not compared.
  if [[ "$ROLE" == passive ]]; then echo 'skipped'; return; fi
  local db
  db="$(sed -n 's/^DB_NAME=//p' server/api/.env | tr -d '"' | head -1)"
  sudo -u postgres psql -qtAX -d "$db" -c \
    "SELECT CASE WHEN to_regclass('public.schema_migrations') IS NULL THEN 'missing-table'
            ELSE (SELECT string_agg(version, ',' ORDER BY version) FROM schema_migrations) END" \
    2>/dev/null || echo 'unreadable'
}

status() {
  local changes
  changes="$(tracked_changes)"
  printf 'head=%s\n' "$(git rev-parse HEAD)"
  printf 'tracked_changes=%s\n' "$(printf '%s' "$changes" | grep -c . || true)"
  if [[ -n "$changes" ]]; then printf '%s\n' "$changes" | sed 's/^/changed: /' | head -40; fi
  printf 'node=%s\n' "$("$(node_bin)" --version)"
  printf 'deploy_user=%s\n' "$(id -un)"
  if [[ $EUID -ne 0 ]]; then
    priv status "$([[ "$ROLE" == passive ]] && echo passive || echo serving)"
    jobs_status || true
    return
  fi
  printf 'service=%s active=%s enabled=%s\n' "$SERVICE" \
    "$(systemctl is-active "$SERVICE" || true)" "$(systemctl is-enabled "$SERVICE" || true)"
  printf 'service_user=%s\n' "$(systemctl show -p User --value "$SERVICE")"
  printf 'pg_in_recovery=%s\n' "$(sudo -u postgres psql -qtAX -c 'SELECT pg_is_in_recovery()' 2>/dev/null || echo unknown)"
  printf 'applied_migrations=%s\n' "$(applied_migrations)"
  jobs_status || true
}

migrations_ok() {
  if [[ $EUID -eq 0 ]]; then
    "$(node_bin)" server/deploy/release/migrations.js check --network "$NETWORK"
  else
    priv migrations-check "$NETWORK"
  fi
}

wait_healthy() {
  local _attempt
  for _attempt in $(seq 1 10); do
    if curl -sf "http://127.0.0.1:${PORT}/health" >/dev/null \
       && curl -sf "http://127.0.0.1:${PORT}/health/deep" >/dev/null; then
      return 0
    fi
    sleep 3
  done
  return 1
}

checkout_sha() {
  local sha="$1"
  git fetch --quiet origin main
  git merge-base --is-ancestor "$sha" origin/main
  git checkout --quiet --detach "$sha"
  # Shared lib modules resolve dependencies from the repository root. No
  # dependency install script runs except the allowlisted native builds.
  npm ci --omit=dev --no-audit --no-fund --ignore-scripts
  npm rebuild --no-audit --no-fund "${ROOT_INSTALL_SCRIPTS[@]}"
  (cd server/api && npm ci --omit=dev --no-audit --no-fund --ignore-scripts)
}

deploy() {
  local new_sha="$1" prev_sha
  [[ "$new_sha" =~ ^[0-9a-f]{40}$ ]] || { log "bad sha $new_sha"; exit 1; }
  if [[ -n "$(tracked_changes)" ]]; then
    log "refusing to deploy: tracked files differ from $(git rev-parse --short HEAD)"
    tracked_changes
    log "reconcile the host first (server/deploy/release/README.md)"
    exit 3
  fi

  if [[ $EUID -ne 0 ]]; then
    # A file root created inside node_modules or a tracked directory would
    # make npm ci or git checkout fail halfway; stop before touching anything.
    local me foreign
    me="$(id -un)"
    foreign="$( { { echo .; git ls-files | sed -n 's#/[^/]*$##p'; } | sort -u | xargs -r stat -c '%U %n' | awk -v me="$me" '$1 != me {print $2}';
                  find node_modules server/api/node_modules ! -user "$me" -print 2>/dev/null; } | head -5)"
    if [[ -n "$foreign" ]]; then
      log "refusing to deploy: not owned by $me (run apply.sh --deploy-user again):"
      printf '%s\n' "$foreign"
      exit 3
    fi
  fi

  prev_sha="$(git rev-parse HEAD)"
  # Forward-only, like the deploy workflow: CI runs can finish out of order,
  # so never replace a live release with a commit it already contains.
  # ALLOW_ROLLBACK=1 is for a deliberate manual rollback.
  git fetch --quiet origin main
  if [[ "$new_sha" != "$prev_sha" && "${ALLOW_ROLLBACK:-0}" != 1 ]] \
     && git merge-base --is-ancestor "$new_sha" "$prev_sha" 2>/dev/null; then
    log "already at $prev_sha, which contains $new_sha; skipping older release"
    return 0
  fi
  echo "$prev_sha" > .previous-deploy-sha
  log "deploying $new_sha (previous $prev_sha)"
  checkout_sha "$new_sha"

  if [[ "$ROLE" == passive ]]; then
    # Keep the failover checkout current without turning the database
    # standby into a second public API host.
    priv disable
    log "checkout ready at $new_sha; $SERVICE remains disabled"
    return 0
  fi

  if [[ "${ENFORCE_MIGRATIONS:-0}" == 1 ]] \
     && ! migrations_ok; then
    log "unrecorded migrations for $NETWORK; restoring $prev_sha without restarting"
    checkout_sha "$prev_sha"
    exit 4
  fi

  priv restart
  if wait_healthy; then
    priv restart-also
    log "healthy at $new_sha"
    return 0
  fi

  log "failed readiness at $new_sha; rolling back to $prev_sha"
  checkout_sha "$prev_sha"
  priv restart
  if wait_healthy; then
    log "rollback to $prev_sha healthy"
  else
    log "rollback to $prev_sha ALSO unhealthy; manual intervention required"
  fi
  exit 1
}

case "$command" in
  status) status ;;
  deploy) deploy "${2:?deploy needs a commit sha}" ;;
  *) echo "usage: host.sh status | deploy <sha>" >&2; exit 64 ;;
esac
