'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');

function load(file) {
  const filename = path.resolve(file);
  const code = ts.transpileModule(fs.readFileSync(filename, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true } }).outputText;
  const m = { exports: {} };
  const local = name => {
    if (!name.startsWith('.') && !name.startsWith('@/')) return require(name);
    const base = name.startsWith('@/') ? path.resolve(name.slice(2)) : path.resolve(path.dirname(filename), name);
    if (fs.existsSync(`${base}.ts`)) return load(`${base}.ts`);
    return require(base);
  };
  new Function('module', 'exports', 'require', code)(m, m.exports, local);
  return m.exports;
}

const { summarizeSwaps, describeVenue } = load('lib/swap-summary.ts');

// /v1/crosschain analytics, 2026-12-29 (trimmed).
const payload = (summary, coverage = {}) => ({ data: {
  start: '2026-11-29T16:23:58.981Z', end: '2026-12-29T16:23:58.981Z',
  coverage: { stale: false, earliest: '2025-03-30T23:45:39.758Z', ...coverage },
  summary: { swaps: 1881, volume_usd: '10834560.79', inflow_usd: '8557490.20', outflow_usd: '2277070.59', inflow_zec: '11585.23976486', outflow_zec: '2919.66190022', missing_usd: 0, missing_zec: 0, ...summary },
} });
const near = payload({ swaps: 26703, volume_usd: '138895070.36', inflow_zec: '79284.75422134', outflow_zec: '105855.90457565' });

test('each venue gets its own sentence, largest first, never a combined total', () => {
  const summary = summarizeSwaps({ thorchain: payload({ missing_usd: 14 }), 'near-intents': near, maya: payload({ swaps: 810, volume_usd: '1161447.74' }) });
  assert.deepEqual(summary.venues.map(v => v.label), ['NEAR Intents', 'THORChain', 'Maya']);
  assert.equal(summary.venues[0].text, '26,703 swaps worth $138.9M. 79,285 ZEC swapped in and 105,856 ZEC swapped out.');
  assert.equal(summary.venues[0].note, null);
  assert.equal(summary.venues[1].note, '14 swaps have no dollar value and are not in the volume.');
  assert.equal(summary.asOf, 'December 29, 2026 at 16:23 UTC');
  assert.deepEqual(summary.unavailable, []);
});

test('missing amounts and short records are stated', () => {
  assert.equal(describeVenue('maya', payload({ missing_usd: 1, missing_zec: 2 }, { earliest: '2026-12-10T00:00:00Z' })).note,
    'Records start on December 10, 2026. 1 swap has no dollar value and is not in the volume. 2 swaps have no ZEC amount and are not in the ZEC totals.');
});

test('a stale or absent venue is named as unavailable, and none at all gives no summary', () => {
  assert.deepEqual(summarizeSwaps({ 'near-intents': near, maya: payload({}, { stale: true }), thorchain: null }).unavailable, ['Maya', 'THORChain']);
  assert.equal(summarizeSwaps({ maya: null }), null);
  assert.equal(describeVenue('maya', payload({ missing_usd: undefined })), null, 'unknown missing count is not zero');
});
