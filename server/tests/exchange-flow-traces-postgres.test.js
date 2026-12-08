'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { Pool } = require('pg');
const tr = require('../lib/exchange-flow-traces');

const T0 = 1795371364; // 2026-11-22T13:36:04Z
const DAY = 86400;
const KRAKEN = 't1g47g7wNA55q5PWYHWb6X5JxzhMqwaknjC', HYPER = 't1HyperunitHotWa11etxxxxxxxxxxxxxxx';
const USER = 't1ejN4MbrPtM8TSJ1aaj1aXnoaANFUZt3hv', USER2 = 't1Sid7L2pEMzsU4T9raxqztJYjupQf6c4aY', OTHER = 't1OtherFundsAddre55xxxxxxxxxxxxxxxx';
const MIGRATION_046 = fs.readFileSync(path.join(__dirname, '../deploy/migrations/046_exchange_flows.sql'), 'utf8');
const MIGRATION_050 = fs.readFileSync(path.join(__dirname, '../deploy/migrations/050_exchange_flow_traces.sql'), 'utf8');
const SCHEMA = `CREATE TABLE blocks(height bigint PRIMARY KEY, hash text, timestamp bigint);
  CREATE TABLE transactions(txid text PRIMARY KEY, block_height bigint, block_hash text, block_time bigint, is_coinbase boolean DEFAULT false,
    has_sprout boolean DEFAULT false, value_balance_sapling bigint DEFAULT 0, value_balance_orchard bigint DEFAULT 0, value_balance_ironwood bigint DEFAULT 0);
  CREATE TABLE transaction_inputs(txid text, vout_index int, prev_txid text, prev_vout int, address text, value bigint, PRIMARY KEY(txid, vout_index));
  CREATE TABLE transaction_outputs(txid text, vout_index int, address text, value bigint, spent boolean DEFAULT false, spent_txid text,
    PRIMARY KEY(txid, vout_index));
  CREATE TABLE address_labels(address text PRIMARY KEY, label text, category text);`;

async function withDatabase(fn) {
  const connection = process.env.TEST_ACTIVITY_DATABASE_URL;
  const admin = new Pool(connection ? { connectionString: connection } : { host: '/tmp', database: 'postgres' });
  const name = `xf_traces_${process.pid}_${Date.now()}`;
  let db;
  try {
    await admin.query(`CREATE DATABASE ${name}`);
    const url = connection ? new URL(connection) : null; if (url) url.pathname = `/${name}`;
    db = new Pool({ ...(url ? { connectionString: url.toString() } : { host: '/tmp', database: name }), max: 3 });
    await fn(db);
  } finally {
    if (db) await db.end();
    await admin.query(`DROP DATABASE IF EXISTS ${name}`).catch(() => {});
    await admin.end();
  }
}

const txid = c => c.repeat(64);

test('unit: exact apportioning and the one-step rules', () => {
  assert.deepEqual(tr.apportion(10n, { a: 1n, b: 1n, c: 1n }, 'a'), { a: 4n, b: 3n, c: 3n });
  assert.deepEqual(tr.apportion(7n, { a: 0n, b: 0n }, 'b'), { a: 0n, b: 7n });
  const w = tr.traceWithdrawal({ amountZat: '900', blockTime: T0, valueBalance: '0', outputs: [
    { value: '600', spentTime: T0 + DAY, spendValueBalance: '-400', spendTransparentIn: '800' },
    { value: '300', spentTime: null },
  ] });
  assert.deepEqual(w, { shielded: 300n, post_quantum: 0n, moved: 300n, held: 300n });
  assert.deepEqual(tr.traceWithdrawal({ amountZat: '50', blockTime: T0, valueBalance: '0',
    outputs: [{ value: '50', spentTime: T0 + 7 * DAY + 1, spendValueBalance: '-50', spendTransparentIn: '50' }] }), { shielded: 0n, post_quantum: 0n, moved: 0n, held: 50n },
  'a spend after the window is held');
  assert.deepEqual(tr.traceWithdrawal({ amountZat: '100', blockTime: T0, valueBalance: '-100', outputs: [] }), { shielded: 100n, post_quantum: 0n, moved: 0n, held: 0n },
    'value the withdrawal itself sent into a pool');
  assert.deepEqual(tr.traceWithdrawal({ amountZat: '100', blockTime: T0, valueBalance: '0', outputs: [] }), { shielded: 0n, post_quantum: 0n, moved: 0n, held: 100n },
    'missing data is never shielded');
  assert.deepEqual(tr.traceDeposit({ amountZat: '450', valueBalance: '100', miningIn: '300', otherIn: '100' }), { shielded: 90n, mining: 270n, post_quantum: 0n, transparent: 90n });
  const big = tr.traceDeposit({ amountZat: '9007199254740993', valueBalance: '1', miningIn: '1', otherIn: '1' });
  assert.equal(big.shielded + big.mining + big.transparent, 9007199254740993n, 'splits stay exact beyond 2^53');
  // Post-quantum (Bonsai, NU8): an output paid to a Bonsai address counts as post_quantum
  // whatever its spend; Bonsai inputs fund deposits as post_quantum.
  assert.deepEqual(tr.traceWithdrawal({ amountZat: '500', blockTime: T0, valueBalance: '0', outputs: [
    { value: '200', postQuantum: true, spentTime: T0 + DAY, spendValueBalance: '-200', spendTransparentIn: '200' },
    { value: '300', spentTime: null },
  ] }), { shielded: 0n, post_quantum: 200n, moved: 0n, held: 300n });
  assert.deepEqual(tr.traceDeposit({ amountZat: '400', valueBalance: '0', miningIn: '0', otherIn: '100', postQuantumIn: '300' }),
    { shielded: 0n, mining: 0n, post_quantum: 300n, transparent: 100n });
});

test('traces on PostgreSQL: one step forward and back, pending, idempotent, cascade, before migration', {
  skip: process.env.ACTIVITY_TEST_POSTGRES !== '1' && !process.env.TEST_ACTIVITY_DATABASE_URL,
}, async () => withDatabase(async db => {
  await db.query(SCHEMA);
  await db.query(MIGRATION_046);
  await db.query(`INSERT INTO address_labels VALUES ($1, 'Kraken Hot Wallet', 'exchange'), ($2, 'Hyperunit Hot Wallet', 'exchange')`, [KRAKEN, HYPER]);
  await db.query(`INSERT INTO exchange_flow_labels(address, entity) VALUES ($1, 'kraken'), ($2, 'hyperunit')`, [KRAKEN, HYPER]);
  const block = (h, time, hash = `h${h}`) => db.query('INSERT INTO blocks VALUES ($1,$2,$3) ON CONFLICT DO NOTHING', [h, hash, time]);
  const tx = async (id, h, time, { coinbase = false, orchard = 0, hash = `h${h}`, ins = [], outs = [] } = {}) => {
    await db.query(`INSERT INTO transactions(txid, block_height, block_hash, block_time, is_coinbase, value_balance_orchard) VALUES ($1,$2,$3,$4,$5,$6)`,
      [id, h, hash, time, coinbase, orchard]);
    for (const [i, [prevTx, prevVout, address, value]] of ins.entries()) {
      await db.query('INSERT INTO transaction_inputs VALUES ($1,$2,$3,$4,$5,$6)', [id, i, prevTx, prevVout, address, value]);
      if (prevTx) await db.query('UPDATE transaction_outputs SET spent = true, spent_txid = $1 WHERE txid = $2 AND vout_index = $3', [id, prevTx, prevVout]);
    }
    for (const [i, [address, value]] of outs.entries()) await db.query('INSERT INTO transaction_outputs(txid, vout_index, address, value) VALUES ($1,$2,$3,$4)', [id, i, address, value]);
  };
  const event = (id, entity, direction, amount, h, time, counterparty = 'transparent') => db.query(`INSERT INTO exchange_flows VALUES ($1,$2,$3,$4,$5,$6::bigint,
    (to_timestamp($6::bigint) AT TIME ZONE 'UTC')::date,$7,$8,'v')`, [id, entity, direction, h, `h${h}`, time, String(amount), counterparty]);
  for (let h = 90; h <= 2000; h += 1) if (h <= 130 || h >= 1900) await block(h, T0 + (h - 100) * 600);

  // Funding coins: a coinbase and an ordinary output.
  await tx(txid('c'), 90, T0 - 6000, { coinbase: true, outs: [[OTHER, 300]] });
  await tx(txid('f'), 91, T0 - 5400, { outs: [[KRAKEN, 5000], [OTHER, 600], [OTHER, 100]] });
  // W1: Kraken pays USER 600 and USER2 300, change 90 to itself.
  await tx(txid('1'), 100, T0, { ins: [[txid('f'), 0, KRAKEN, 1000]], outs: [[USER, 600], [USER2, 300], [KRAKEN, 90]] });
  // S1 (a day later) spends USER's 600 plus 200 of other coins and shields 400.
  await tx(txid('5'), 101, T0 + DAY, { orchard: -400, ins: [[txid('1'), 0, USER, 600], [txid('f'), 1, OTHER, 200]], outs: [[OTHER, 395]] });
  // W2: paid to USER2, spent 8 days later (outside the window).
  await tx(txid('2'), 102, T0 + 1200, { ins: [[null, null, KRAKEN, 500]], outs: [[USER2, 500]] });
  await tx(txid('6'), 1900, T0 + 8 * DAY, { orchard: -500, ins: [[txid('2'), 0, USER2, 500]] });
  // W4: spend link to a transaction whose block is no longer canonical.
  await tx(txid('4'), 103, T0 + 1800, { ins: [[null, null, KRAKEN, 70]], outs: [[USER, 70]] });
  await tx(txid('7'), 104, T0 + 2400, { orchard: -70, hash: 'orphaned', ins: [[txid('4'), 0, USER, 70]] });
  // D1: Kraken receives 450 from a block reward (300), shielded value (100) and other coins (100).
  await tx(txid('d'), 110, T0 + 6000, { orchard: 100, ins: [[txid('c'), 0, OTHER, 300], [txid('f'), 2, OTHER, 100]], outs: [[KRAKEN, 450], [OTHER, 49]] });
  // W3 is younger than the window, D2 is inside the re-read overlap: both pending.
  await tx(txid('3'), 1950, T0 + 9 * DAY, { ins: [[null, null, KRAKEN, 40]], outs: [[USER, 40]] });
  await tx(txid('e'), 1960, T0 + 9 * DAY + 600, { ins: [[null, null, OTHER, 30]], outs: [[KRAKEN, 30]] });
  // Hyperunit (bridge custody) withdrawal, fully held.
  await tx(txid('8'), 105, T0 + 3000, { ins: [[null, null, HYPER, 80]], outs: [[USER, 80]] });

  await event(txid('1'), 'kraken', 'withdrawal', 900, 100, T0);
  await event(txid('2'), 'kraken', 'withdrawal', 500, 102, T0 + 1200);
  await event(txid('4'), 'kraken', 'withdrawal', 70, 103, T0 + 1800);
  await event(txid('8'), 'hyperunit', 'withdrawal', 80, 105, T0 + 3000);
  await event(txid('d'), 'kraken', 'deposit', 450, 110, T0 + 6000, 'mixed');
  await event(txid('3'), 'kraken', 'withdrawal', 40, 1950, T0 + 9 * DAY);
  await event(txid('e'), 'kraken', 'deposit', 30, 1960, T0 + 9 * DAY + 600);
  const { x } = { x: require('../lib/exchange-flows') };
  const { version } = await x.loadLabels(db);
  await db.query(`UPDATE exchange_flow_state SET ready = true, label_version = $1, coverage_from_height = 90, coverage_from_time = $2,
    through_height = 2000, through_hash = 'h2000', through_time = $3`, [version, T0 - 6000, T0 + 10 * DAY]);

  // Before migration 050: the job skips tracing and the reader is unavailable, never zero.
  assert.equal((await tr.traceEvents(db)).action, 'not-migrated');
  await assert.rejects(tr.flowTraces(db, { from: '2026-11-22', to: '2026-11-30' }, { now: (T0 + 10 * DAY) * 1000 }), e => e.status === 503 && e.reason === 'not-built');

  await db.query(MIGRATION_050);
  const run = await tr.traceEvents(db, { batch: 2 });
  assert.deepEqual([run.events, run.batches], [5, 3], 'every matured event, in batches of two');
  assert.equal((await tr.traceEvents(db)).events, 0, 'a second run has nothing left to trace');

  const rows = async id => Object.fromEntries((await db.query(`SELECT entity || ':' || category AS k, amount_zat::text AS v FROM exchange_flow_traces WHERE txid = $1`, [id])).rows.map(r => [r.k, r.v]));
  assert.deepEqual(await rows(txid('1')), { 'kraken:shielded': '300', 'kraken:moved': '300', 'kraken:held': '300' });
  assert.deepEqual(await rows(txid('2')), { 'kraken:held': '500' }, 'shielded 8 days later counts as held');
  assert.deepEqual(await rows(txid('4')), { 'kraken:held': '70' }, 'a spend in an orphaned block is not followed');
  assert.deepEqual(await rows(txid('d')), { 'kraken:shielded': '90', 'kraken:mining': '270', 'kraken:transparent': '90' });
  assert.deepEqual(await rows(txid('3')), {}, 'younger than the window');
  assert.deepEqual(await rows(txid('e')), {}, 'inside the re-read overlap');

  const r = await tr.flowTraces(db, { entity: 'exchanges', from: '2026-11-22', to: '2026-12-02' }, { now: (T0 + 10 * DAY) * 1000 });
  assert.equal(r.status, 'ok');
  assert.deepEqual(r.totals.withdrawals, {
    shielded: { zat: '300', count: 1 }, post_quantum: { zat: '0', count: 0 }, moved: { zat: '300', count: 1 }, held: { zat: '870', count: 3 }, pending: { zat: '40', count: 1 } });
  assert.deepEqual(r.totals.deposits, {
    shielded: { zat: '90', count: 1 }, mining: { zat: '270', count: 1 }, post_quantum: { zat: '0', count: 0 }, transparent: { zat: '90', count: 1 }, pending: { zat: '30', count: 1 } });
  assert.equal(r.byEntity.some(e => e.id === 'hyperunit'), false);
  const all = await tr.flowTraces(db, { from: '2026-11-22', to: '2026-12-02' }, { now: (T0 + 10 * DAY) * 1000 });
  assert.equal(all.totals.withdrawals.held.zat, '950', 'entity=all adds Hyperunit');
  const early = await tr.flowTraces(db, { from: '2026-11-20', to: '2026-12-02' }, { now: (T0 + 10 * DAY) * 1000 });
  assert.deepEqual([early.totals, early.byEntity], [null, null], 'a day before coverage voids the sums');

  // Traced + pending always equals the stored flow total for the range.
  const balanced = async (res, label) => {
    const want = Object.fromEntries((await db.query(`SELECT direction, sum(amount_zat)::text AS zat FROM exchange_flows
      WHERE day BETWEEN $1::date AND $2::date AND entity = ANY($3::text[]) GROUP BY direction`,
      [res.from, res.to, res.entities.map(e => e.id)])).rows.map(r => [r.direction, r.zat]));
    for (const [side, direction] of [['withdrawals', 'withdrawal'], ['deposits', 'deposit']]) {
      const got = Object.values(res.totals[side]).reduce((a, v) => a + BigInt(v.zat), 0n);
      assert.equal(got.toString(), want[direction] ?? '0', `${label}: ${side} traced + pending`);
    }
  };
  await balanced(r, 'exchanges');
  await balanced(all, 'all');

  // Rewriting an event drops its trace; the next run traces it again.
  await db.query('DELETE FROM exchange_flows WHERE txid = $1', [txid('1')]);
  assert.deepEqual(await rows(txid('1')), {});
  await event(txid('1'), 'kraken', 'withdrawal', 900, 100, T0);
  // A trace batch committing while the reader runs must not drop or double
  // count it: commit one before every reader statement after the first.
  let reads = 0, injected = 0;
  const racing = { query: async (sql, params) => {
    if (/sum\((f\.)?amount_zat\)/.test(sql) && reads++ > 0) injected += (await tr.traceEvents(db)).events;
    return db.query(sql, params);
  } };
  const mid = await tr.flowTraces(racing, { entity: 'exchanges', from: '2026-11-22', to: '2026-12-02' }, { now: (T0 + 10 * DAY) * 1000 });
  await balanced(mid, 'trace committed mid-read');
  assert.equal(mid.totals.withdrawals.pending.zat, injected ? '40' : '940');
  if (!injected) assert.equal((await tr.traceEvents(db)).events, 1);
  assert.deepEqual(await rows(txid('1')), { 'kraken:shielded': '300', 'kraken:moved': '300', 'kraken:held': '300' });
}));
