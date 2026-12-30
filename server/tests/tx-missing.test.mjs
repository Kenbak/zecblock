import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';

// What /tx/<txid> says about a transaction it cannot show, and when the
// pending page may stop waiting for one.
const require = createRequire(import.meta.url);
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
const ts = require('typescript');
const root = resolve(import.meta.dirname, '../..');
const TXID = 'ab'.repeat(32);

function load(file, mocks = {}) {
  const filename = resolve(root, file);
  const output = ts.transpileModule(readFileSync(filename, 'utf8'), { compilerOptions: {
    module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022, esModuleInterop: true,
  }, fileName: filename }).outputText;
  const loaded = { exports: {} };
  new Function('require', 'module', 'exports', output)((id) => (id in mocks ? mocks[id] : require(id)), loaded, loaded.exports);
  return loaded.exports;
}

const { indexAnswer, nextPendingStep, LEFT_MEMPOOL_GRACE_MS } = load('app/tx/[txid]/components/pending-lifecycle.ts');
const link = { __esModule: true, default: ({ href, children, className }) => React.createElement('a', { href, className }, children) };
const missing = load('app/tx/[txid]/components/MissingTransaction.tsx', { 'next/link': link });
let expiry = null; // what the API answers for the 404 page
const text = (html) => html.replaceAll('&#x27;', "'").replace(/<[^>]+>/g, ' ');

test('only a confirmed index record counts as a confirmation', () => {
  assert.equal(indexAnswer(200, 'confirmed'), 'confirmed');
  for (const status of ['stale', 'unknown', undefined]) assert.equal(indexAnswer(200, status), 'noncanonical');
  assert.equal(indexAnswer(404), 'absent');
  for (const code of [429, 500, 503]) assert.equal(indexAnswer(code), 'unavailable');
});

test('a transaction that leaves the mempool waits, then is reported gone', () => {
  assert.deepEqual(nextPendingStep(null, 'absent', true, 1_000), { kind: 'waiting', leftAt: null });
  assert.deepEqual(nextPendingStep(null, 'absent', false, 1_000), { kind: 'waiting', leftAt: 1_000 });
  assert.deepEqual(nextPendingStep(1_000, 'absent', false, 1_000 + LEFT_MEMPOOL_GRACE_MS), { kind: 'waiting', leftAt: 1_000 });
  assert.deepEqual(nextPendingStep(1_000, 'absent', false, 1_001 + LEFT_MEMPOOL_GRACE_MS), { kind: 'gone' });
  assert.deepEqual(nextPendingStep(1_000, 'confirmed', null, 2_000), { kind: 'confirmed' });
});

test('re-entering the mempool makes it pending again', () => {
  assert.deepEqual(nextPendingStep(1_000, 'absent', true, 9_999_999), { kind: 'waiting', leftAt: null });
});

test('a reorganized record is shown instead of being reported gone', () => {
  assert.deepEqual(nextPendingStep(1_000, 'noncanonical', false, 2_000), { kind: 'waiting', leftAt: 1_000 });
  assert.deepEqual(nextPendingStep(1_000, 'noncanonical', false, 1_001 + LEFT_MEMPOOL_GRACE_MS), { kind: 'noncanonical' });
  assert.deepEqual(nextPendingStep(1_000, 'noncanonical', true, 9_999_999), { kind: 'waiting', leftAt: null });
});

test('an outage never ends the wait', () => {
  assert.deepEqual(nextPendingStep(1_000, 'unavailable', false, 9_999_999), { kind: 'waiting', leftAt: 1_000 });
  assert.deepEqual(nextPendingStep(1_000, 'absent', null, 9_999_999), { kind: 'waiting', leftAt: 1_000 });
  assert.deepEqual(nextPendingStep(null, 'unavailable', false, 5_000), { kind: 'waiting', leftAt: null });
});

test('the 404 page shows one H1, the full transaction ID and what to do next', () => {
  // A boundary cannot catch its own segment's layout, so it must sit above [txid].
  assert.ok(existsSync(resolve(root, 'app/tx/not-found.tsx')));
  const { MissingTransactionPage } = load('app/tx/MissingTransactionPage.tsx', {
    'next/navigation': { usePathname: () => `/tx/${TXID.toUpperCase()}` },
    '@/components/ui/SectionHeader': load('components/ui/SectionHeader.tsx', { 'next/link': link }),
    './[txid]/components/MissingTransaction': missing,
    './[txid]/components/useTxExpiry': { useTxExpiry: (id) => (assert.equal(id, TXID), expiry) },
  });
  const html = renderToStaticMarkup(React.createElement(MissingTransactionPage));
  assert.equal((html.match(/<h1\b/g) ?? []).length, 1);
  assert.ok(html.includes(TXID));
  assert.match(text(html), /We couldn't find this transaction in our blockchain index or our node's mempool/);
  assert.match(text(html), /before sending again/);

  // Nothing is claimed before the answer is in.
  expiry = undefined;
  const checking = renderToStaticMarkup(React.createElement(MissingTransactionPage));
  assert.match(checking, /<h1[^>]*>Looking up transaction…<\/h1>/);
  assert.ok(checking.includes(TXID));
  assert.doesNotMatch(text(checking), /not found|couldn't find|expired/i);

  expiry = { height: 3718051, expired: true };
  const expired = renderToStaticMarkup(React.createElement(MissingTransactionPage));
  assert.match(expired, /<h1[^>]*>Transaction expired<\/h1>/);
  assert.match(text(expired), /expired at block #3,718,051/);
  assert.match(text(expired), /before sending again/);
});

test('expiry is only reported when known, and an outage never says expired', () => {
  const { missingCopy, MISSING_COPY } = missing;
  assert.equal(missingCopy('no-record', null), MISSING_COPY['no-record']);
  assert.equal(missingCopy('unavailable', { height: 10, expired: true }), MISSING_COPY.unavailable);
  assert.match(missingCopy('left-mempool', { height: 1234, expired: false }).body, /expires if it isn't in a block by block #1,234/);
  assert.equal(missingCopy('left-mempool', { height: 1234, expired: false }).title, 'Not confirmed yet');
});

test('the copy never makes a claim about the balance', () => {
  for (const { title, body } of [...Object.values(missing.MISSING_COPY), ...[true, false].map((expired) => missing.missingCopy('no-record', { height: 9, expired }))]) {
    assert.doesNotMatch(`${title} ${body}`, /your ZEC|your funds|didn't move|safe/i);
  }
});

test('a reorganized transaction is not described as part of the canonical chain', () => {
  const card = readFileSync(new URL('../../app/tx/[txid]/components/TxHeroCard.tsx', import.meta.url), 'utf8');
  assert.match(card, /reorganized \? \([\s\S]*no longer on the main chain[\s\S]*\) : \([\s\S]*Included in canonical Zcash block/);
});
