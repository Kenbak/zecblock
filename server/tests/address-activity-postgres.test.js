'use strict';

// PostgreSQL fixture for GET /api/address/:address/activity: UTC-day bounds with
// block times that are not monotonic in height, exact amounts, ties, and the
// failure modes, through the real handler. Totals are compared with a plain
// recomputation from the seeded rows.

const test = require('node:test');
const assert = require('node:assert/strict');
const { once } = require('node:events');
const express = require('express');

const DATABASE = process.env.TEST_UTXO_DATABASE_URL;
const A = 't1VTjv7XF3hYqxQkxKmHHErvus3bDrbbkGg';
const UNUSED = 't3cFfPt1Bcvgez9ZbMBFWeZsskxTkPzGCow';
const PQ = 'tu1s46evkp9m6c7ucarqkqsunt4ushpvwsn8nmjry2dy8j06963kdypcvp8r8wek2ltc67ylr9e9zt7ukjl7ups7d3x';
const DAY = 86400;
const D1 = Date.parse('2026-12-01T00:00:00Z') / 1000;
const txid = n => n.toString(16).padStart(64, '0');

// height -> block time. Around midnight of December 2 the times run backwards:
// height 4 is already on December 2 while height 5 is still on December 1.
const BLOCKS = [
  [1, D1 + 10], [2, D1 + 5000], [3, D1 + DAY - 50], [4, D1 + DAY + 20], [5, D1 + DAY - 5], [6, D1 + DAY],
  [7, D1 + 2 * DAY - 1], [8, D1 + 2 * DAY], [9, D1 + 2 * DAY + 60], [10, D1 + 4 * DAY + 5],
];
// [height, tx index, spent from A, paid to A]
const ROWS = [
  [1, 0, 0n, 9007199254740993n], [2, 1, 0n, 500n], [3, 1, 700n, 200n], [4, 1, 0n, 500n], [5, 2, 0n, 40n],
  [6, 1, 900n, 100n], [7, 1, 300n, 300n], [8, 1, 0n, 500n], [9, 1, 900n, 100n], [10, 1, 0n, 1n],
];

const SCHEMA = `
  CREATE TEMP TABLE blocks(height bigint PRIMARY KEY, hash text NOT NULL, timestamp bigint NOT NULL);
  CREATE INDEX ON blocks(timestamp, height);
  CREATE TEMP TABLE address_transactions(
    address text NOT NULL, txid text NOT NULL, block_height integer NOT NULL, tx_index integer DEFAULT 0 NOT NULL,
    block_time bigint, is_input boolean DEFAULT false, is_output boolean DEFAULT false,
    value_in bigint DEFAULT 0, value_out bigint DEFAULT 0, PRIMARY KEY (address, block_height, tx_index, txid));
  CREATE TEMP TABLE addresses(
    address text PRIMARY KEY, balance bigint NOT NULL, total_received bigint NOT NULL, total_sent bigint NOT NULL,
    tx_count integer NOT NULL, first_seen bigint, last_seen bigint);
`;
const SUMMARIZE = `DELETE FROM addresses;
  INSERT INTO addresses SELECT address, SUM(value_out) - SUM(value_in), SUM(value_out), SUM(value_in), COUNT(*), MIN(block_time), MAX(block_time)
  FROM address_transactions GROUP BY address`;

async function setup(t) {
  const { Client } = require('pg');
  const db = new Client({ connectionString: DATABASE });
  await db.connect();
  await db.query(SCHEMA);
  for (const [height, time] of BLOCKS) await db.query('INSERT INTO blocks VALUES ($1, $2, $3)', [height, `hash-${height}`, time]);
  const times = new Map(BLOCKS);
  for (const address of [A, PQ]) {
    for (const [height, index, sent, received] of ROWS) {
      await db.query('INSERT INTO address_transactions VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)',
        [address, txid(height), height, index, times.get(height), sent > 0n, received > 0n, String(sent), String(received)]);
    }
  }
  await db.query(SUMMARIZE);
  let slow = false;
  const query = (sql, params) => (slow && sql.includes('COUNT(*)::text AS transactions')
    ? db.query('SELECT pg_sleep(30)') : db.query(sql, params));
  const app = express();
  app.locals.pool = { connect: async () => ({ query, release() {} }), query };
  delete require.cache[require.resolve('../api/routes/address')];
  app.use(require('../api/routes/address'));
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => { await new Promise(resolve => server.close(resolve)); await db.end(); });
  const get = async (address, search = '') => {
    const response = await fetch(`http://127.0.0.1:${server.address().port}/api/address/${address}/activity${search}`);
    return { status: response.status, cache: response.headers.get('cache-control'), body: await response.json() };
  };
  return { db, get, setSlow: value => { slow = value; } };
}

function expected(from, to) {
  const start = from ? Date.parse(from) / 1000 : 0;
  const end = to ? Date.parse(to) / 1000 + DAY : Infinity;
  const inside = BLOCKS.filter(([, time]) => time >= start && time < end).map(([height]) => height);
  const rows = ROWS.filter(([height]) => inside.includes(height));
  const sum = index => rows.reduce((total, row) => total + row[index], 0n);
  return { heights: inside.length ? [Math.min(...inside), Math.max(...inside)] : [null, null], count: rows.length, sent: sum(2), received: sum(3) };
}

test('address activity over UTC days', { skip: !DATABASE && 'TEST_UTXO_DATABASE_URL is not set' }, async t => {
  const { db, get, setSlow } = await setup(t);

  await t.test('every range equals a recomputation from the rows', async () => {
    const days = [null, '2026-11-30', '2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04', '2026-12-05', '2026-12-06'];
    for (const from of days) {
      for (const to of days) {
        if (from && to && from > to) continue;
        const search = new URLSearchParams({ ...(from ? { from } : {}), ...(to ? { to } : {}) });
        const { status, body } = await get(A, `?${search}`);
        const label = `${from}..${to}`;
        assert.equal(status, 200, label + JSON.stringify(body));
        const want = expected(from, to);
        if (from || to) assert.deepEqual([body.range.fromHeight, body.range.toHeight], want.heights, label);
        assert.equal(body.transactionCount, want.count, label);
        assert.equal(body.receivedZat, String(want.received), label);
        assert.equal(body.sentZat, String(want.sent), label);
        assert.equal(body.netZat, String(want.received - want.sent), label);
        assert.equal(body.range.complete, to !== null && to < '2026-12-05', label);
      }
    }
  });

  await t.test('a block time that runs backwards over midnight counts in its own day', async () => {
    const { body } = await get(A, '?from=2026-12-02&to=2026-12-02');
    assert.deepEqual([body.range.fromHeight, body.range.toHeight], [4, 7]);
    assert.equal(body.transactionCount, 3, 'height 5 lies between the bounds but belongs to December 1');
    assert.deepEqual([body.firstHeight, body.lastHeight], [4, 7]);
  });

  await t.test('largest movements use the net effect, count ties and list the newest first', async () => {
    const { body } = await get(A, '?from=2026-12-02&to=2026-12-03');
    assert.deepEqual(body.largestNetReceived, {
      netZat: '500', transactionCount: 2,
      transactions: [{ txid: txid(8), height: 8, time: D1 + 2 * DAY }, { txid: txid(4), height: 4, time: D1 + DAY + 20 }],
    });
    assert.equal(body.largestNetSent.netZat, '-800');
    assert.deepEqual(body.largestNetSent.transactions.map(tx => tx.height), [9, 6]);
    const receiptsOnly = (await get(A, '?from=2026-12-05')).body;
    assert.equal(receiptsOnly.largestNetReceived.netZat, '1');
    assert.equal(receiptsOnly.largestNetSent, null);
  });

  await t.test('amounts above 2^53 stay exact', async () => {
    const { body } = await get(A, '?to=2026-12-01');
    assert.equal(body.largestNetReceived.netZat, '9007199254740993');
    assert.equal(body.receivedZat, '9007199254741733');
  });

  await t.test('post-quantum addresses work; an unused address is a measured zero', async () => {
    assert.equal((await get(PQ)).body.transactionCount, ROWS.length);
    const { status, body } = await get(UNUSED);
    assert.equal(status, 200);
    assert.deepEqual([body.transactionCount, body.receivedZat, body.sentZat, body.netZat, body.firstHeight, body.largestNetReceived, body.largestNetSent],
      [0, '0', '0', '0', null, null, null]);
  });

  await t.test('invalid ranges and addresses are client errors', async () => {
    for (const search of ['?from=2026-13-01', '?from=2026-02-30', '?to=yesterday', '?from=', '?from=2026-12-03&to=2026-12-02', '?from=2026-12-01&from=2026-12-02']) {
      const { status, body, cache } = await get(A, search);
      assert.deepEqual([status, body.code, cache], [400, 'ACTIVITY_RANGE_INVALID', 'no-store'], search);
    }
    for (const [address, code] of [
      [`${A.slice(0, -1)}h`, 'ACTIVITY_ADDRESS_INVALID'], [`${PQ.slice(0, -1)}q`, 'ACTIVITY_ADDRESS_INVALID'],
      ['tmEZhbWHTpdKMw5it8YDspUXSMGQyFwovpU', 'ACTIVITY_ADDRESS_WRONG_NETWORK'], ['u1abc', 'ACTIVITY_ADDRESS_UNSUPPORTED'], ['zs1abc', 'ACTIVITY_ADDRESS_UNSUPPORTED'],
    ]) {
      const { status, body } = await get(address);
      assert.deepEqual([status, body.code], [400, code], address);
    }
  });

  await t.test('too much work is an error, not a partial total', async () => {
    setSlow(true);
    const { status, body, cache } = await get(A);
    setSlow(false);
    assert.deepEqual([status, body.code, cache], [503, 'ACTIVITY_RANGE_TOO_LARGE', 'no-store']);
    assert.equal((await get(A)).status, 200, 'the connection is usable again');
  });

  await t.test('undated rows and a summary that disagrees fail closed', async () => {
    await db.query('UPDATE address_transactions SET block_time = NULL WHERE address = $1 AND block_height = 6', [A]);
    assert.equal((await get(A, '?from=2026-12-02&to=2026-12-02')).body.code, 'ACTIVITY_INCONSISTENT');
    assert.equal((await get(A, '?from=2026-12-03&to=2026-12-03')).status, 200);
    await db.query('UPDATE addresses SET total_received = total_received + 1 WHERE address = $1', [PQ]);
    assert.equal((await get(PQ)).body.code, 'ACTIVITY_INCONSISTENT');
  });
});
