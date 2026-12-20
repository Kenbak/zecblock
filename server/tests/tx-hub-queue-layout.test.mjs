import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';

// Lifecycle of an absent mainnet txid on /tx/<txid> once the zero-indexer hub
// is asked: queued renders a 200 noindex page, not queued is a 404, and a hub
// that cannot be asked is an unknown state (client shell), never a 404.
const require = createRequire(import.meta.url);
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
const ts = require('typescript');
const root = resolve(import.meta.dirname, '../..');
const TXID = 'ab'.repeat(32);

function loadLayout(hubAnswer, resolution = { state: 'absent' }) {
  const filename = resolve(root, 'app/tx/[txid]/layout.tsx');
  const output = ts.transpileModule(readFileSync(filename, 'utf8'), { compilerOptions: {
    module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022, esModuleInterop: true,
  }, fileName: filename }).outputText;
  const shells = [];
  const mocks = {
    react: { ...React, cache: (fn) => fn },
    'next/navigation': {
      notFound: () => { throw new Error('NOT_FOUND'); },
      redirect: (url) => { throw new Error(`REDIRECT ${url}`); },
    },
    '@/lib/seo': {
      buildPageMetadata: (options) => options,
      getApiUrl: () => 'https://api.internal',
      getBaseUrl: () => 'https://zecblock.com',
      getNetwork: () => 'mainnet',
      getHubQueueStatus: async () => hubAnswer,
      getTxResolution: async () => resolution,
      truncateHash: (hash) => hash.slice(0, 8),
      formatNumber: String,
    },
    // The block alternate lookup misses, as for any txid.
    '@/lib/server-fetch': { fetchWithDeadline: async () => ({ ok: false, status: 404 }) },
    '@/components/CopyButton': { CopyButton: () => null },
    '@/lib/isr-fallback': { clientShellWhenUnavailable: (fallback, context) => { shells.push(context); return fallback; } },
  };
  const loaded = { exports: {} };
  new Function('require', 'module', 'exports', output)((id) => (id in mocks ? mocks[id] : require(id)), loaded, loaded.exports);
  return { layout: loaded.exports, shells };
}

const params = Promise.resolve({ txid: TXID });

test('a txid queued at the hub renders a 200 page with a Queued status, noindex', async () => {
  const queued = { queued: true, tipHeight: 3_000_010, nextFlushHeight: 3_000_020 };
  const { layout } = loadLayout(queued);
  const html = renderToStaticMarkup(await layout.default({ params, children: null }));
  assert.equal((html.match(/<h1\b/g) ?? []).length, 1);
  assert.ok(html.includes(TXID));
  assert.match(html, /Held by a zero-indexer hub/);
  const metadata = await layout.generateMetadata({ params });
  assert.equal(metadata.index, false);
  assert.match(metadata.title, /^Queued Zcash Transaction/);
});

test('a txid the hub does not hold stays a 404', async () => {
  const { layout } = loadLayout(null);
  await assert.rejects(layout.default({ params, children: null }), /NOT_FOUND/);
  const metadata = await layout.generateMetadata({ params });
  assert.match(metadata.title, /Not Found/);
  assert.equal(metadata.index, false);
});

test('an unavailable hub renders the client shell instead of a 404', async () => {
  const { layout, shells } = loadLayout('unavailable');
  const html = renderToStaticMarkup(await layout.default({ params, children: null }));
  assert.ok(html.includes(TXID));
  assert.ok(!/Held by a zero-indexer hub/.test(html));
  const metadata = await layout.generateMetadata({ params });
  assert.equal(metadata.index, false);
  assert.match(metadata.title, /Status Unknown/);
  assert.deepEqual(shells, ['transaction hub queue', 'transaction hub queue metadata']);
});

test('a confirmed tx bakes no confirmation count into cached server HTML', async () => {
  // The ISR copy is served long after render; a baked count read "2" while
  // the live details said 231 (reported 2026-12-20).
  const meta = {
    txid: TXID, status: 'confirmed', blockHeight: 3_697_674, timestamp: 1_797_794_489,
    confirmations: 2, isCoinbase: false, hasShielded: true, orchardActions: 0,
  };
  const { layout } = loadLayout(null, { state: 'found', meta });
  const html = renderToStaticMarkup(await layout.default({ params, children: null }));
  assert.match(html, /Included in canonical Zcash block #3697674\./);
  assert.doesNotMatch(html, /confirmation/i);
  const metadata = await layout.generateMetadata({ params });
  assert.doesNotMatch(metadata.description, /confirmation/i);
  assert.equal(metadata.index, true);
});
