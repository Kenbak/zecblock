const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');

function load(storage, now) {
  const exports = {};
  const window = { localStorage: storage };
  const DateStub = { now: () => now.value };
  vm.runInNewContext(ts.transpileModule(fs.readFileSync('hooks/useLastGoodData.ts', 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS },
  }).outputText, { exports, window, Date: DateStub, JSON, require: () => ({ useEffect() {}, useState: v => [v, () => {}] }) });
  return exports;
}

function memoryStorage() {
  const map = new Map();
  return { getItem: k => map.get(k) ?? null, setItem: (k, v) => map.set(k, String(v)), map };
}

test('last good copy round-trips and expires after its max age', () => {
  const storage = memoryStorage();
  const now = { value: 1_000_000 };
  const { readLastGood, writeLastGood } = load(storage, now);
  writeLastGood('reorgs:observed', { orphanedBlocks: [{ hash: 'a' }] });
  assert.deepEqual(readLastGood('reorgs:observed', 60_000), { data: { orphanedBlocks: [{ hash: 'a' }] }, savedAt: 1_000_000 });
  now.value += 60_001;
  assert.equal(readLastGood('reorgs:observed', 60_000), null);
});

test('corrupt, missing or unavailable storage falls back to no copy', () => {
  const storage = memoryStorage();
  const { readLastGood } = load(storage, { value: 1 });
  assert.equal(readLastGood('missing', 1000), null);
  storage.setItem('zecblock:last-good:v1:bad', '{not json');
  assert.equal(readLastGood('bad', 1000), null);
  const broken = load({ getItem() { throw new Error('denied'); }, setItem() { throw new Error('quota'); } }, { value: 1 });
  assert.doesNotThrow(() => broken.writeLastGood('x', { a: 1 }));
  assert.equal(broken.readLastGood('x', 1000), null);
});

test('reorgs page keeps the last good lists and names lists it could not load', () => {
  const page = fs.readFileSync('app/reorgs/ReorgsClient.tsx', 'utf8');
  for (const key of ['reorgs:uncles', 'reorgs:observed', 'reorgs:forks']) {
    assert.match(page, new RegExp(`useLastGoodData\\('${key}', \\w+\\.data, \\w+\\.error != null\\)`));
  }
  assert.match(page, /temporarily unavailable, so counts below leave them out/);
  assert.match(page, /couldn't refresh, showing data saved/);
});

test('the saved copy is used only after the live request failed', () => {
  const hook = fs.readFileSync('hooks/useLastGoodData.ts', 'utf8');
  assert.match(hook, /return failed && stored \?/);
});
