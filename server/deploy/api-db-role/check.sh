#!/bin/bash
# Usage: check.sh <database>. Logs in as zecblock_api over TCP to $PGHOST (default
# localhost, matching the API's DB_HOST; mainnet PostgreSQL listens on 127.0.0.1 only)
# and runs each statement inside BEGIN ... ROLLBACK. Nothing is committed.
set -uo pipefail
db="$1"
host="${PGHOST:-localhost}"
PGPASSWORD="$(sed -n 's/^DB_PASSWORD=//p' /etc/zecblock/api-db.env)"
export PGPASSWORD
# A failed login would make every line FAIL with an empty reason; stop and say why instead.
if ! login=$(psql -X -At -h "$host" -U zecblock_api -d "$db" -c "SELECT current_user" 2>&1); then
  echo "cannot log in as zecblock_api via $host: $(echo "$login" | head -1)"; exit 2
fi
run() { # expect sql
  local expect="$1" sql="$2" out
  out=$(psql -X -At -h "$host" -U zecblock_api -d "$db" -v ON_ERROR_STOP=1 -c "BEGIN" -c "$sql" -c "ROLLBACK" 2>&1)
  if [ $? -eq 0 ]; then got=allowed; else got=denied; fi
  if echo "$out" | grep -q "permission denied\|must be owner"; then got=denied; elif [ "$got" = denied ]; then got="error: $(echo "$out" | grep -m1 ERROR)"; fi
  [ "$got" = "$expect" ] && mark=PASS || mark=FAIL
  printf '%s  expect=%-7s got=%-7s %s\n' "$mark" "$expect" "$got" "${sql:0:90}"
}
# Reads the API does (sample) and the API's real write shapes.
run allowed "SELECT count(*) FROM (SELECT 1 FROM blocks ORDER BY height DESC LIMIT 5) s"
run allowed "SELECT count(*) FROM address_labels"
run allowed "SELECT pg_is_in_recovery(), pg_last_xact_replay_timestamp()"
run allowed "SELECT pg_advisory_xact_lock(hashtext('fork-monitor-register'))"
run allowed "INSERT INTO tip_reports (height, hash, node_id, ip_hash, is_match) VALUES (1, 'check', 'role-check', 'role-check', true)"
run allowed "INSERT INTO fork_monitor_nodes SELECT * FROM fork_monitor_nodes WHERE false ON CONFLICT (name) DO UPDATE SET tip = EXCLUDED.tip"
run allowed "UPDATE fork_monitor_nodes SET tip = tip WHERE false"
run allowed "DELETE FROM fork_monitor_nodes WHERE false"
if [ "$(psql -X -At -h "$host" -U zecblock_api -d "$db" -c "SELECT to_regclass('public.mempool_expiries') IS NOT NULL")" = t ]; then
  run allowed "INSERT INTO mempool_expiries (txid, expiry_height) VALUES (repeat('0', 64), 1) ON CONFLICT DO NOTHING"
  run denied "UPDATE mempool_expiries SET expiry_height = expiry_height WHERE false"
  run denied "DELETE FROM mempool_expiries WHERE false"
fi
# Tampering the role must not be able to do.
run denied "UPDATE address_labels SET label = label WHERE false"
run denied "INSERT INTO address_labels SELECT * FROM address_labels WHERE false"
run denied "DELETE FROM address_labels WHERE false"
run denied "UPDATE blocks SET hash = hash WHERE false"
run denied "DELETE FROM blocks WHERE false"
run denied "INSERT INTO transactions SELECT * FROM transactions WHERE false"
run denied "UPDATE exchange_flow_labels SET entity = entity WHERE false"
run denied "DELETE FROM tip_reports WHERE false"
run denied "TRUNCATE address_labels"
run denied "CREATE TABLE zecblock_api_probe (x int)"
run denied "ALTER TABLE address_labels ADD COLUMN zecblock_api_probe int"
run denied "SELECT setval('tip_reports_id_seq', 1)"
