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
const { buildBonsaiRate, formatRate } = mod.exports;

test('Bonsai rate is Bonsai ZEC over the transparent pool, starting the day before the first coin', () => {
  const rate = buildBonsaiRate({
    points: [
      { date: '2026-12-01', transparent: 1000 },
      { date: '2026-12-02', transparent: 1000 },
      { date: '2026-12-03', transparent: 1000 },
      { date: '2026-12-04', transparent: 2000 },
    ],
    postQuantum: [
      { date: '2026-12-02', zat: '0' },
      { date: '2026-12-03', zat: '0' },
      { date: '2026-12-04', zat: '1000000000' },
    ],
  });
  assert.deepEqual(rate.map(p => [p.date, p.pct]), [['2026-12-03', 0], ['2026-12-04', 0.5]]);
});

test('days without balances are skipped, never drawn as zero', () => {
  assert.deepEqual(buildBonsaiRate({ points: [{ date: '2026-12-01', transparent: null }], postQuantum: [{ date: '2026-12-01', zat: '5' }] }), []);
  assert.deepEqual(buildBonsaiRate(null), []);
});

test('rates keep readable digits for tiny and large shares', () => {
  assert.equal(formatRate(null), '—');
  assert.equal(formatRate(0), '0%');
  assert.equal(formatRate(0.0093842), '0.0094%');
  assert.equal(formatRate(0.00001), '<0.0001%');
  assert.equal(formatRate(1.23456), '1.23%');
  assert.equal(formatRate(16.123), '16.1%');
});
