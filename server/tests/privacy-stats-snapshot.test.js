const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const router = require('../api/routes/stats');
const { calculatePrivacyScore } = require('../lib/privacy-score');

const ALL_COLUMNS = ['total_blocks', 'total_transactions', 'shielded_tx', 'transparent_tx', 'coinbase_tx',
  'mixed_tx', 'fully_shielded_tx', 'shielded_pool_size', 'sprout_pool_size', 'sapling_pool_size',
  'orchard_pool_size', 'ironwood_pool_size', 'transparent_pool_size', 'chain_supply', 'shielded_percentage',
  'privacy_score', 'privacy_score_breakdown', 'avg_shielded_per_day', 'adoption_trend', 'last_block_scanned', 'updated_at'];

async function requestStats(snapshot, rollingFails = false, pqRows = null, { columns = ALL_COLUMNS, seen = [] } = {}) {
  const app = express();
  app.locals.pool = { async query(sql) {
    if (sql.includes('information_schema.columns')) return { rows: columns.map(column_name => ({ column_name })) };
    if (sql.includes('FROM privacy_stats')) {
      seen.push(sql);
      // A real database rejects a column it does not have.
      const selected = sql.slice(sql.indexOf('SELECT') + 6, sql.indexOf('FROM privacy_stats')).split(',').map(item => item.trim());
      for (const item of selected) {
        if (!item.startsWith('NULL AS ') && !columns.includes(item)) throw new Error(`column "${item}" does not exist`);
      }
      return { rows: [snapshot] };
    }
    if (sql.includes('FROM privacy_trends_daily')) return { rows: [{ date: '2026-09-05', privacy_score: 88, pool_size: 0 }, { date: '2026-09-04', privacy_score: 80, pool_size: 0 }] };
    if (sql.includes('FROM post_quantum_flow_blocks')) {
      if (!pqRows) throw new Error('Post-quantum source unavailable');
      assert.match(sql, /b\.hash = s\.block_hash/, 'canonical blocks only');
      return { rows: pqRows };
    }
    if (sql.includes('FROM transactions')) {
      if (rollingFails) throw new Error('Rolling inputs unavailable');
      return { rows: [{ shielded: 50, transparent: 50, fully_shielded: 25 }] };
    }
    if (sql.includes('FROM turnstile_daily')) return { rows: [{ deshielded: 100, reshielded: 25 }] };
    throw new Error('Unexpected query');
  } };
  app.use(router);
  const server = await new Promise(resolve => {
    const listening = app.listen(0, '127.0.0.1', () => resolve(listening));
  });
  try {
    const response = await fetch(`http://127.0.0.1:${server.address().port}/api/privacy-stats`);
    assert.equal(response.status, 200);
    return await response.json();
  } finally { await new Promise(resolve => server.close(resolve)); }
}
const timestamp = new Date('2026-09-06T08:00:00Z');

test('headline score stays with its snapshot rather than a different daily score', async () => {
  for (const total of [39, 0]) {
    const breakdown = { usage: { score: 17.5, max: 33, percent: 52.9 } };
    const result = await requestStats({ privacy_score: total, privacy_score_breakdown: breakdown, updated_at: timestamp });
    assert.equal(result.metrics.privacyScore, total);
    assert.deepEqual(result.metrics.scoreBreakdown, breakdown);
    assert.equal(result.metrics.scoreUpdatedAt, timestamp.toISOString());
    assert.equal(result.metrics.scoreSource, 'snapshot');
    assert.equal(result.trends.daily[0].privacyScore, 88);
  }
});

test('fallback returns a recalculated total paired with its recalculated breakdown', async () => {
  const result = await requestStats({ privacy_score: 2, chain_supply: 1000, shielded_pool_size: 200, updated_at: timestamp });
  const expected = calculatePrivacyScore({ recentShieldedPercent: 50, recentFullyShieldedPercent: 50, supplyShieldedPercent: 20, reshieldPercent: 25 });
  assert.equal(result.metrics.privacyScore, expected.total);
  assert.deepEqual(result.metrics.scoreBreakdown, expected.breakdown);
  assert.equal(result.metrics.scoreSource, 'rolling-fallback');
  assert.ok(Date.parse(result.metrics.scoreUpdatedAt) > timestamp.getTime());
});

test('failed fallback keeps unavailable breakdown and score distinct from zero', async () => {
  const result = await requestStats({ privacy_score: null, updated_at: timestamp }, true);
  assert.equal(result.metrics.privacyScore, null);
  assert.equal(result.metrics.scoreBreakdown, null);
});

test('daily trends carry post-quantum counts per UTC day, null when the source is unavailable', async () => {
  const day = Date.parse('2026-09-05T00:00:00Z') / 1000;
  const result = await requestStats({ privacy_score: 1, updated_at: timestamp }, false, [{ day: String(day), txs: '42' }]);
  assert.deepEqual(result.trends.daily.map(d => d.postQuantum), [42, 0], 'a day with none is zero');
  const missing = await requestStats({ privacy_score: 1, updated_at: timestamp });
  assert.deepEqual(missing.trends.daily.map(d => d.postQuantum), [null, null], 'unknown, never a guessed zero');
});

test('an older schema without later columns reads them as unknown instead of failing', async () => {
  // Crosslink's privacy_stats has no ironwood_pool_size, chain_supply or privacy_score_breakdown.
  const columns = ALL_COLUMNS.filter(name => !['ironwood_pool_size', 'chain_supply', 'privacy_score_breakdown'].includes(name));
  const seen = [];
  const result = await requestStats({ privacy_score: 40, shielded_pool_size: 200, orchard_pool_size: 100,
    ironwood_pool_size: null, chain_supply: null, updated_at: timestamp }, false, null, { columns, seen });
  assert.match(seen[0], /NULL AS ironwood_pool_size/);
  assert.match(seen[0], /NULL AS privacy_score_breakdown/);
  assert.equal(result.shieldedPool.ironwood, null, 'an untracked pool is unknown, not 0');
  assert.equal(result.shieldedPool.orchard, 0.000001);
});
