'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const { mkdtempSync, writeFileSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const path = require('node:path');

const helper = path.resolve(__dirname, '../deploy/lib/near-key-health.sh');
const now = 1_796_600_000;
const DAY = 86_400;

const b64url = (obj) => Buffer.from(JSON.stringify(obj)).toString('base64url');
const jwt = (claims) => `${b64url({ alg: 'HS256', typ: 'JWT' })}.${b64url(claims)}.sig`;

function assess(key, { log, warnDays = 21 } = {}) {
  const dir = mkdtempSync(path.join(tmpdir(), 'near-key-'));
  const logPath = path.join(dir, 'sync-swaps.log');
  if (log !== undefined) writeFileSync(logPath, log);
  try {
    const result = spawnSync('bash', [helper, key, String(now), String(warnDays), logPath], { encoding: 'utf8' });
    assert.equal(result.status, 0, result.stderr);
    assert.ok(!result.stdout.includes(key), 'never prints the key');
    return result.stdout.trim().split('\n').filter(Boolean).map((line) => line.split('|'));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
const kinds = (lines) => lines.map(([kind]) => kind);

test('a key far from expiry reports its expiry only', () => {
  const lines = assess(jwt({ exp: now + 90 * DAY }));
  assert.deepEqual(kinds(lines), ['exp']);
  assert.equal(lines[0][1], String(now + 90 * DAY));
});

test('a key inside the warning window asks for a reminder with whole days left', () => {
  assert.deepEqual(assess(jwt({ exp: now + 21 * DAY + 60 })).at(-1), ['remind', '21']);
  assert.deepEqual(assess(jwt({ exp: now + 3600 })).at(-1), ['remind', '0']);
});

test('an expired key fails and is not merely reminded', () => {
  const lines = assess(jwt({ exp: now - 60 }));
  assert.deepEqual(kinds(lines), ['exp', 'fail']);
  assert.match(lines[1][1], /expired/);
});

test('a key without exp is accepted; an unreadable key fails', () => {
  assert.deepEqual(assess(jwt({ partner_id: 'x' })), []);
  assert.deepEqual(kinds(assess('not-a-jwt')), ['fail']);
  assert.deepEqual(kinds(assess('a.%%%.c')), ['fail']);
});

test('the last sync outcome decides whether NEAR rejected the key', () => {
  const key = jwt({ exp: now + 90 * DAY });
  const rejected = '[x] === Done. 5 swaps synced ===\nError: NEAR API 400 INVALID_TOKEN: Bad Request\n';
  const recovered = `${rejected}[y] === Done. 1813 swaps synced ===\n`;
  const other = '[x] === Done. 5 swaps synced ===\nError: NEAR API 400: Bad Request\n';
  assert.deepEqual(assess(key, { log: rejected }).at(-1), ['fail', 'Last swap sync: NEAR rejected the key (INVALID_TOKEN)']);
  assert.deepEqual(kinds(assess(key, { log: recovered })), ['exp']);
  assert.deepEqual(kinds(assess(key, { log: other })), ['exp']);
  assert.deepEqual(kinds(assess(key)), ['exp']);
});
