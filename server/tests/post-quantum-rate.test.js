'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const ts = require('typescript');

const code = ts.transpileModule(fs.readFileSync('lib/post-quantum-rate.ts', 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;
const mod = { exports: {} };
new Function('module', 'exports', 'require', code)(mod, mod.exports, () => { throw new Error('no imports expected'); });
const { buildRates, formatRate } = mod.exports;

test('Bonsai rate is Bonsai ZEC over the transparent pool; Ironwood over all shielded pools', () => {
  const rates = buildRates({
    points: [
      { date: '2026-12-01', transparent: 1000, shielded: 0, ironwood: 0 },
      { date: '2026-12-02', transparent: 1000, shielded: 200, ironwood: 0 },
      { date: '2026-12-03', transparent: 1000, shielded: 200, ironwood: 50 },
      { date: '2026-12-04', transparent: 2000, shielded: 200, ironwood: 100 },
    ],
    postQuantum: [
      { date: '2026-12-02', zat: '0' },
      { date: '2026-12-03', zat: '0' },
      { date: '2026-12-04', zat: '1000000000' },
    ],
  });
  // Each line starts the day before its pool first held anything.
  assert.deepEqual(rates.bonsai.map(p => [p.date, p.pct]), [['2026-12-03', 0], ['2026-12-04', 0.5]]);
  assert.deepEqual(rates.ironwood.map(p => [p.date, p.pct]), [['2026-12-02', 0], ['2026-12-03', 25], ['2026-12-04', 50]]);
});

test('days without balances are skipped, never drawn as zero', () => {
  const rates = buildRates({ points: [{ date: '2026-12-01', transparent: null, shielded: 100, ironwood: 10 }], postQuantum: [{ date: '2026-12-01', zat: '5' }] });
  assert.deepEqual(rates.bonsai, []);
  assert.equal(rates.ironwood.length, 1);
  assert.deepEqual(buildRates(null), { bonsai: [], ironwood: [] });
});

test('rates keep readable digits for tiny and large shares', () => {
  assert.equal(formatRate(null), '—');
  assert.equal(formatRate(0), '0%');
  assert.equal(formatRate(0.0093842), '0.0094%');
  assert.equal(formatRate(0.00001), '<0.0001%');
  assert.equal(formatRate(1.23456), '1.23%');
  assert.equal(formatRate(16.123), '16.1%');
});
