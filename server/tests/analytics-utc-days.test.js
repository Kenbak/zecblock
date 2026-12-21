'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const express = require('express');
const { types } = require('pg');
const { plausibleChainSize } = require('../jobs/update-chain-snapshots');
const { snapshotFreshness } = require('../jobs/check-analytics-completeness');

const read = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');

test('one outlier size cannot freeze chain snapshots', () => {
  const normal = Array(23).fill('285694627872');
  // The 2026-11-28 readings: a doubled state during a node upgrade, then normal sizes.
  assert.equal(plausibleChainSize(371592249414, normal), false, 'the outlier itself is refused');
  assert.equal(plausibleChainSize(290623446436, [...normal, '371592249414']), true, 'an outlier already stored is not the baseline');
  assert.equal(plausibleChainSize(13548673083, normal), false, 'a resyncing node is refused');
  assert.equal(plausibleChainSize(290623446436, []), true, 'with nothing recorded for a day, recording resumes');
  for (const size of [0, NaN, -1]) assert.equal(plausibleChainSize(size, []), false);
});

test('the freshness check fails when chain snapshots stop', async () => {
  const db = (present, age) => ({ query: async sql => ({ rows: [sql.includes('to_regclass') ? { present } : { age_hours: age }] }) });
  assert.equal((await snapshotFreshness(db(true, 1))).healthy, true);
  assert.equal((await snapshotFreshness(db(true, 30))).healthy, false);
  assert.equal((await snapshotFreshness(db(true, null))).healthy, false);
  assert.equal((await snapshotFreshness(db(false))).healthy, true, 'a network without the table is not checked');
});

test('pulse returns the stored calendar day in any server timezone', async () => {
  const oldTimezone = process.env.TZ;
  process.env.TZ = 'Europe/Berlin';
  const app = express();
  const pool = { async query(sql) {
    if (sql.includes('COUNT(*)')) return { rows: [{ total: 1, extreme: 1, strong: 0, mild: 0, metric: 'mvrv', c: 1 }] };
    const date = /date::text AS date/.test(sql) ? '2026-12-13' : types.getTypeParser(1082)('2026-12-13');
    return { rows: [{ date, metric: 'migration_volume_zat', value: 1, zscore: 4.1, direction: 'up', description: 'x', detail: 'y', created_at: new Date() }] };
  } };
  app.locals.pool = pool;
  app.use(require('../api/routes/pulse'));
  const server = app.listen(0);
  try {
    const base = `http://127.0.0.1:${server.address().port}`;
    const feed = await (await fetch(`${base}/api/pulse`)).json();
    const summary = await (await fetch(`${base}/api/pulse/summary`)).json();
    assert.equal(feed.events[0].date, '2026-12-13');
    assert.equal(summary.recent[0].date, '2026-12-13');
  } finally {
    server.close();
    if (oldTimezone === undefined) delete process.env.TZ; else process.env.TZ = oldTimezone;
  }
});

test('public hour and day buckets name UTC instead of using the database timezone', () => {
  for (const file of ['api/routes/analytics.js', 'api/routes/privacy.js']) {
    const source = read(file);
    assert.doesNotMatch(source, /EXTRACT\((?:HOUR|DOW) FROM TO_TIMESTAMP\([a-z_]+\)\)/i, file);
    assert.doesNotMatch(source, /(?:date_trunc\('day', *|to_char\()to_timestamp\([a-z_]+\) *[,)]/i, file);
  }
});
