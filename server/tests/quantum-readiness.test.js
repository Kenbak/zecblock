'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const ts = require('typescript');

const code = ts.transpileModule(fs.readFileSync('lib/quantum-readiness.ts', 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;
const mod = { exports: {} };
new Function('module', 'exports', 'require', code)(mod, mod.exports, () => { throw new Error('no imports expected'); });
const { buildQuantumReadiness, formatCompactZec, formatShare } = mod.exports;

const pools = { current: { sprout: 1222421094946, sapling: 25652135114616, orchard: 31258488952928, ironwood: 428312368718773, transparent: 1213038319917129, updatedAt: '2026-12-03T09:00:12.269Z' } };
const exposed = { total_addresses: 288037, total_balance: 745192652747281, combined_total_balance: 745271500660635, last_updated: '2026-12-03T09:54:05.457Z' };

test('key-on-chain and hidden transparent balances stay exact zatoshis', () => {
  const view = buildQuantumReadiness(pools, exposed);
  assert.equal(view.exposed.zat, 745271500660635n);
  assert.equal(view.exposed.addressZat, 745192652747281n);
  assert.equal(view.hiddenTransparentZat, 1213038319917129n - 745271500660635n);
  assert.equal(view.exposed.addresses, 288037);
  assert.equal(view.exposed.updatedAt, '2026-12-03T09:54:05.457Z');
  assert.equal(formatShare(view.exposedShare), '61%');
  assert.equal(formatCompactZec(view.exposed.zat), '7.45M');
});

test('the Ironwood share is of all shielded ZEC, Sprout included', () => {
  const view = buildQuantumReadiness(pools, exposed);
  assert.equal(view.olderShieldedZat, 1222421094946n + 25652135114616n + 31258488952928n);
  assert.equal(formatShare(view.ironwoodShare), '88%');
  assert.equal(formatCompactZec(view.olderShieldedZat), '581.3K');
  assert.equal(formatCompactZec(view.pools.ironwood), '4.28M');
});

test('a missing source is unknown, never zero', () => {
  const view = buildQuantumReadiness(pools, null);
  assert.equal(view.exposed, null);
  assert.equal(view.hiddenTransparentZat, null);
  assert.equal(view.exposedShare, null);
  assert.equal(formatCompactZec(null), '—');
  assert.equal(formatCompactZec(464000n), '0.0046', 'fees below a cent keep two significant digits');
  assert.equal(formatCompactZec(0n), '0');
  assert.equal(formatShare(null), '—');
  const noPools = buildQuantumReadiness(null, exposed);
  assert.equal(noPools.pools.ironwood, null);
  assert.equal(noPools.ironwoodShare, null);
  assert.equal(noPools.olderShieldedZat, null);
  assert.equal(noPools.exposed.zat, 745271500660635n);
});

test('a key-on-chain balance above a lagging pool total clamps hidden to zero', () => {
  const view = buildQuantumReadiness({ current: { ...pools.current, transparent: 1 } }, exposed);
  assert.equal(view.hiddenTransparentZat, 0n);
});

test('the page is in the Privacy menu and core sitemap, indexable on mainnet, noindex on testnet', () => {
  assert.match(fs.readFileSync('lib/navigation.ts', 'utf8'), /href: '\/quantum'/);
  assert.match(fs.readFileSync('lib/sitemaps.ts', 'utf8'), /'\/quantum'/);
  const page = fs.readFileSync('app/quantum/page.tsx', 'utf8');
  // Testnet renders live data (NU8 post-quantum coins arrive there first) but,
  // without indexOnTestnet, buildPageMetadata keeps it noindex, follow.
  assert.match(page, /path: '\/quantum', index: true, networks: \['mainnet', 'testnet'\] \}/);
  assert.doesNotMatch(page, /indexOnTestnet/);
});

test('the page never claims quantum security today and never renders a dash sentence', () => {
  const page = fs.readFileSync('app/quantum/page.tsx', 'utf8') + fs.readFileSync('app/quantum/QuantumLive.tsx', 'utf8');
  assert.match(page, /not quantum-secure yet/);
  assert.match(page, /temporarily unavailable/);
  assert.doesNotMatch(page, /first in line|Ready to upgrade|already has a recovery path/i);
});

test('readiness figures refresh in the browser, so a stale cached page corrects itself', () => {
  const live = fs.readFileSync('app/quantum/QuantumLive.tsx', 'utf8');
  assert.match(live, /^'use client';/);
  for (const path of ['/v1/shielded-pools/overview', '/v1/transparent/exposed/summary']) {
    assert.match(live, new RegExp(`useApiQuery<unknown>\\('${path.replace(/\//g, '\\/')}'`));
  }
  assert.match(live, /initialFetchedAt: initial\.renderedAt/);
  assert.match(fs.readFileSync('app/quantum/page.tsx', 'utf8'), /renderedAt: Date\.now\(\)/);
});

test('Bonsai coins are neither exposed nor hidden', () => {
  const view = buildQuantumReadiness(pools, { ...exposed, bonsai: { output_count: 2, address_count: 2, total_balance: '100000000000' } });
  assert.equal(view.bonsaiZat, 100000000000n);
  assert.equal(view.hiddenTransparentZat, 1213038319917129n - 745271500660635n - 100000000000n);
  assert.equal(formatCompactZec(view.bonsaiZat), '1.0K');
  // Older API responses carry no Bonsai field: unknown, and hidden is unchanged.
  const legacy = buildQuantumReadiness(pools, exposed);
  assert.equal(legacy.bonsaiZat, null);
  assert.equal(legacy.hiddenTransparentZat, 1213038319917129n - 745271500660635n);
});

test('small balances keep two decimals instead of rounding up', () => {
  assert.equal(formatCompactZec(250000000n), '2.5');
  assert.equal(formatCompactZec(123456789n), '1.23');
  assert.equal(formatCompactZec(78800000000n), '788');
});
