'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const ts = require('typescript');

const code = ts.transpileModule(fs.readFileSync('lib/bonsai-budget.ts', 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;
const mod = { exports: {} };
new Function('module', 'exports', 'require', code)(mod, mod.exports, () => { throw new Error('no imports expected'); });
const { bonsaiBudgetView, formatBudgetPct } = mod.exports;

const limits = { regularKeyLimit: 2 ** 21, custodyKeyLimit: 2 ** 28 };

test('up to the regular limit, usage is measured against it', () => {
  const view = bonsaiBudgetView({ ...limits, signaturesUsed: 102_760 });
  assert.equal(view.basis, 'regular');
  assert.equal(view.limit, 2_097_152);
  assert.equal(view.pastRegularLimit, false);
  assert.equal(view.tone, 'ok');
  assert.equal(view.pctLabel, '4.9%');
});

test('exactly at the regular limit is still a regular-key reading', () => {
  const view = bonsaiBudgetView({ ...limits, signaturesUsed: 2 ** 21 });
  assert.equal(view.basis, 'regular');
  assert.equal(view.pctLabel, '100%');
  assert.equal(view.tone, 'danger');
});

test('past the regular limit, switch to the custody limit and keep warning', () => {
  const view = bonsaiBudgetView({ ...limits, signaturesUsed: 2 ** 21 + 1 });
  assert.equal(view.basis, 'custody');
  assert.equal(view.limit, 268_435_456);
  assert.equal(view.pastRegularLimit, true);
  assert.equal(view.tone, 'warn');
  assert.equal(view.pctLabel, '0.78%');
});

test('near the custody limit is danger', () => {
  assert.equal(bonsaiBudgetView({ ...limits, signaturesUsed: 250_000_000 }).tone, 'danger');
});

test('percent labels', () => {
  assert.equal(formatBudgetPct(0), '0%');
  assert.equal(formatBudgetPct(1 / 2 ** 21), '<0.01%');
  assert.equal(formatBudgetPct(0.5), '50%');
});
