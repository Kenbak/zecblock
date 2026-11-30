'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { assessIndexerFreshness, readIndexerFreshness } = require('../api/lib/indexer-freshness');

const now = 1_793_150_000;
const helper = path.resolve(__dirname, '../deploy/lib/indexer-progress-health.sh');
const base = { indexed: 100, tip: 100, success: now - 30, poll: now - 5, pending: 'none' };
const state = c => ({
  last_indexed_height: String(c.indexed), last_seen_rpc_tip: String(c.tip),
  last_success_at: String(c.success), last_tip_check_at: String(c.poll),
  pending_work_since: c.pending,
});
const shell = c => spawnSync('bash', [helper, ...[c.indexed, c.tip, c.success, c.poll, c.pending, now, 3, 600].map(String)], { encoding: 'utf8' })
  .stdout.trim().split('\n').filter(Boolean).map(l => l.split('|')[0]);

const cases = {
  'caught up and polling': base,
  'quiet chain for an hour, still polling': { ...base, success: now - 3600 },
  'writer stopped polling (testnet 2026-11-26 shape)': { ...base, tip: 100, poll: now - 2 * 86400, success: now - 2 * 86400 },
  'pending blocks without progress': { ...base, tip: 110, pending: String(now - 900), success: now - 1000 },
  'one pending block just arrived': { ...base, tip: 101, pending: String(now - 20) },
  'lag beyond budget': { ...base, tip: 120, pending: String(now - 10) },
  'pending without a work clock': { ...base, tip: 101 },
  'future heartbeat': { ...base, poll: now + 60 },
  'zero pending clock while caught up': { ...base, pending: '0' },
  'all-zero pending clock while caught up': { ...base, pending: '000' },
  'missing pending clock while caught up': { ...base, pending: '' },
  'zero pending clock with lag': { ...base, tip: 110, pending: '0' },
};

for (const [name, c] of Object.entries(cases)) {
  test(`matches the ops monitor: ${name}`, () => {
    const js = assessIndexerFreshness(state(c), now).reasons;
    assert.deepEqual(js, shell(c));
  });
}

test('fresh writer reports ages and heights', () => {
  const r = assessIndexerFreshness(state(base), now);
  assert.equal(r.status, 'fresh');
  assert.deepEqual(r.reasons, []);
  assert.equal(r.heartbeat_age_seconds, 5);
  assert.equal(r.last_block_age_seconds, 30);
  assert.equal(r.indexed_height, 100);
  assert.equal(r.observed_tip, 100);
});

test('the 48-hour stall is stale', () => {
  const r = assessIndexerFreshness(state(cases['writer stopped polling (testnet 2026-11-26 shape)']), now);
  assert.equal(r.status, 'stale');
  assert.ok(r.reasons.includes('tip_heartbeat_stale'));
  assert.equal(r.heartbeat_age_seconds, 2 * 86400);
});

test('only the literal none clears pending work', () => {
  const caughtUp = state(base);
  assert.equal(assessIndexerFreshness(caughtUp, now).status, 'fresh');
  for (const pending of ['0', '000']) {
    assert.deepEqual(assessIndexerFreshness({ ...caughtUp, pending_work_since: pending }, now).reasons, ['pending_clock_invalid'], pending);
  }
  for (const pending of [null, undefined, '']) {
    assert.deepEqual(assessIndexerFreshness({ ...caughtUp, pending_work_since: pending }, now).reasons, ['invalid_state'], String(pending));
  }
  const withoutKey = { ...caughtUp };
  delete withoutKey.pending_work_since;
  assert.deepEqual(assessIndexerFreshness(withoutKey, now).reasons, ['invalid_state']);
});

test('missing or malformed state is stale, never fresh', () => {
  assert.deepEqual(assessIndexerFreshness({}, now).reasons, ['invalid_state']);
  assert.equal(assessIndexerFreshness({ ...state(base), last_tip_check_at: 'abc' }, now).status, 'stale');
  assert.equal(assessIndexerFreshness({ ...state(base), last_success_at: null }, now).last_block_age_seconds, null);
});

test('an absent pending row is cleared work, as in the ops monitor SQL', async () => {
  const rowsOf = s => ({ query: async () => ({ rows: Object.entries(s).map(([key, value]) => ({ key, value })) }) });
  const absent = { ...state(base) };
  delete absent.pending_work_since;
  assert.equal((await readIndexerFreshness(rowsOf(absent), now)).status, 'fresh');
  assert.deepEqual((await readIndexerFreshness(rowsOf({ ...absent, last_seen_rpc_tip: '101' }), now)).reasons, ['pending_work_clock_missing']);
  for (const [value, reason] of [[null, 'invalid_state'], ['', 'invalid_state'], ['0', 'pending_clock_invalid'], ['000', 'pending_clock_invalid']]) {
    assert.deepEqual((await readIndexerFreshness(rowsOf({ ...absent, pending_work_since: value }), now)).reasons, [reason], String(value));
  }
  assert.deepEqual((await readIndexerFreshness(rowsOf({}), now)).reasons, ['invalid_state']);
});

test('reads the five writer keys with one parameterized query', async () => {
  let seen;
  const db = { query: async (sql, params) => { seen = { sql, params }; return { rows: Object.entries(state(base)).map(([key, value]) => ({ key, value })) }; } };
  const r = await readIndexerFreshness(db, now);
  assert.equal(r.status, 'fresh');
  assert.match(seen.sql, /ANY\(\$1::text\[\]\)/);
  assert.deepEqual(seen.params[0].sort(), ['last_indexed_height', 'last_seen_rpc_tip', 'last_success_at', 'last_tip_check_at', 'pending_work_since']);
});
