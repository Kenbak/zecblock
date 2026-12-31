'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const ts = require('typescript');
const code = ts.transpileModule(fs.readFileSync('lib/exchange-flows-view.ts', 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
}).outputText;
const view = {}; new Function('exports', 'module', code)(view, { exports: view });
const { ENTITY_IDS, EXCHANGE_SET_IDS } = require('../lib/exchange-flows');

const day = (date, coverage, d, w) => ({ date, coverage, depositsZat: d, withdrawalsZat: w, depositCount: d == null ? null : 1, withdrawalCount: w == null ? null : 1 });

test('exchanges page entities match the classifier; Hyperunit is bridge custody outside the totals', () => {
  assert.deepEqual([...view.EXCHANGE_ENTITIES.map(e => e.id)].sort(), [...ENTITY_IDS].sort());
  assert.equal(view.entityById('hyperunit').kind, 'bridge');
  assert.ok(!view.HEADLINE_IDS.includes('hyperunit'));
  // The hub's largest movements use entity=exchanges, so its set must be the headline set.
  assert.deepEqual([...view.HEADLINE_IDS].sort(), [...EXCHANGE_SET_IDS].sort());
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

test('USD values each day at its own close; unpriced days are counted, never valued at zero', () => {
  const days = [day('2026-11-01', 'complete', '200000000', '100000000'), day('2026-11-02', 'complete', '100000000', '0'), day('2026-11-03', 'none', null, null)];
  const usd = view.usdOf(days, new Map([['2026-11-01', 1000]]));
  assert.deepEqual(usd, { inUsd: 2000, outUsd: 1000, netUsd: 1000, unpricedDays: 1 });
  assert.equal(view.usdAt('150000000', '2026-11-01', new Map([['2026-11-01', 700]])), 1050);
  assert.equal(view.usdAt('150000000', '2026-11-09', new Map()), null);
  assert.equal(view.formatUSD(1_458_300_000), '$1.46B');
  assert.equal(view.formatSignedUSD(-3_590_000), '−$3.59M');
  assert.equal(view.formatSignedUSD(27_300), '+$27.3K');
});

test('bubble packing is deterministic and circles never overlap; area follows volume', () => {
  const items = [5000, 4200, 3000, 900, 400, 120, 60, 30, 10, 2, 0].map((value, i) => ({ id: `e${i}`, value }));
  const a = view.packCircles(items, 120), b = view.packCircles(items, 120);
  assert.deepEqual(a, b);
  assert.equal(a.length, 10, 'zero volume gets no bubble');
  for (let i = 0; i < a.length; i++) for (let j = i + 1; j < a.length; j++) {
    assert.ok(Math.hypot(a[i].x - a[j].x, a[i].y - a[j].y) >= a[i].r + a[j].r, `${a[i].id} overlaps ${a[j].id}`);
  }
  assert.ok(Math.abs(a[1].r / a[0].r - Math.sqrt(4200 / 5000)) < 1e-9);
  assert.equal(view.heatIntensity(0, 100), 0);
  assert.equal(view.heatIntensity(-100, 100), -1);
  assert.ok(view.heatIntensity(10, 1000) > 0.3, 'small days stay visible on the log scale');
});

test('trace sums: exact over the chosen entities, shares of traced value only, pending kept apart', () => {
  const side = (keys, values) => Object.fromEntries(keys.map((k, i) => [k, { zat: values[i], count: 1 }]));
  const W = ['shielded', 'moved', 'held', 'pending'], D = ['shielded', 'mining', 'transparent', 'pending'];
  const byEntity = [
    { id: 'kraken', withdrawals: side(W, ['300', '500', '200', '1000']), deposits: side(D, ['0', '50', '150', '0']) },
    { id: 'hyperunit', withdrawals: side(W, ['9007199254740993', '0', '0', '0']), deposits: side(D, ['0', '0', '0', '0']) },
  ];
  const sums = view.sumTraces(byEntity, view.HEADLINE_IDS);
  assert.equal(sums.withdrawals.shielded.zat, 300n, 'the headline set leaves Hyperunit out');
  assert.equal(view.sumTraces(byEntity, ['kraken', 'hyperunit']).withdrawals.shielded.zat, 9007199254741293n, 'sums stay exact beyond 2^53');
  const w = view.traceShares(sums.withdrawals, view.WITHDRAWAL_TRACE);
  assert.equal(w.total, 1000n, 'pending is not part of the traced total');
  // Responses from before post_quantum existed read it as zero, never undefined.
  assert.deepEqual(w.parts.map(p => [p.key, p.share]), [['shielded', 0.3], ['post_quantum', 0], ['moved', 0.5], ['held', 0.2]]);
  assert.equal(w.pending.zat, 1000n);
  assert.deepEqual(view.traceShares(sums.deposits, view.DEPOSIT_TRACE).parts.map(p => p.share), [0, 0.25, 0, 0.75]);
  assert.deepEqual(view.traceShares(view.sumTraces([], ['kraken']).withdrawals, view.WITHDRAWAL_TRACE).parts.map(p => p.share), [0, 0, 0, 0]);
  const pq = view.sumTraces([{ id: 'kraken', withdrawals: side([...W, 'post_quantum'], ['0', '0', '0', '0', '400']),
    deposits: side([...D, 'post_quantum'], ['0', '0', '100', '0', '300']) }], ['kraken']);
  assert.deepEqual(view.traceShares(pq.withdrawals, view.WITHDRAWAL_TRACE).parts.map(p => [p.key, p.share]),
    [['shielded', 0], ['post_quantum', 1], ['moved', 0], ['held', 0]], 'withdrawals into Bonsai coins');
  assert.deepEqual(view.traceShares(pq.deposits, view.DEPOSIT_TRACE).parts.map(p => [p.key, p.share]),
    [['shielded', 0], ['mining', 0], ['post_quantum', 0.75], ['transparent', 0.25]], 'deposits funded by Bonsai coins');
  assert.equal(view.sumTraces(null, view.HEADLINE_IDS), null);
  assert.deepEqual([view.formatShare(0.75), view.formatShare(0.054), view.formatShare(0.0004), view.formatShare(0)], ['75%', '5.4%', '<0.1%', '0%']);
  assert.deepEqual([view.formatShare(0.9986), view.formatShare(0.9996), view.formatShare(1), view.formatShare(0.93)], ['99.9%', '>99.9%', '100%', '93%'], 'near 100% keeps a decimal');
});

test('balance buckets keep the end-of-bucket balance and leave unknown days as gaps', () => {
  const v = view;
  const days = [
    { date: '2026-11-29', coverage: 'complete', balanceZat: '100000000' },
    { date: '2026-11-30', coverage: 'complete', balanceZat: '250000000' },
    { date: '2026-12-01', coverage: 'partial', balanceZat: '200000000' },
    { date: '2026-12-02', coverage: 'none', balanceZat: null },
  ];
  const { granularity, points } = v.balanceBuckets(days);
  assert.equal(granularity, 'day');
  assert.deepEqual(points.map(p => [p.from, p.zec, p.partial]), [['2026-11-29', 1, false], ['2026-11-30', 2.5, false], ['2026-12-01', 2, true], ['2026-12-02', null, false]]);
  assert.deepEqual(v.balanceChange(days), { firstDate: '2026-11-29', lastDate: '2026-12-01', firstZat: 100000000n, lastZat: 200000000n, changeZat: 100000000n });
});

test('unclassified change starts after the first close and ends at the last complete UTC day', () => {
  const balances = [
    { date: '2026-12-28', coverage: 'complete', balanceZat: '9007199254740993' },
    { date: '2026-12-29', coverage: 'complete', balanceZat: '9007199254741000' },
    { date: '2026-12-30', coverage: 'complete', balanceZat: '9007199254741013' },
    { date: '2026-12-31', coverage: 'partial', balanceZat: '1' },
  ];
  const flows = [
    day('2026-12-28', 'complete', '999', '0'),
    day('2026-12-29', 'complete', '10', '5'),
    day('2026-12-30', 'complete', '25', '10'),
    day('2026-12-31', 'partial', '0', '500'),
  ];
  const result = () => view.unclassifiedChange(balances, flows);
  assert.deepEqual(result(), { zat: 0n, lastDate: '2026-12-30' });
  flows[2].depositsZat = '30';
  flows[3].coverage = 'complete';
  assert.deepEqual(result(), { zat: -5n, lastDate: '2026-12-30' });
  flows[2].withdrawalsZat = '18';
  flows[3].coverage = 'partial';
  balances[3].coverage = 'complete';
  assert.deepEqual(result(), { zat: 3n, lastDate: '2026-12-30' });
  assert.equal(view.unclassifiedChange(balances.slice(3), flows.slice(3)), null);
});

test('unclassified change needs complete, consecutive days in both series', () => {
  const flows = ['2026-12-28', '2026-12-29', '2026-12-30'].map(date => day(date, 'complete', '1', '0'));
  const balances = flows.map(({ date, coverage }) => ({ date, coverage, balanceZat: '10' }));
  assert.equal(view.unclassifiedChange(balances, flows.slice(1)), null);
  assert.equal(view.unclassifiedChange([balances[0], balances[2]], [flows[0], flows[2]]), null);
  for (const coverage of ['none', 'partial']) {
    assert.equal(view.unclassifiedChange(balances.with(1, { ...balances[1], coverage }), flows), null);
    assert.equal(view.unclassifiedChange(balances, flows.with(1, { ...flows[1], coverage })), null);
  }
  assert.equal(view.unclassifiedChange(balances, flows.with(1, { ...flows[1], date: '2026-12-28' })), null);
  assert.equal(view.unclassifiedChange(balances, view.sumDays([flows, flows.with(1, { ...flows[1], depositsZat: null })])), null);
  assert.equal(view.unclassifiedChange(balances.with(1, { ...balances[1], balanceZat: null }), flows), null);
});

test('ZEC held shows the signed unclassified amount and cutoff only when it rounds away from zero', () => {
  for (const zat of [0n, 49999999n, -49999999n]) assert.ok(view.roundsToZeroZec(zat));
  for (const zat of [50000000n, -50000000n]) assert.ok(!view.roundsToZeroZec(zat));
  const page = fs.readFileSync('app/exchanges/page.tsx', 'utf8');
  assert.match(page, /ZEC held[\s\S]+!roundsToZeroZec\(unclassified.zat\)[\s\S]+Moved, not classified:/);
  assert.match(page, /title=\{exactZec\(unclassified.zat\)\}>\{formatZec\(unclassified.zat, \{ signed: true \}\)/);
  assert.match(page, /net through .*\{unclassified.lastDate\} UTC/);
});

test('balances and flows are compared only when both are current and cover the same wallets', () => {
  const balances = { status: 'ok', labelVersion: 'c1:a', byEntity: [{ id: 'kraken' }, { id: 'gemini' }] };
  const flow = (entity, over) => ({ status: 'ok', labelVersion: 'c1:a', entity, ...over });
  const flows = [flow('gemini'), flow('kraken')], ids = ['gemini', 'kraken'];
  assert.equal(view.sameDataset(balances, flows, ids), true);
  // New labels being applied: same version on both sides, but stale.
  assert.equal(view.sameDataset({ ...balances, status: 'stale' }, flows, ids), false);
  assert.equal(view.sameDataset(balances, [flow('gemini', { status: 'stale' }), flows[1]], ids), false);
  assert.equal(view.sameDataset(balances, [flow('gemini', { labelVersion: 'c1:b' }), flows[1]], ids), false);
  assert.equal(view.sameDataset({ ...balances, labelVersion: undefined }, ids.map(id => flow(id, { labelVersion: undefined })), ids), false);
  assert.equal(view.sameDataset({ ...balances, byEntity: [...balances.byEntity, { id: 'other' }] }, flows, ids), false);
  assert.equal(view.sameDataset(balances, flows.slice(1), ids), false);
  assert.match(fs.readFileSync('app/exchanges/page.tsx', 'utf8'), /sameDataset\(balances, headlineSeries, headlineIds\)\s+\? unclassifiedChange/);
});
