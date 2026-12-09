'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createBlockWarmers } = require('../lib/block-warmers');

const quiet = { warn() {} };

test('a new tip rebuilds every recently used page once, with the new tip', async () => {
  let clock = 0;
  const w = createBlockWarmers({ now: () => clock, logger: quiet });
  const seen = [];
  w.touch('rich-list:50:0', (tip) => { seen.push(['rich', tip.height]); });
  w.touch('summary', (tip) => { seen.push(['summary', tip.height]); });
  w.touch('summary', (tip) => { seen.push(['summary', tip.height]); }); // same id: one rebuild
  await w.onTip({ height: 101 });
  assert.deepEqual(seen, [['rich', 101], ['summary', 101]]);
});

test('pages nobody viewed for 10 minutes are dropped instead of rebuilt', async () => {
  let clock = 0;
  const w = createBlockWarmers({ now: () => clock, logger: quiet });
  let calls = 0;
  w.touch('idle', () => { calls += 1; });
  clock = 11 * 60 * 1000;
  await w.onTip({ height: 5 });
  assert.equal(calls, 0);
  assert.equal(w.size(), 0);
});

test('tips arriving during a pass run once afterwards, latest tip only; a failure does not stop others', async () => {
  const w = createBlockWarmers({ logger: quiet });
  const heights = [];
  let release;
  const gate = new Promise((r) => { release = r; });
  w.touch('slow', async (tip) => { heights.push(tip.height); if (tip.height === 1) await gate; });
  w.touch('broken', () => { throw new Error('db down'); });
  const first = w.onTip({ height: 1 });
  w.onTip({ height: 2 });
  w.onTip({ height: 3 });
  release();
  await first;
  assert.deepEqual(heights, [1, 3]);
});

test('ignores tips without an integer height and caps tracked pages', async () => {
  const w = createBlockWarmers({ maxEntries: 2, logger: quiet });
  w.touch('a', () => {}); w.touch('b', () => {}); w.touch('c', () => {});
  assert.equal(w.size(), 2);
  assert.equal(await w.onTip({ height: 'x' }), null);
});

test('warmTipKeyed rebuilds the same page for the new tip only', async () => {
  const { warmTipKeyed } = require('../lib/block-warmers');
  const w = createBlockWarmers({ logger: quiet });
  const calls = [];
  const listCache = { getOrLoad: async (o) => { calls.push(o); return { value: 1 }; } };
  const load = async () => 1;
  warmTipKeyed(w, listCache, { family: 'rich-list', params: { limit: 50, offset: 0, tipHeight: 100 }, cacheable: true, freshTtlSeconds: 60, staleTtlSeconds: 600, load });
  warmTipKeyed(w, listCache, { family: 'rich-list', params: { limit: 50, offset: 0, tipHeight: 100 }, cacheable: false, load }); // uncacheable: ignored
  warmTipKeyed(w, listCache, { family: 'other', params: { network: 'mainnet' }, cacheable: true, load }); // not tip keyed: ignored
  assert.equal(w.size(), 1);
  await w.onTip({ height: 101 });
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0].params, { limit: 50, offset: 0, tipHeight: 101 });
  assert.equal(calls[0].load, load);
});
