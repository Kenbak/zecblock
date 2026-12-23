'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { DatabaseSync } = require('node:sqlite');
const { once } = require('node:events');
const express = require('express');
const { parse } = require('pgsql-parser');
const networkRouter = require('../routes/network');
const privacyRouter = require('../routes/privacy');
const { readConfirmationWaits } = require('../lib/confirmation-waits');

async function request(t, path, query, network = 'mainnet') {
  const previous = process.env.NETWORK;
  process.env.NETWORK = network;
  t.after(() => {
    if (previous === undefined) delete process.env.NETWORK;
    else process.env.NETWORK = previous;
  });
  const app = express();
  app.locals.pool = { query };
  app.locals.callZebraRPC = async () => ({
    chain: 'main', upgrades: { blossom: { name: 'Blossom', activationheight: 653600 } },
  });
  app.use(networkRouter, privacyRouter);
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  try {
    const res = await fetch(`http://127.0.0.1:${server.address().port}/api/${path}`);
    return { status: res.status, body: await res.json() };
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
}

for (const [network, height, rate] of [
  ['mainnet', 3589999, 5000], ['mainnet', 3590000, 1000],
  ['mainnet', 3700000, 1000], ['testnet', 4500000, 5000],
]) {
  test(`ZIP-317 estimates on ${network} at ${height}`, async t => {
    const { status, body } = await request(t, 'network/fees', async sql => {
      assert.match(sql, /FROM blocks ORDER BY height DESC LIMIT 1/);
      return { rows: [{ height: String(height) }] };
    }, network);
    assert.equal(status, 200);
    assert.equal(body.unit, 'ZEC');
    assert.equal(body.zip317.marginalFee, rate);
    assert.equal(body.zip317.graceActions, 2);
    assert.equal(body.zip317.p2pkhStandardFee, 2 * rate);
    assert.deepEqual(body.fees, { low: 2 * rate / 1e8, standard: 3 * rate / 1e8, high: 5 * rate / 1e8 });
  });
}

test('no estimated mainnet rate without an indexed tip', async t => {
  const { status } = await request(t, 'network/fees', async () => ({ rows: [] }));
  assert.equal(status, 503);
});

test('a failed tip read does not silently select the legacy fee', async t => {
  const { status } = await request(t, 'network/fees', async () => { throw new Error('tip unavailable'); });
  assert.equal(status, 503);
});

// Parse the actual PostgreSQL queries, then exercise their integer predicates
// against inline values only. SQLite needs different date and cast syntax.
function shieldedRows(t, rows) {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  const fixture = `WITH sample(block_height, fee, orchard_actions) AS (VALUES ${rows.map(r => '(' + r.join(',') + ')').join(',')}),
    transactions AS (SELECT *, block_height + 5 AS expiry_height, 0 AS locktime,
      0 AS vin_count, 0 AS vout_count, 0 AS sapling_spend_count, 0 AS sapling_output_count,
      0 AS ironwood_actions, false AS has_sapling, true AS has_orchard, false AS has_ironwood,
      false AS is_coinbase, 2000000000 AS block_time FROM sample)`;
  return async (sql, params) => {
    await parse(sql);
    const query = sql.trim().replace(/^WITH /, ', ').replaceAll('::integer', '').replaceAll('GREATEST(', 'max(')
      .replace("to_char(to_timestamp(block_time) AT TIME ZONE 'UTC', 'YYYY-MM-DD')", "'2033-05-18'");
    return { rows: db.prepare(fixture + ' ' + query).all(Object.fromEntries(params.map((v, i) => ['$' + (i + 1), v]))) };
  };
}

test('fee lanes apply the mined rate to both totals and UTC history with disjoint ±2 zat boundaries', async t => {
  const { status, body } = await request(t, 'privacy/fee-lanes', shieldedRows(t, [
    [3589999, 10000, 2], [3589999, 40000, 2], [3589999, 2000, 2],
    [3590000, 1998, 2], [3590000, 3002, 2], [3590000, 1997, 2],
    [3590000, 7998, 2], [3590000, 8002, 2], [3590000, 8003, 2],
    [3590000, 10000, 2], [3590000, 3000, 3], [3590000, 12000, 3],
  ]));
  assert.equal(status, 200);
  assert.equal(body.totalShieldedTxs, 12);
  assert.deepEqual(body.history, [{ date: '2033-05-18', standard: 4, priority: 4, non_standard: 4 }]);
  for (const bucket of Object.values(body.buckets)) assert.deepEqual(bucket, { count: 4, pct: 33.3 });
});

test('Nozy matches only two-action priority sends at the corresponding mined rate', async t => {
  const { status, body } = await request(t, 'privacy/wallet-fingerprints', shieldedRows(t, [
    [3589999, 40000, 2], [3589999, 8000, 2], [3590000, 40000, 2], [3590000, 8000, 2],
    [3590000, 8000, 3], [3590001, 8000, 2],
  ]));
  assert.equal(status, 200);
  const signal = name => body.wallets.find(w => w.name === name).signals.fee;
  assert.equal(signal('Nozy').matchCount, 3);
  assert.match(signal('Nozy').value, /8000.*40000 before ZIP 2009/);
  assert.match(signal('Brave').value, /1000.*5000 before ZIP 2009/);
});

test('testnet fee lanes do not switch at a mainnet height', async t => {
  const { body } = await request(t, 'privacy/fee-lanes', shieldedRows(t, [
    [4500000, 2000, 2], [4500000, 40000, 2],
  ]), 'testnet');
  assert.equal(body.buckets.standard.count, 0);
  assert.equal(body.buckets.priority.count, 1);
});

test('waits keep independent, exhaustive 400/1000 and 400/5000 partitions without rounding', async t => {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  const data = await readConfirmationWaits({ async query(sql) {
    await parse(sql);
    if (!sql.includes('AS dim')) return { rows: [{}] };
    const rows = [];
    for (const [, dim, expr] of sql.matchAll(/SELECT '(byFeePerAction\w*)' AS dim, \((CASE[^]*?END)\)::text AS bucket/g)) {
      rows.push(...db.prepare(`WITH w(fee_zat, conv_actions) AS (VALUES
        (799,2),(800,2),(1999,2),(2000,2),(9999,2),(10000,2),(NULL,2),(2000,NULL))
        SELECT '${dim}' AS dim, ${expr} AS bucket, count(*) AS n FROM w GROUP BY bucket`).all());
    }
    return { rows };
  } }, { network: 'mainnet', days: 7 });
  const counts = groups => Object.fromEntries(Object.entries(groups).map(([k, v]) => [k, v.transactions]));
  assert.deepEqual(counts(data.totals.byFeePerActionZip2009),
    { under400PerAction: 1, from400To999PerAction: 2, atLeast1000PerAction: 3, unknown: 2 });
  assert.deepEqual(counts(data.totals.byFeePerAction),
    { under400PerAction: 1, from400To4999PerAction: 4, atLeast5000PerAction: 1, unknown: 2 });
  assert.match(data.methodology, /5,000 to 1,000 at block 3,590,000/);
});
