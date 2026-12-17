'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const ts = require('typescript');

const code = ts.transpileModule(fs.readFileSync('lib/post-quantum-exposed-moves.ts', 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;
const mod = { exports: {} };
new Function('module', 'exports', 'require', code)(mod, mod.exports, () => { throw new Error('no imports expected'); });
const { buildExposedMoves } = mod.exports;

test('no moves, or a withheld series, gives no points', () => {
  assert.deepEqual(buildExposedMoves(undefined), []);
  assert.deepEqual(buildExposedMoves(null), []);
  assert.deepEqual(buildExposedMoves([]), []);
});

test('running totals start from zero, fill days without moves and stay exact in zatoshis', () => {
  const points = buildExposedMoves([
    { date: '2026-12-20', movedZat: '300000000', fromExposedZat: '0', addresses: 1, exposedAddresses: 0 },
    { date: '2026-12-17', movedZat: '2337509', fromExposedZat: '2147509', addresses: 4, exposedAddresses: 3 },
    { date: '2026-12-18', movedZat: '9007199254740993', fromExposedZat: '9007199254740993', addresses: 1, exposedAddresses: 1 },
  ]);
  assert.deepEqual(points.map((p) => [p.date, p.exposedZat, p.hiddenZat, p.movedZat, p.dayExposedZat]), [
    ['2026-12-16', '0', '0', '0', '0'],
    ['2026-12-17', '2147509', '190000', '2337509', '2147509'],
    ['2026-12-18', '9007199256888502', '190000', '9007199257078502', '9007199254740993'],
    ['2026-12-19', '9007199256888502', '190000', '9007199257078502', '0'], // no moves: carries the total
    ['2026-12-20', '9007199256888502', '300190000', '9007199557078502', '0'],
  ]);
  assert.equal(points[1].exposed, 0.02147509);
  assert.equal(points[1].hidden, 0.0019);
  // Zero at the start of the first day; each total at the end of its day.
  assert.equal(points[0].t, Date.parse('2026-12-17T00:00:00Z'));
  assert.equal(points[1].t, Date.parse('2026-12-18T00:00:00Z'));
});
