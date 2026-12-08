'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { classifyTransaction, readPostQuantumFlows } = require('../api/lib/post-quantum-flows');

const row = (o) => ({
  txid: o.txid ?? 'aa', block_time: o.time ?? 1796630400, is_coinbase: o.coinbase ?? false,
  vb_sapling: String(o.sapling ?? 0), vb_orchard: String(o.orchard ?? 0), vb_ironwood: String(o.ironwood ?? 0),
  pq_out: String(o.pqOut ?? 0), legacy_out: String(o.legacyOut ?? 0),
  pq_in: String(o.pqIn ?? 0), legacy_in: String(o.legacyIn ?? 0),
  legacy_in_addresses: o.legacyAddrs ?? [],
});
const pick = (f) => ({ fromShielded: f.fromShielded, fromLegacy: f.fromLegacy, fromMining: f.fromMining, toShielded: f.toShielded, toLegacy: f.toLegacy, toFee: f.toFee, pool: f.pool });

test('deshielding straight into Bonsai counts as from-shielded with its pool', () => {
  // Orchard value balance +1000 leaves Orchard; 990 lands in Bonsai, 10 fee.
  assert.deepEqual(pick(classifyTransaction(row({ orchard: 1000, pqOut: 990 }))),
    { fromShielded: 990n, fromLegacy: 0n, fromMining: 0n, toShielded: 0n, toLegacy: 0n, toFee: 0n, pool: 'orchard' });
});

test('legacy transparent upgrade excludes change returned to legacy', () => {
  assert.deepEqual(pick(classifyTransaction(row({ legacyIn: 5000, pqOut: 3000, legacyOut: 1990 }))),
    { fromShielded: 0n, fromLegacy: 3000n, fromMining: 0n, toShielded: 0n, toLegacy: 0n, toFee: 0n, pool: null });
});

test('a transaction with both sides is split shielded first, never double counted', () => {
  const f = classifyTransaction(row({ sapling: 400, legacyIn: 1000, pqOut: 1300 }));
  assert.equal(f.fromShielded, 400n);
  assert.equal(f.fromLegacy, 900n);
  assert.equal(f.pool, 'sapling');
});

test('shielding Bonsai coins counts as to-shielded; the rest goes to legacy, minus fee', () => {
  const f = classifyTransaction(row({ pqIn: 2000, ironwood: -1500, legacyOut: 450 }));
  assert.deepEqual(pick(f), { fromShielded: 0n, fromLegacy: 0n, fromMining: 0n, toShielded: 1500n, toLegacy: 450n, toFee: 50n, pool: 'ironwood' });
});

test('Bonsai to Bonsai transfers add no flow; coinbase into Bonsai is mining', () => {
  assert.deepEqual(pick(classifyTransaction(row({ pqIn: 1000, pqOut: 1000 }))),
    { fromShielded: 0n, fromLegacy: 0n, fromMining: 0n, toShielded: 0n, toLegacy: 0n, toFee: 0n, pool: null });
  const transfer = classifyTransaction(row({ pqIn: 1000, pqOut: 990 }));
  assert.equal(transfer.toFee, 10n, 'a Bonsai-to-Bonsai transfer only loses its fee');
  assert.equal(transfer.toLegacy + transfer.toShielded, 0n);
  assert.equal(classifyTransaction(row({ coinbase: true, pqOut: 625000000, orchard: -100 })).fromMining, 625000000n);
});

test('two shielded pools at once are reported as mixed', () => {
  assert.equal(classifyTransaction(row({ sapling: 100, orchard: 100, pqOut: 190 })).pool, 'mixed');
});

test('aggregates totals, pools, daily UTC series and distinct legacy sources exactly', async () => {
  const day1 = Date.parse('2026-12-07T10:00:00Z') / 1000;
  const day2 = Date.parse('2026-12-08T23:59:59Z') / 1000;
  const rows = [
    row({ txid: 'a', time: day1, orchard: 1000, pqOut: 990 }),
    row({ txid: 'b', time: day1, legacyIn: 5000, pqOut: 3000, legacyOut: 1990, legacyAddrs: ['tmA', 'tmB'] }),
    row({ txid: 'c', time: day2, legacyIn: 1, pqOut: '900000000000000000', sapling: '900000000000000000', legacyAddrs: ['tmA'] }),
    row({ txid: 'd', time: day2, pqIn: 2000, ironwood: -1500, legacyOut: 450 }),
  ];
  const pool = { async query(sql) { assert.match(sql, /pq_bonsai/); assert.match(sql, /JOIN blocks b/); return { rows }; } };
  const out = await readPostQuantumFlows(pool);
  assert.deepEqual(out.totals.fromShielded, { zat: '900000000000000990', transactions: 2 });
  assert.deepEqual(out.totals.fromLegacy, { zat: '3000', transactions: 1 });
  assert.deepEqual(out.totals.toShielded, { zat: '1500', transactions: 1 });
  assert.deepEqual(out.totals.toFee, { zat: '50', transactions: 1 });
  const sum = (ks) => ks.reduce((a, k) => a + BigInt(out.totals[k].zat), 0n);
  const created = rows.reduce((a, r) => a + BigInt(r.pq_out) - BigInt(r.pq_in), 0n);
  assert.equal(sum(['fromShielded', 'fromLegacy', 'fromMining']) - sum(['toShielded', 'toLegacy', 'toFee']), created,
    'in minus out equals the change in unspent Bonsai');
  assert.deepEqual(out.byPool.fromShielded, { orchard: '990', sapling: '900000000000000000' });
  assert.equal(out.legacySourceAddresses, 2);
  assert.deepEqual(out.daily.map((d) => [d.date, d.fromShielded, d.toLegacy]),
    [['2026-12-07', '990', '0'], ['2026-12-08', '900000000000000000', '450']]);
});

test('no Bonsai transactions means empty flows', async () => {
  const out = await readPostQuantumFlows({ async query() { return { rows: [] }; } });
  assert.equal(out.totals.fromShielded.zat, '0');
  assert.deepEqual(out.daily, []);
});
