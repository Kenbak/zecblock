// Pool page titles and headings must not repeat "pool" ("ZEC Mining Pool Zcash Mining Pool").
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');

const exports_ = {};
vm.runInNewContext(ts.transpileModule(fs.readFileSync('lib/zcashmining.ts', 'utf8'), {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
}).outputText, { exports: exports_, require });
const { POOL_PAGE_NAMES, poolHeading, poolPageTitle } = exports_;

test('names that already end in "Pool" are not given a second "pool"', () => {
  assert.equal(poolPageTitle('ZEC Mining Pool'), 'ZEC Mining Pool: Zcash Pool Score, Fees & Orphan Rate | ZecBlock');
  assert.equal(poolHeading('ZEC Mining Pool'), 'ZEC Mining Pool');
  assert.equal(poolPageTitle('Luxor'), 'Luxor Zcash Mining Pool: Score, Fees & Orphan Rate | ZecBlock');
  assert.equal(poolHeading('Luxor'), 'Luxor mining pool');
  assert.equal(poolHeading('Molepool'), 'Molepool mining pool');
});

test('no pool page title or heading says "pool" twice in a row', () => {
  for (const name of [...Object.values(POOL_PAGE_NAMES), 'Sluicey Pool', 'zecminingpool.com']) {
    for (const text of [poolPageTitle(name), poolHeading(name)]) {
      assert.doesNotMatch(text, /\bpool\b[^:|]*\bmining pool\b/i, text);
    }
  }
});

test('the pool page heading uses the same name as its title', () => {
  const page = fs.readFileSync('app/mining/pool/[slug]/page.tsx', 'utf8');
  assert.match(page, /const name = POOL_PAGE_NAMES\[slug\] \?\?/);
  assert.match(page, /title: poolPageTitle\(name\)/);
  assert.match(page, /\{poolHeading\(name\)\}/);
});
