'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const script = fs.readFileSync(path.join(__dirname, '../deploy/check-ops-health.sh'), 'utf8');
const block = script.slice(script.indexOf('# --- API real-time bridge ---'), script.indexOf('mark_check "API realtime"'));

// The API answers only from the given attempt on, as during a restart.
function run(upFrom) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ops-realtime-'));
  try {
    const calls = path.join(dir, 'calls');
    const result = spawnSync('bash', ['-c', `set -euo pipefail
      failures=(); API_GRPC_STATUS_URL=x; API_REALTIME_RETRY_SECONDS=0
      curl() { echo >> "${calls}"; [[ "$(wc -l < "${calls}")" -ge ${upFrom} ]] || return 7; echo '{"connected":true}'; }
      jq() { grep -q '"connected":true' && echo true || echo false; }
      ${block}
      echo "$realtime_ok \${#failures[@]}"`], { encoding: 'utf8' });
    assert.equal(result.status, 0, result.stderr);
    return [result.stdout.trim(), fs.readFileSync(calls, 'utf8').length];
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}

test('an API restart does not fail the real-time check, an outage does', () => {
  assert.deepEqual(run(1), ['1 0', 1]);
  assert.deepEqual(run(3), ['1 0', 3]);
  assert.deepEqual(run(99), ['0 1', 7]);
});
