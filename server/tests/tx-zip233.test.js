'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');

const file = path.join(__dirname, '../../app/tx/[txid]/components/zip233.ts');
const code = ts.transpileModule(fs.readFileSync(file, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
const mod = { exports: {} };
new Function('require', 'module', 'exports', code)(require, mod, mod.exports);
const { removedFromCirculation } = mod.exports;

test('formats the removed amount exactly, with 8 decimals', () => {
  assert.equal(removedFromCirculation({ zip233AmountZat: '10000' }), '0.00010000');
  assert.equal(removedFromCirculation({ zip233AmountZat: '2100000000000001' }), '21000000.00000001');
});

test('shows nothing when nothing was removed or the amount is unknown', () => {
  for (const zip233AmountZat of [null, undefined, '0', '-5', 'abc', '1.5']) {
    assert.equal(removedFromCirculation({ zip233AmountZat }), null, String(zip233AmountZat));
  }
});
