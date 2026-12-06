#!/bin/bash
# Usage (root): check.sh <api unit> [port]
# Verifies a switched API from inside its own mount namespace, as its own
# uid. Every line must say PASS. Never prints secret values.
set -uo pipefail
unit="${1:?usage: check.sh <api unit> [port]}"; port="${2:-3001}"
CHECKOUT="${CHECKOUT:-/root/cipherscan}"
fails=0
mark() { if [[ "$1" == 0 ]]; then echo "PASS  $2"; else echo "FAIL  $2"; fails=$((fails+1)); fi; }
# yes <description> <command...>: PASS when the command succeeds; no: when it fails.
yes() { local d="$1"; shift; "$@" >/dev/null 2>&1; mark $? "$d"; }
no() { local d="$1"; shift; if "$@" >/dev/null 2>&1; then mark 1 "$d"; else mark 0 "$d"; fi; }

pid="$(systemctl show -p MainPID --value "$unit")"
[[ "$pid" =~ ^[1-9][0-9]*$ ]] || { echo "FAIL  $unit has no main process"; exit 1; }
uid="$(stat -c %u "/proc/$pid")"; gid="$(stat -c %g "/proc/$pid")"
user="$(id -un "$uid")"
yes "process $pid runs as $user (uid $uid)" test "$user" = zecblock-api
caps="$(awk '/^CapEff/{print $2}' "/proc/$pid/status")"
yes "no effective capabilities ($caps)" test "$caps" = 0000000000000000
yes "no_new_privs set" grep -q '^NoNewPrivs:[[:space:]]*1' "/proc/$pid/status"

# Run a command inside the API's mount namespace with the API's uid, gid and
# supplementary groups (nsenter -G alone would drop the latter).
groups="$(awk '/^Groups:/{$1=""; gsub(/^ +| +$/,""); gsub(/ +/,","); print}' "/proc/$pid/status")"
inside() { nsenter -t "$pid" -m -- setpriv --reuid="$uid" --regid="$gid" --groups="${groups:-$gid}" --inh-caps=-all -- "$@"; }
for f in "$CHECKOUT/server/api/.env" "$CHECKOUT/server/bot/.env" "$CHECKOUT/server/jobs/.env" "$CHECKOUT/server/indexer/.env" \
         /etc/zecblock/api-db.env /etc/zecblock/api.env /root/.ssh/authorized_keys /root/.pgpass /root/.bash_history \
         /var/lib/private/cipherscan/canary/metadata.json /var/lib/cipherscan-subsidy-allocations/state.json /var/lib/cipherscan-subsidy-allocations/health.json \
         /etc/shadow /etc/sudoers; do
  no "cannot read $f" inside cat "$f"
done
for f in "$CHECKOUT/server/api/server.js" "$CHECKOUT/server/api/node_modules/pg/package.json" "$CHECKOUT/node_modules/dotenv/package.json"; do
  yes "can read $f" inside cat "$f"
done
for f in /var/lib/cipherscan/attestations/snapshot.json /var/lib/cipherscan/canary-observations/snapshot.json /var/lib/cipherscan-subsidy-allocations/health-api.json; do
  [[ -e "$f" ]] || { echo "SKIP  $f absent on this host"; continue; }
  yes "can read $f" inside cat "$f"
done
no "cannot write the checkout" inside touch "$CHECKOUT/server/api/.write-probe"
no "cannot write /etc" inside touch /etc/zecblock-write-probe
yes "can write /var/lib/zecblock-api" inside sh -c 'f=/var/lib/zecblock-api/.write-probe; touch "$f" && rm -f "$f"' 
no "other processes are invisible (/proc/1)" inside ls /proc/1/environ

# Environment: zecblock_api login, no writer password, values equal to .env.
node="$(systemctl show -p ExecStart --value "$unit" | sed -n 's/.*path=\([^ ;]*\).*/\1/p' | head -1)"
"${node:-node}" - "$pid" "$CHECKOUT/server/api/.env" <<'EOF'
const fs = require('fs');
const [pid, envPath] = process.argv.slice(2);
const dotenv = require(require.resolve('dotenv', { paths: [require('path').dirname(envPath)] }));
const source = dotenv.parse(fs.readFileSync(envPath));
const live = Object.fromEntries(fs.readFileSync(`/proc/${pid}/environ`, 'utf8').split('\0').filter(Boolean)
  .map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]));
const say = (ok, msg) => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${msg}`); if (!ok) process.exitCode = 1; };
say(live.DB_USER === 'zecblock_api', `process DB_USER is ${live.DB_USER}`);
const pw = source.DB_PASSWORD || '';
const leaked = pw && Object.entries(live).filter(([, v]) => v.includes(pw) || v.includes(encodeURIComponent(pw))).map(([k]) => k);
say(pw && leaked.length === 0, `writer password in no environment variable${leaked.length ? ` (found in ${leaked.join(',')})` : ''}`);
const skip = new Set(['DB_USER', 'DB_PASSWORD', 'NODE_PATH', 'REPLICA_DATABASE_URL', 'NODE_ENV']);
// apply.sh points the API at its readable copy of the node RPC cookie.
const cookieCopy = '/run/zecblock-api-cookie/cookie';
if (source.ZEBRA_RPC_COOKIE_FILE && fs.existsSync(cookieCopy)) {
  skip.add('ZEBRA_RPC_COOKIE_FILE');
  say(live.ZEBRA_RPC_COOKIE_FILE === cookieCopy, `node RPC cookie read from ${live.ZEBRA_RPC_COOKIE_FILE}`);
}
const differ = Object.keys(source).filter((k) => !skip.has(k) && live[k] !== source[k]);
say(differ.length === 0, `remaining settings equal server/api/.env${differ.length ? ` (differ: ${differ.join(',')})` : ''}`);
if (source.REPLICA_DATABASE_URL) say(new URL(live.REPLICA_DATABASE_URL || 'x:').username === 'zecblock_api', 'replica login is zecblock_api');
EOF
[[ $? == 0 ]] || fails=$((fails+1))

# Service-level checks.
deep="$(curl -s -m 10 -o /tmp/api-user-deep.json -w '%{http_code}' "http://127.0.0.1:$port/health/deep")"
overall="$(grep -o '"status":"[a-z]*"' /tmp/api-user-deep.json | head -1)"
yes "/health/deep HTTP $deep ($overall)" test "$deep" = 200
if grep -q subsidy_allocations /tmp/api-user-deep.json; then
  yes "subsidy allocation health readable (up)" grep -q '"subsidy_allocations":{"status":"up"' /tmp/api-user-deep.json
fi
att="$(curl -s -m 10 "http://127.0.0.1:$port/api/network/attestations" | grep -o '"available":[a-z]*' | head -1)"
if [[ -e /var/lib/cipherscan/attestations/snapshot.json ]]; then yes "attestations snapshot served ($att)" test "$att" = '"available":true'; fi
db="$(sed -n 's/^DB_NAME=//p' /etc/zecblock/api.env | tr -d "\"'")"
roles="$(sudo -u postgres psql -qtAX -d "$db" -c "SELECT string_agg(DISTINCT usename, ',') FROM pg_stat_activity WHERE application_name='cipherscan-api'" 2>/dev/null)"
yes "PostgreSQL sessions of the API: ${roles:-none}" test "$roles" = zecblock_api
echo "info  systemd-analyze security: $(systemd-analyze security "$unit" 2>/dev/null | tail -1)"
echo "result: $fails failure(s)"
exit $(( fails > 0 ))
