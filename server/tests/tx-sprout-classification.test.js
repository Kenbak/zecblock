'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');

const dir = path.join(__dirname, '../../app/tx/[txid]/components');
function load(file, stubs = {}) {
  const code = ts.transpileModule(fs.readFileSync(path.join(dir, file), 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true } }).outputText;
  const module_ = { exports: {} };
  new Function('require', 'module', 'exports', code)((name) => stubs[name] ?? require(name), module_, module_.exports);
  return module_.exports;
}

const zcash = { isBonsaiAddress: (address) => /^(tu|tutest|turegtest)1/.test(address || '') };
const classification = load('tx-classification.ts', { '@/lib/zcash': zcash });
const { classifyTransaction } = classification;
const { generateTxSummary } = load('tx-summary.tsx', {
  'next/link': (props) => React.createElement('a', { href: props.href }, props.children),
  '@/lib/config': { CURRENCY: 'ZEC' },
  '@/lib/zcash': zcash,
  '@/components/AddressWithLabel': { AddressWithLabel: ({ address }) => address, AddressDisplay: ({ address }) => address },
  './tx-classification': classification,
});

const base = { inputs: [], outputs: [], saplingSpendCount: 0, saplingOutputCount: 0, orchardActions: 0, ironwoodActions: 0, hasShieldedData: true };
const summary = (data) => renderToStaticMarkup(React.createElement(React.Fragment, null, generateTxSummary(data, classifyTransaction(data))));

const { transformExpressTxData } = load('transform-tx-data.ts', {
  '@/lib/format-numbers': { zatToZec: value => Number(value) / 1e8 },
});
const container = ({ children }) => children;
const { OutputsSection } = load('OutputsSection.tsx', {
  'next/link': ({ href, children, prefetch, ...props }) => {
    assert.equal(prefetch, false);
    return React.createElement('a', { href, ...props }, children);
  },
  '@/lib/config': { CURRENCY: 'ZEC' },
  '@/lib/zcash': zcash,
  '@/lib/seo': { truncateHash: (hash, start, end) => hash.slice(0, start) + '...' + hash.slice(-end) },
  '@/components/ui/Card': { Card: container, CardHeader: container, CardBody: container },
  '@/components/ui/Badge': { Badge: container },
  '@/components/ui/TxTypeBadge': { TxTypeBadge: () => null },
  '@/components/ui/RedactedAmount': { RedactedAmount: () => null },
  '@/components/CopyButton': { CopyButton: () => null },
});
function renderOutputs(outputs, overrides = {}) {
  const data = transformExpressTxData({ status: 'confirmed', isCanonical: true, outputs, ...overrides });
  return renderToStaticMarkup(React.createElement(OutputsSection, { data, classification: classifyTransaction(data) }));
}

test('transparent outputs link to the spender and show unspent addressless outputs', () => {
  const spender = '1234abcd'.repeat(8);
  const html = renderOutputs([
    { address: 't1Out', value: '123', spent: true, spent_txid: spender },
    { address: null, value: '400', spent: false, spent_txid: null },
  ]);
  assert.match(html, /Spent in /);
  assert.ok(html.includes(`href="/tx/${spender}"`));
  assert.ok(html.includes(`aria-label="Spent in transaction ${spender}"`));
  assert.match(html, />1234ab\.\.\.abcd<\/a>/);
  assert.match(html, /No address.*Unspent/);
});

test('data outputs, older responses and noncanonical transactions have no spend label', () => {
  const output = { value: '100', spent: false, spent_txid: null };
  const hidden = /Unspent|Spent in|href="\/tx\//;
  assert.doesNotMatch(renderOutputs([
    { ...output, script_type: 'nulldata' },
    { ...output, address: null, value: '0' },
    { value: '10', spent: false },
    { value: '10', spent: true },
    { value: '10', spent_txid: null },
    { ...output, spent: true },
  ]), hidden);
  for (const status of ['stale', 'pending']) {
    assert.doesNotMatch(renderOutputs([output], { status, isCanonical: false }), hidden);
  }
});

// Mainnet c0174bcd…7e1a (block 3,537,885): one JoinSplit releasing
// 9,093.61122623 ZEC from Sprout into two Sapling outputs.
const sproutToSapling = { ...base, hasSprout: true, saplingOutputCount: 2, valueBalanceSapling: -9093.61102623, valueBalanceSprout: 9093.61122623 };

test('a Sprout JoinSplit feeding Sapling outputs is a Sprout → Sapling migration, not Sapling → Sapling', () => {
  const c = classifyTransaction(sproutToSapling);
  assert.equal(c.txType, 'MIGRATION');
  assert.equal(c.migrationSourcePool, 'Sprout');
  assert.equal(c.migrationDestPool, 'Sapling');
  assert.match(summary(sproutToSapling), /^Sprout → Sapling pool migration\. 9093\.6110 ZEC left the legacy Sprout pool/);
});

test('the same shape without a JoinSplit stays a Sapling transaction', () => {
  const c = classifyTransaction({ ...sproutToSapling, hasSprout: false });
  assert.equal(c.migrationSourcePool, null);
  assert.equal(c.txType, 'SHIELDED');
});

test('Sprout-only and Sprout-with-transparent transactions are not called migrations', () => {
  assert.equal(classifyTransaction({ ...base, hasSprout: true }).txType, 'SPROUT');
  const unshield = classifyTransaction({ ...base, hasSprout: true, outputs: [{ value: 1, scriptPubKey: { addresses: ['t1Out'] } }] });
  assert.equal(unshield.isMigration, false);
  assert.notEqual(unshield.txType, 'SPROUT');
});

test('Ironwood migrations keep their Orchard/Sapling source and Ironwood destination', () => {
  const c = classifyTransaction({ ...base, ironwoodActions: 2, valueBalanceIronwood: -5, valueBalanceSapling: 5.0001, saplingSpendCount: 1 });
  assert.equal(c.migrationSourcePool, 'Sapling');
  assert.equal(c.migrationDestPool, 'Ironwood');
});

test('the migration is still recognised when valueBalanceSprout is not available', () => {
  const { valueBalanceSprout, ...legacy } = sproutToSapling;
  assert.equal(classifyTransaction(legacy).migrationSourcePool, 'Sprout');
});

test('Sprout value leaving to a transparent address is unshielding', () => {
  const c = classifyTransaction({ ...base, hasSprout: true, valueBalanceSprout: 2.0001, outputs: [{ value: 2, scriptPubKey: { addresses: ['t1Out'] } }] });
  assert.equal(c.txType, 'UNSHIELDING');
});
