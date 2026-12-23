#!/usr/bin/env bash
set -euo pipefail

# shellcheck source=server/deploy/lib/indexer-progress-health.sh
source "$(dirname "${BASH_SOURCE[0]}")/lib/indexer-progress-health.sh"
# shellcheck source=server/deploy/lib/near-key-health.sh
source "$(dirname "${BASH_SOURCE[0]}")/lib/near-key-health.sh"
# shellcheck source=server/deploy/lib/job-failures.sh
source "$(dirname "${BASH_SOURCE[0]}")/lib/job-failures.sh"

# General ops health check: disk, backups, pgBackRest, WAL, Redis,
# PostgreSQL pool, indexer lag, replication lag, replica connectivity,
# and node sync. Complements cipherscan-rust/deploy/check-indexer-health.sh.
#
# Alert dedup/cooldown: only re-alert on a NEW failure signature or after
# the cooldown elapses, and send a single recovery message when all pass.

STATE_DIR="${OPS_HEALTH_STATE_DIR:-/var/lib/cipherscan-ops-health}"
STATE_FILE="${STATE_DIR}/health-alert-state.env"
ALERT_COOLDOWN_SECONDS="${OPS_HEALTH_ALERT_COOLDOWN_SECONDS:-1800}"

DISK_WARN_PCT="${OPS_HEALTH_DISK_WARN_PCT:-90}"
DISK_PATHS="${OPS_HEALTH_DISK_PATHS:-/ /mnt/data}"

PGBACKREST_STANZA="${PGBACKREST_STANZA:-zcash_explorer_mainnet}"
PGBACKREST_MAX_BACKUP_AGE_HOURS="${OPS_HEALTH_PGBACKREST_MAX_BACKUP_AGE_HOURS:-30}"
PGBACKREST_MAX_WAL_AGE_MINUTES="${OPS_HEALTH_PGBACKREST_MAX_WAL_AGE_MINUTES:-30}"

REDIS_HOST="${REDIS_HOST:-127.0.0.1}"
REDIS_PORT="${REDIS_PORT:-6379}"

PG_DATABASE="${PG_DATABASE:-zcash_explorer_mainnet}"
PG_CONN_WARN_PCT="${OPS_HEALTH_PG_CONN_WARN_PCT:-80}"

INDEXER_MAX_LAG="${OPS_HEALTH_INDEXER_MAX_LAG:-3}"
INDEXER_MAX_HEARTBEAT_AGE_SECONDS="${OPS_HEALTH_INDEXER_MAX_HEARTBEAT_AGE_SECONDS:-600}"

REPLICA_HOST="${REPLICA_HOST:-}"
REPLICATION_MAX_LAG_SECONDS="${OPS_HEALTH_REPLICATION_MAX_LAG_SECONDS:-60}"

NODE_RPC_URL="${NODE_RPC_URL:-http://127.0.0.1:8232}"
NODE_COOKIE_FILE="${NODE_COOKIE_FILE:-/root/.cache/zebra/.cookie}"
NODE_MAX_LAG_BLOCKS="${OPS_HEALTH_NODE_MAX_LAG_BLOCKS:-5}"
API_GRPC_STATUS_URL="${API_GRPC_STATUS_URL:-http://127.0.0.1:3001/api/grpc-status}"

# NEAR Intents explorer key (cross-chain swap sync). Read from the API .env the
# unit already loads; the check is skipped on hosts without a key.
NEAR_KEY_WARN_DAYS="${OPS_HEALTH_NEAR_KEY_WARN_DAYS:-21}"
SWAP_SYNC_LOG="${OPS_HEALTH_SWAP_SYNC_LOG:-/var/log/cipherscan/sync-swaps.log}"

# Minutes a scheduled job may keep failing before it counts here.
JOB_FAILED_MINUTES="${OPS_HEALTH_JOB_FAILED_MINUTES:-180}"

TELEGRAM_BOT_TOKEN="${TELEGRAM_BOT_TOKEN:-}"
TELEGRAM_CHAT_ID="${TELEGRAM_CHAT_ID:-}"
TELEGRAM_API_BASE="${TELEGRAM_API_BASE:-https://api.telegram.org}"
# "off" once the fleet monitor alerts from the metrics below (cipherscan-rust
# deploy/monitoring, rules OpsCheckFailing/OpsCheckDegraded/OpsHealthCheckStale).
TELEGRAM_ALERTS="${OPS_HEALTH_TELEGRAM_ALERTS:-on}"
# node_exporter textfile collector directory; empty disables metrics.
METRICS_DIR="${OPS_HEALTH_METRICS_DIR-/var/lib/prometheus/node-exporter}"
HOST_LABEL="$(hostname -f 2>/dev/null || hostname)"

mkdir -p "${STATE_DIR}"

if [[ "${TELEGRAM_ALERTS}" != "on" && "${TELEGRAM_ALERTS}" != "off" ]]; then
  echo "OPS_HEALTH_TELEGRAM_ALERTS must be on or off" >&2
  exit 2
fi
if [[ "${TELEGRAM_ALERTS}" == "on" && ( -z "${TELEGRAM_BOT_TOKEN}" || -z "${TELEGRAM_CHAT_ID}" ) ]]; then
  echo "TELEGRAM_BOT_TOKEN and TELEGRAM_CHAT_ID must be set (or OPS_HEALTH_TELEGRAM_ALERTS=off)" >&2
  exit 2
fi

send_telegram() {
  local message="$1"
  [[ "${TELEGRAM_ALERTS}" == "on" ]] || return 0
  curl -fsS -X POST \
    "${TELEGRAM_API_BASE}/bot${TELEGRAM_BOT_TOKEN}/sendMessage" \
    --data-urlencode "chat_id=${TELEGRAM_CHAT_ID}" \
    --data-urlencode "text=${message}" \
    --data-urlencode "parse_mode=HTML" \
    --data-urlencode "disable_web_page_preview=true" \
    >/dev/null
}

previous_status="unknown"
previous_fingerprint=""
previous_alert_at=0
# shellcheck disable=SC1090
[[ -f "${STATE_FILE}" ]] && source "${STATE_FILE}"

persist_state() {
  cat > "${STATE_FILE}" <<EOF
previous_status=$1
previous_fingerprint=$2
previous_alert_at=$3
EOF
}

# Track all check names and their pass/fail for the formatted summary
declare -A check_results
failures=()
indexer_failure_codes=()

mark_check() {
  local name="$1"
  local passed="$2"
  check_results["${name}"]="${passed}"
}

# --- Disk space ---
disk_ok=1
for path in ${DISK_PATHS}; do
  if [[ -d "${path}" ]]; then
    usage_pct="$(df -P "${path}" | awk 'NR==2 {gsub("%","",$5); print $5}')"
    if [[ "${usage_pct}" =~ ^[0-9]+$ ]] && (( usage_pct >= DISK_WARN_PCT )); then
      failures+=("Disk ${path} at ${usage_pct}%")
      disk_ok=0
    fi
  fi
done
mark_check "Disk" "${disk_ok}"

# --- pgBackRest backup age ---
pgbackrest_ok=1
if command -v pgbackrest >/dev/null 2>&1 && command -v jq >/dev/null 2>&1; then
  pgbackrest_json="$(sudo -u postgres pgbackrest --stanza="${PGBACKREST_STANZA}" info --output=json 2>&1 || true)"
  stanza_status_code="$(echo "${pgbackrest_json}" | jq -r '.[0].status.code' 2>/dev/null || echo "")"
  if [[ "${stanza_status_code}" != "0" ]]; then
    failures+=("pgBackRest stanza not ok (code=${stanza_status_code:-unknown})")
    pgbackrest_ok=0
  else
    latest_backup_stop="$(echo "${pgbackrest_json}" | jq -r '.[0].backup[-1].timestamp.stop' 2>/dev/null || echo "")"
    if [[ "${latest_backup_stop}" =~ ^[0-9]+$ ]]; then
      now_epoch="$(date -u +%s)"
      pgbackrest_age_hours=$(( (now_epoch - latest_backup_stop) / 3600 ))
      if (( pgbackrest_age_hours >= PGBACKREST_MAX_BACKUP_AGE_HOURS )); then
        failures+=("pgBackRest backup ${pgbackrest_age_hours}h old (max ${PGBACKREST_MAX_BACKUP_AGE_HOURS}h)")
        pgbackrest_ok=0
      fi
    else
      failures+=("Cannot read pgBackRest backup timestamp")
      pgbackrest_ok=0
    fi
  fi
else
  failures+=("pgbackrest or jq not installed")
  pgbackrest_ok=0
fi
mark_check "Backup" "${pgbackrest_ok}"

# --- Redis ---
redis_ok=1
if command -v redis-cli >/dev/null 2>&1; then
  redis_reply="$(redis-cli -h "${REDIS_HOST}" -p "${REDIS_PORT}" ping 2>&1 || true)"
  if [[ "${redis_reply}" != "PONG" ]]; then
    failures+=("Redis ping failed")
    redis_ok=0
  fi
else
  failures+=("redis-cli not found")
  redis_ok=0
fi
mark_check "Redis" "${redis_ok}"

# --- PostgreSQL connections + WAL archiving + indexer lag ---
pg_ok=1
wal_ok=1
indexer_ok=1
if command -v psql >/dev/null 2>&1; then
  pg_stats="$(sudo -u postgres psql -d "${PG_DATABASE}" -Atc \
    "SELECT (SELECT count(*) FROM pg_stat_activity), (SELECT setting FROM pg_settings WHERE name = 'max_connections')" \
    2>&1 || true)"
  if [[ "${pg_stats}" =~ ^([0-9]+)\|([0-9]+)$ ]]; then
    active="${BASH_REMATCH[1]}"
    max_conn="${BASH_REMATCH[2]}"
    conn_pct=$(( active * 100 / max_conn ))
    if (( conn_pct >= PG_CONN_WARN_PCT )); then
      failures+=("PG connections ${active}/${max_conn} (${conn_pct}%)")
      pg_ok=0
    fi
  else
    failures+=("Cannot read PG connection stats")
    pg_ok=0
  fi

  # --- WAL archiving freshness ---
  # Query returns: archive_mode | failed_count | seconds_since_last_archive | 1_if_last_failure_is_newer_than_last_success
  archiver_stats="$(sudo -u postgres psql -d "${PG_DATABASE}" -Atc \
    "SELECT (SELECT setting FROM pg_settings WHERE name = 'archive_mode'), failed_count, COALESCE(EXTRACT(EPOCH FROM (now() - last_archived_time))::bigint, -1), CASE WHEN last_failed_time > last_archived_time THEN 1 ELSE 0 END FROM pg_stat_archiver" \
    2>&1 || true)"
  if [[ "${archiver_stats}" =~ ^([a-z]+)\|([0-9]+)\|(-?[0-9]+)\|([01])$ ]]; then
    archive_mode="${BASH_REMATCH[1]}"
    archive_failed_count="${BASH_REMATCH[2]}"
    archive_age_seconds="${BASH_REMATCH[3]}"
    archive_failing_now="${BASH_REMATCH[4]}"
    if [[ "${archive_mode}" != "on" && "${archive_mode}" != "always" ]]; then
      failures+=("WAL archive_mode '${archive_mode}' (not on)")
      wal_ok=0
    elif (( archive_age_seconds >= 0 )) && (( archive_age_seconds > PGBACKREST_MAX_WAL_AGE_MINUTES * 60 )); then
      failures+=("Last WAL archive $((archive_age_seconds / 60))m ago (max ${PGBACKREST_MAX_WAL_AGE_MINUTES}m)")
      wal_ok=0
    fi
    if (( archive_failing_now == 1 )) && (( archive_failed_count > 0 )); then
      failures+=("WAL archiver: ${archive_failed_count} failed attempts")
      wal_ok=0
    fi
  else
    failures+=("Cannot read pg_stat_archiver")
    wal_ok=0
  fi

  # --- Indexer lag ---
  lag_stats="$(sudo -u postgres psql -d "${PG_DATABASE}" -Atc \
    "SELECT
       (SELECT value::bigint FROM indexer_state WHERE key = 'last_indexed_height'),
       (SELECT value::bigint FROM indexer_state WHERE key = 'last_seen_rpc_tip'),
       (SELECT value::bigint FROM indexer_state WHERE key = 'last_success_at'),
       (SELECT value::bigint FROM indexer_state WHERE key = 'last_tip_check_at'),
       COALESCE((SELECT value FROM indexer_state WHERE key = 'pending_work_since'), 'none')" \
    2>&1 || true)"
  if [[ "${lag_stats}" =~ ^([0-9]+)\|([0-9]+)\|([0-9]+)\|([0-9]+)\|([0-9]+|none)$ ]]; then
    progress_assessment="$(assess_indexer_progress \
      "${BASH_REMATCH[1]}" "${BASH_REMATCH[2]}" "${BASH_REMATCH[3]}" \
      "${BASH_REMATCH[4]}" "${BASH_REMATCH[5]}" "$(date -u +%s)" \
      "${INDEXER_MAX_LAG}" "${INDEXER_MAX_HEARTBEAT_AGE_SECONDS}")"
    while IFS='|' read -r code detail; do
      [[ -z "${code}" ]] && continue
      failures+=("${detail}")
      indexer_failure_codes+=("${code}")
      indexer_ok=0
    done <<< "${progress_assessment}"
  else
    failures+=("Cannot read indexer_state")
    indexer_ok=0
  fi
else
  failures+=("psql not found")
  pg_ok=0
  wal_ok=0
  indexer_ok=0
fi
mark_check "PG pool" "${pg_ok}"
mark_check "WAL" "${wal_ok}"
mark_check "Indexer" "${indexer_ok}"

# --- Replication lag (HA check) ---
replication_ok=1
if command -v psql >/dev/null 2>&1; then
  repl_stats="$(sudo -u postgres psql -d "${PG_DATABASE}" -Atc \
    "SELECT count(*), COALESCE(MAX(EXTRACT(EPOCH FROM replay_lag))::bigint, 0) FROM pg_stat_replication" \
    2>&1 || true)"
  if [[ "${repl_stats}" =~ ^([0-9]+)\|([0-9]+)$ ]]; then
    repl_count="${BASH_REMATCH[1]}"
    repl_lag_sec="${BASH_REMATCH[2]}"
    if (( repl_count == 0 )); then
      failures+=("No active replication slots")
      replication_ok=0
    elif (( repl_lag_sec > REPLICATION_MAX_LAG_SECONDS )); then
      failures+=("Replication lag ${repl_lag_sec}s (max ${REPLICATION_MAX_LAG_SECONDS}s)")
      replication_ok=0
    fi
  else
    failures+=("Cannot read pg_stat_replication")
    replication_ok=0
  fi
fi
mark_check "Replication" "${replication_ok}"

# --- Replica connectivity (HA check) ---
replica_ok=1
if [[ -n "${REPLICA_HOST}" ]]; then
  if command -v pg_isready >/dev/null 2>&1; then
    if ! pg_isready -h "${REPLICA_HOST}" -t 5 >/dev/null 2>&1; then
      failures+=("Replica ${REPLICA_HOST} unreachable")
      replica_ok=0
    fi
  else
    failures+=("pg_isready not found")
    replica_ok=0
  fi
else
  replica_ok=1
fi
mark_check "Replica" "${replica_ok}"

# --- Node sync (HA check) ---
node_ok=1
rpc_auth_args=()
if [[ -f "${NODE_COOKIE_FILE}" ]]; then
  rpc_auth_args=(-u "$(cat "${NODE_COOKIE_FILE}")")
fi
if command -v curl >/dev/null 2>&1; then
  node_height="$(curl -sf --max-time 5 "${rpc_auth_args[@]}" -X POST "${NODE_RPC_URL}" \
    -H 'Content-Type: application/json' \
    -d '{"jsonrpc":"1.0","id":"health","method":"getblockcount","params":[]}' 2>/dev/null \
    | jq -r '.result // empty' 2>/dev/null || echo "")"
  if [[ "${node_height}" =~ ^[0-9]+$ ]]; then
    if command -v psql >/dev/null 2>&1; then
      db_tip="$(sudo -u postgres psql -d "${PG_DATABASE}" -Atc \
        "SELECT COALESCE((SELECT value::bigint FROM indexer_state WHERE key = 'last_indexed_height'), 0)" \
        2>&1 || echo "0")"
      if [[ "${db_tip}" =~ ^[0-9]+$ ]]; then
        node_delta=$(( node_height - db_tip ))
        if (( node_delta < 0 )); then node_delta=$(( -node_delta )); fi
        if (( node_delta > NODE_MAX_LAG_BLOCKS )); then
          failures+=("Node sync delta ${node_delta} blocks (node ${node_height}, db ${db_tip})")
          node_ok=0
        fi
      fi
    fi
  else
    failures+=("Node RPC unreachable")
    node_ok=0
  fi
fi
mark_check "Node sync" "${node_ok}"

# --- API real-time bridge ---
realtime_ok=1
if command -v curl >/dev/null 2>&1 && command -v jq >/dev/null 2>&1; then
  # A deployment restarts the API for some seconds. This check runs every ten
  # minutes, so a single miss would stand as an urgent alert until the next run.
  for realtime_attempt in 1 2 3 4 5 6 7; do
    realtime_status="$(curl -fsS --max-time 5 "${API_GRPC_STATUS_URL}" 2>/dev/null || true)"
    realtime_connected="$(printf '%s' "${realtime_status}" | jq -r '.connected // false' 2>/dev/null || echo "false")"
    [[ "${realtime_connected}" == "true" || "${realtime_attempt}" == 7 ]] && break
    sleep "${API_REALTIME_RETRY_SECONDS:-5}"
  done
  if [[ "${realtime_connected}" != "true" ]]; then
    failures+=("API gRPC real-time bridge disconnected")
    realtime_ok=0
  fi
else
  failures+=("curl or jq not found for API real-time check")
  realtime_ok=0
fi
mark_check "API realtime" "${realtime_ok}"

timestamp="$(date -u '+%Y-%m-%d %H:%M:%S UTC')"
now="$(date +%s)"

# --- NEAR Intents key (cross-chain swap sync) ---
# Expired, unreadable or rejected key -> failure (urgent, repeats).
# Valid key expiring within NEAR_KEY_WARN_DAYS -> one reminder a day, not a failure.
near_key_exp=""
if [[ -n "${NEAR_INTENTS_API_KEY:-}" ]]; then
  near_key_ok=1
  while IFS='|' read -r kind a b; do
    case "${kind}" in
      exp) near_key_exp="${a}"; near_key_exp_utc="${b}" ;;
      fail) failures+=("${a}"); near_key_ok=0 ;;
      remind)
        reminder_file="${STATE_DIR}/near-key-reminder"
        today="$(date -u +%F)"
        if [[ "$(cat "${reminder_file}" 2>/dev/null || true)" != "${today}" ]]; then
          if (( a == 0 )); then when="today"; elif (( a == 1 )); then when="in 1 day"; else when="in ${a} days"; fi
          if send_telegram "$(cat <<EOF
⚠️ <b>NEAR Intents key expires ${when}</b>
📍 ${HOST_LABEL}
Cross-chain swap sync stops when it expires (${near_key_exp_utc}).
Make a new key at partners.near-intents.org, put it in <code>NEAR_INTENTS_API_KEY</code> in <code>/root/cipherscan/server/api/.env</code>, then <code>systemctl restart zcash-api-mainnet</code>.
<i>Reminder once a day until replaced.</i>
EOF
)"; then
            printf '%s\n' "${today}" > "${reminder_file}"
          fi
        fi
        ;;
    esac
  done <<< "$(assess_near_key "${NEAR_INTENTS_API_KEY}" "${now}" "${NEAR_KEY_WARN_DAYS}" "${SWAP_SYNC_LOG}")"
  mark_check "NEAR key" "${near_key_ok}"
fi

# --- Scheduled jobs ---
jobs_ok=1
if command -v systemctl >/dev/null 2>&1; then
  while IFS='|' read -r unit _; do
    [[ -n "${unit}" ]] || continue
    failures+=("Job ${unit} has kept failing")
    jobs_ok=0
  done <<< "$(list_failed_jobs | assess_job_failures "${STATE_DIR}/job-failures" "${now}" "${JOB_FAILED_MINUTES}")"
fi
mark_check "Jobs" "${jobs_ok}"

total_checks="${#check_results[@]}"
passing=0
for k in "${!check_results[@]}"; do
  if [[ "${check_results[$k]}" == "1" ]]; then
    (( passing++ )) || true
  fi
done
failing=$(( total_checks - passing ))

# Metrics for the fleet monitor: one 0/1 series per check that ran, with a
# stable slug and a display name; no failure details (they change every run
# and can include paths). Written atomically; never fatal.
check_slug() {
  case "$1" in
    "Disk") echo "disk|Disk" ;;
    "Backup") echo "backup|Backup" ;;
    "WAL") echo "wal|WAL archiving" ;;
    "Redis") echo "redis|Redis" ;;
    "PG pool") echo "pg_pool|PostgreSQL pool" ;;
    "Indexer") echo "indexer|Indexer" ;;
    "Replication") echo "replication|Replication" ;;
    "Replica") echo "replica|Replica" ;;
    "Node sync") echo "node_sync|Node sync" ;;
    "API realtime") echo "api_realtime|API real-time bridge" ;;
    "NEAR key") echo "near_key|NEAR Intents key" ;;
    "Jobs") echo "jobs|Scheduled jobs" ;;
    *) return 1 ;;
  esac
}
write_metrics() {
  [[ -n "${METRICS_DIR}" && -d "${METRICS_DIR}" ]] || return 0
  local tmp="${METRICS_DIR}/.zecblock_ops_health.prom.$$" name slug label
  {
    echo "# HELP zecblock_ops_check_ok 1 if the check passed in the last ops health run."
    echo "# TYPE zecblock_ops_check_ok gauge"
    for name in "${!check_results[@]}"; do
      label="$(check_slug "${name}")" || continue
      slug="${label%%|*}"
      printf 'zecblock_ops_check_ok{check="%s",name="%s"} %s\n' "${slug}" "${label#*|}" "${check_results[${name}]}"
    done
    echo "# HELP zecblock_ops_health_last_run_timestamp_seconds Unix time of the last ops health run."
    echo "# TYPE zecblock_ops_health_last_run_timestamp_seconds gauge"
    echo "zecblock_ops_health_last_run_timestamp_seconds ${now}"
    if [[ "${near_key_exp}" =~ ^[0-9]+$ ]]; then
      echo "# HELP zecblock_near_key_expiry_timestamp_seconds Unix time the NEAR Intents explorer key expires."
      echo "# TYPE zecblock_near_key_expiry_timestamp_seconds gauge"
      echo "zecblock_near_key_expiry_timestamp_seconds ${near_key_exp}"
    fi
  } > "${tmp}" 2>/dev/null && mv -f "${tmp}" "${METRICS_DIR}/zecblock_ops_health.prom" || rm -f "${tmp}"
}
write_metrics

# Plain-language meaning and next step for each failing check (reader may not be a sysadmin).
explain_check() {
  case "$1" in
    "Disk") echo "Disk space is running low. If it fills up, the database stops writing. Free space today (old logs, old backups) or resize the disk." ;;
    "Backup") echo "Database backups are missing or too old. The site still works, but data could be lost if the server died. Check with <code>pgbackrest info</code>." ;;
    "WAL") echo "Continuous database backup (WAL archiving) is falling behind. Same risk as missing backups. Check <code>pgbackrest info</code> and free disk space." ;;
    "Redis") echo "Redis (the API's fast cache) is not answering, so the API may be slow or failing. Usually fixed by <code>systemctl restart redis-server</code>." ;;
    "PG pool") echo "The database has too many open connections and may start refusing requests. Restarting the API usually frees them." ;;
    "Indexer") echo "The indexer is behind or stuck, so new blocks may not appear on the site. Look at <code>journalctl -u cipherscan-indexer -n 100</code>." ;;
    "Replication") echo "The standby copy of the database is lagging or disconnected. The site works, but the backup copy is out of date." ;;
    "Replica") echo "The standby database server cannot be reached. The site works, but we could not switch over if the main one failed." ;;
    "Node sync") echo "The Zcash node is unreachable or far from our database's latest block, so new blocks may be late on the site. Check the node with <code>systemctl status zakurad</code>." ;;
    "NEAR key") echo "The NEAR Intents key used for cross-chain swaps is expired or rejected, so the cross-chain page gets no new swaps. Make a new key at partners.near-intents.org, set <code>NEAR_INTENTS_API_KEY</code> in <code>/root/cipherscan/server/api/.env</code> and restart <code>zcash-api-mainnet</code>." ;;
    "Jobs") echo "A scheduled job keeps failing, so part of the site shows old data. Read its log with <code>journalctl -u NAME -n 50</code>. If it is cipherscan-analytics-freshness, the log lists the stale jobs under <code>jobs.stale</code>." ;;
    "API realtime") echo "The live block feed to the website is disconnected, so pages may not update in real time. Restarting the API usually reconnects it." ;;
    *) echo "See the details below." ;;
  esac
}

html_escape() { sed -e 's/&/\&amp;/g' -e 's/</\&lt;/g' -e 's/>/\&gt;/g'; }

CHECK_NAMES=("Disk" "Backup" "WAL" "Redis" "PG pool" "Indexer" "Replication" "Replica" "Node sync" "API realtime" "NEAR key" "Jobs")

if (( ${#failures[@]} == 0 )); then
  if [[ "${previous_status}" == "unhealthy" ]]; then
    send_telegram "$(cat <<EOF
✅ <b>Fixed: server health checks</b>
📍 ${HOST_LABEL}
All ${total_checks} checks are passing again (${timestamp}). Nothing to do.
EOF
)"
  fi
  persist_state "healthy" "" "${now}"
  exit 0
fi

# Clock ages change on every poll; fingerprint their failure categories instead.
# Preserve the existing signatures for all other operational checks.
summary="$(for failure in "${failures[@]}"; do
  [[ "${failure}" == Indexer\ * ]] || printf '%s\n' "${failure}"
done
printf '%s\n' "${indexer_failure_codes[@]}")"
fingerprint="$(printf '%s' "${summary}" | shasum -a 256 | awk '{print $1}')"

should_alert=0
if [[ "${previous_status}" != "unhealthy" ]]; then
  should_alert=1
elif [[ "${previous_fingerprint}" != "${fingerprint}" ]]; then
  should_alert=1
elif (( now - previous_alert_at >= ALERT_COOLDOWN_SECONDS )); then
  should_alert=1
fi

if (( should_alert == 1 )); then
  explanations=""
  for name in "${CHECK_NAMES[@]}"; do
    if [[ -n "${check_results[${name}]+x}" && "${check_results[${name}]}" != "1" ]]; then
      explanations+="❌ <b>${name}</b>: $(explain_check "${name}")"$'\n'
    fi
  done

  failure_details=""
  for f in "${failures[@]}"; do
    failure_details+="• $(printf '%s' "${f}" | html_escape)"$'\n'
  done

  if (( failing == 1 )); then headline="1 health check failing"; else headline="${failing} health checks failing"; fi
  send_telegram "$(cat <<EOF
🔴 <b>${headline}</b>
📍 ${HOST_LABEL} · ${passing} of ${total_checks} checks OK

${explanations}
Technical details:
${failure_details}
<i>${timestamp} · repeats while it lasts</i>
EOF
)"
  persist_state "unhealthy" "${fingerprint}" "${now}"
else
  persist_state "unhealthy" "${previous_fingerprint}" "${previous_alert_at}"
fi

exit 1
