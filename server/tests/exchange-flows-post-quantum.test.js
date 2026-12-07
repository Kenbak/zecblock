'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const x = require('../lib/exchange-flows');

const tx = (legs, valueBalance = 0n) => ({ txid: 'a'.repeat(64), blockHeight: 1, blockTime: 1, isCoinbase: false, hasSprout: false,
  valueBalance, legs, unknown: 0 });
const leg = (side, entity, zat, pq = false) => ({ side, entity, zat: BigInt(zat), pq });

test('withdrawal into a post-quantum (Bonsai) address is a post_quantum counterparty', () => {
  const r = x.classify(tx([leg('in', 'binance', 1000), leg('out', null, 990, true)]));
  assert.deepEqual(r.events.map(e => [e.direction, e.amountZat, e.counterparty]), [['withdrawal', '990', 'post_quantum']]);
});

test('deposit funded by Bonsai coins is post_quantum; legacy plus Bonsai is mixed', () => {
  const pq = x.classify(tx([leg('in', null, 500, true), leg('out', 'kraken', 490)]));
  assert.deepEqual(pq.events.map(e => e.counterparty), ['post_quantum']);
  const mixed = x.classify(tx([leg('in', null, 300, true), leg('in', null, 200), leg('out', 'kraken', 490)]));
  assert.deepEqual(mixed.events.map(e => e.counterparty), ['mixed']);
});

test('legs without the pq flag keep the earlier classification', () => {
  const r = x.classify(tx([leg('in', 'binance', 1000), { side: 'out', entity: null, zat: 990n }]));
  assert.deepEqual(r.events.map(e => e.counterparty), ['transparent']);
  const s = x.classify(tx([leg('in', 'binance', 1000)], -990n));
  assert.deepEqual(s.events.map(e => e.counterparty), ['shielded']);
});
