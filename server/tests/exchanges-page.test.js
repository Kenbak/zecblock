'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const ts = require('typescript');
const code = ts.transpileModule(fs.readFileSync('lib/exchange-flows-view.ts', 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
}).outputText;
const view = {}; new Function('exports', 'module', code)(view, { exports: view });
const { ENTITY_IDS } = require('../lib/exchange-flows');

const day = (date, coverage, d, w) => ({ date, coverage, depositsZat: d, withdrawalsZat: w, depositCount: d == null ? null : 1, withdrawalCount: w == null ? null : 1 });

test('exchanges page entities match the classifier; Hyperunit is bridge custody outside the totals', () => {
  assert.deepEqual([...view.EXCHANGE_ENTITIES.map(e => e.id)].sort(), [...ENTITY_IDS].sort());
  assert.equal(view.entityById('hyperunit').kind, 'bridge');
  assert.ok(!view.HEADLINE_IDS.includes('hyperunit'));
});

test('uncovered days are unknown, never zero, in totals and summed series', () => {
  const a = [day('2016-10-27', 'none', null, null), day('2016-10-28', 'complete', '300000000', '100000000')];
  const b = [day('2016-10-27', 'complete', '5', '5'), day('2016-10-28', 'partial', '100000000', '0')];
  const sum = view.sumDays([a, b]);
  assert.deepEqual(sum.map(d => [d.coverage, d.depositsZat]), [['none', null], ['partial', '400000000']]);
  const t = view.totalsOf(sum);
  assert.deepEqual([t.depositsZat, t.withdrawalsZat, t.netZat, t.coveredDays, t.uncoveredDays], [400000000n, 100000000n, 300000000n, 1, 1]);
  const chart = view.chartBuckets(sum);
  assert.equal(chart.buckets[0].inZec, null);
  assert.deepEqual([chart.buckets[1].inZec, chart.buckets[1].outZec, chart.buckets[1].partial], [4, -1, true]);
});

test('selection: unknown windows or exchanges are invalid; tracking params are ignored; links are canonical', () => {
  assert.equal(view.parseSelection({ window: '2y' }), null);
  assert.equal(view.parseSelection({ exchange: 'ftx' }), null);
  assert.equal(view.parseSelection({ window: ['7d', '30d'] }), null);
  assert.deepEqual(view.parseSelection({ utm_source: 'x', fbclid: 'y' }), { window: '30d', exchange: null });
  assert.equal(view.selectionHref('30d', null), '/exchanges');
  assert.equal(view.selectionHref('7d', 'kraken'), '/exchanges?window=7d&exchange=kraken');
  assert.deepEqual(view.windowRange('7d', Date.parse('2026-11-29T12:00:00Z')), { from: '2026-11-22', to: '2026-11-29' });
  assert.equal(view.windowRange('all').from, '2016-10-28');
});

test('ZEC formatting stays exact in zatoshis and signs net', () => {
  assert.equal(view.formatZec(-5_165_400_000_000n), '−51,654 ZEC');
  assert.equal(view.formatZec(150_000_000n, { signed: true }), '+2 ZEC');
  assert.equal(view.exactZec('4322456120550'), '43,224.5612055 ZEC');
  assert.equal(view.exactZec(-100000000n), '−1 ZEC');
});
