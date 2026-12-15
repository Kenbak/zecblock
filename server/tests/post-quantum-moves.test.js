'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { buildMoves } = require('../api/lib/post-quantum-moves');

const row = (o) => ({
  txid: o.txid, block_time: 1797000000, is_coinbase: o.coinbase ?? false, height: o.height ?? 3685100, tx_index: 1,
  vb_sapling: String(o.sapling ?? 0), vb_orchard: String(o.orchard ?? 0), vb_ironwood: '0',
  pq_out: String(o.pqOut ?? 0), legacy_out: String(o.legacyOut ?? 0),
  pq_in: String(o.pqIn ?? 0), legacy_in: String(o.legacyIn ?? 0),
  legacy_in_addresses: (o.sources ?? []).map((s) => s.address),
  legacy_in_by_address: (o.sources ?? []).map((s) => ({ address: s.address, zat: String(s.zat) })),
});

test('lists only moves of existing coins into Bonsai, newest first, up to the limit', async () => {
  const rows = [
    row({ txid: 'within', pqIn: 1000, pqOut: 990 }),
    row({ txid: 'out', pqIn: 1000, orchard: -990 }),
    row({ txid: 'a', orchard: 500, pqOut: 490 }),
    row({ txid: 'b', coinbase: true, pqOut: 312 }),
    row({ txid: 'c', sapling: 100, pqOut: 90 }),
  ];
  const moves = await buildMoves(rows, 2, async () => []);
  // 'b' is a block reward paid to Bonsai: new coins, not a move.
  assert.deepEqual(moves.map((m) => [m.txid, m.zat, m.source, m.pool]),
    [['a', '490', 'shielded', 'orchard'], ['c', '90', 'shielded', 'sapling']]);
});

test('reports the part moved from already-exposed keys, split by what each address spent', async () => {
  const rows = [row({
    txid: 't', legacyIn: 3000, pqOut: 2900, legacyOut: 0,
    sources: [{ address: 't1old', zat: 2000 }, { address: 't1new', zat: 1000 }],
  })];
  const seen = [];
  const moves = await buildMoves(rows, 10, async (sources) => { seen.push(...sources); return [true, false]; });
  assert.deepEqual(seen, [{ address: 't1old', height: 3685100 }, { address: 't1new', height: 3685100 }]);
  const [m] = moves;
  assert.equal(m.source, 'transparent');
  assert.equal(m.fromTransparentZat, '2900');
  assert.equal(m.fromExposedZat, '1933'); // 2900 x 2/3; the spare zatoshi goes to the larger remainder (t1new)
  assert.equal(m.sourceAddresses, 2);
  assert.equal(m.exposedSourceAddresses, 1);
});

test('a move fed by a shielded pool and transparent inputs is mixed', async () => {
  const [m] = await buildMoves([row({ txid: 'm', sapling: 400, legacyIn: 1000, pqOut: 1300, sources: [{ address: 't1x', zat: 1000 }] })], 5, async () => [false]);
  assert.equal(m.source, 'mixed');
  assert.equal(m.fromShieldedZat, '400');
  assert.equal(m.fromTransparentZat, '900');
  assert.equal(m.fromExposedZat, '0');
});
