'use strict';

// The per-transaction pair query must return exactly the batch query's pairs
// that involve the transaction, without joining the whole window.

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  ALL_PAIR_CANDIDATES_SQL, TX_PAIR_CANDIDATES_SQL, computePrivacyLinkageEdges,
} = require('../api/privacy-linkage');

const DAY = 86400;
const MIN_AMOUNT = 100000;
const TOLERANCE = 100000;
const txid = (n) => n.toString(16).padStart(64, '0');

test('a single transaction looks up its own pairs, not every pair in the window', async () => {
  const queries = [];
  const pool = { query: async (text, params) => { queries.push({ text, params }); return { rows: [] }; } };
  await computePrivacyLinkageEdges(pool, { specificTxid: txid(1), limit: 100 });
  assert.equal(queries[0].text, TX_PAIR_CANDIDATES_SQL);
  assert.deepEqual(queries[0].params.slice(1), [MIN_AMOUNT, TOLERANCE, txid(1), 100]);
  queries.length = 0;
  await computePrivacyLinkageEdges(pool, { limit: 50 });
  assert.equal(queries[0].text, ALL_PAIR_CANDIDATES_SQL);
  assert.deepEqual(queries[0].params.slice(1), [MIN_AMOUNT, TOLERANCE, 50]);
});

test('per-transaction pairs equal the batch pairs for every transaction', {
  skip: !process.env.ADDRESS_TEST_DATABASE_URL,
}, async (t) => {
  const { Client } = require('pg');
  const db = new Client({ connectionString: process.env.ADDRESS_TEST_DATABASE_URL });
  await db.connect();
  t.after(() => db.end());
  await db.query(`CREATE TEMP TABLE shielded_flows(
    txid text NOT NULL, block_height integer NOT NULL, block_time integer NOT NULL,
    flow_type text NOT NULL, amount_zat bigint NOT NULL, pool text NOT NULL, UNIQUE (txid, flow_type))`);

  const now = 1_800_000_000;
  const minTime = now - 200 * DAY;
  const flows = [];
  const add = (n, type, time, amount) => flows.push([txid(n), time, type, amount]);
  // Edges of every condition around one shield of 5,000,000 zat.
  add(1, 'shield', now - 100 * DAY, 5_000_000);
  add(2, 'deshield', now - 99 * DAY, 5_000_000);
  add(3, 'deshield', now - 99 * DAY, 5_000_000 + TOLERANCE);
  add(4, 'deshield', now - 99 * DAY, 5_000_000 + TOLERANCE + 1);
  add(5, 'deshield', now - 99 * DAY, 5_000_000 - TOLERANCE);
  add(6, 'deshield', now - 100 * DAY, 5_000_000);
  add(7, 'deshield', now - 10 * DAY, 5_000_000);
  add(8, 'deshield', now - 10 * DAY - 1, 5_000_000);
  // Below the minimum amount, outside the window, and both flow types at once.
  add(9, 'shield', now - 50 * DAY, MIN_AMOUNT - 1);
  add(10, 'deshield', now - 49 * DAY, MIN_AMOUNT);
  add(11, 'shield', minTime, 5_000_000);
  add(12, 'shield', now - 30 * DAY, 5_000_000);
  add(12, 'deshield', now - 30 * DAY, 5_000_000);
  // A deterministic crowd with many near-equal amounts.
  for (let i = 0; i < 300; i++) {
    add(100 + i, i % 2 ? 'shield' : 'deshield', now - ((i * 7919) % (190 * DAY)) - 1, 1_000_000 + ((i * 37) % 40) * 30_000);
  }
  for (const [id, time, type, amount] of flows) {
    await db.query('INSERT INTO shielded_flows VALUES ($1, 1, $2, $3, $4, \'orchard\')', [id, time, type, amount]);
  }

  const key = (row) => JSON.stringify(row);
  const all = (await db.query(ALL_PAIR_CANDIDATES_SQL, [minTime, MIN_AMOUNT, TOLERANCE, 1_000_000])).rows;
  assert.ok(all.length > 300, `fixture has too few pairs (${all.length})`);
  for (const id of new Set(flows.map(([value]) => value))) {
    const expected = all.filter((row) => row.src_txid === id || row.dst_txid === id).map(key).sort();
    const { rows } = await db.query(TX_PAIR_CANDIDATES_SQL, [minTime, MIN_AMOUNT, TOLERANCE, id, 1_000_000]);
    assert.deepEqual(rows.map(key).sort(), expected, id);
  }
  // The shield's own matches: tolerance is inclusive, both time bounds are not.
  const own = await db.query(TX_PAIR_CANDIDATES_SQL, [minTime, MIN_AMOUNT, TOLERANCE, txid(1), 1_000_000]);
  const matched = new Set(own.rows.map((row) => row.dst_txid));
  assert.deepEqual([2, 3, 4, 5, 6, 7, 8].filter((n) => matched.has(txid(n))), [2, 3, 5, 8]);
});
