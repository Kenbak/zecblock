'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const ts = require('typescript');

const read = file => fs.readFileSync(file, 'utf8');

function load(file, imports = {}) {
  const code = ts.transpileModule(read(file), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const module = { exports: {} };
  new Function('module', 'exports', 'require', code)(module, module.exports, name => {
    if (name in imports) return imports[name];
    throw new Error(`Unexpected import ${name} in ${file}`);
  });
  return module.exports;
}

const address = load('lib/finalizer-address.ts');
const tfc = load('lib/crosslink-tfc.ts');

// Published by crosslink_monolith (nightly_finalizer_addresses.txt, bft.rs tests).
const UPSTREAM_ADDRESSES = [
  'zfinv13U71PPf2nfFvxajjRIbWoq7Cdn5lqOopH_CbP-hJCZTVX5seDeXU-SroOi2arJQ3IMiGkFq00vg-_fw6C5DdMdsbbGD5yrP7o9Yz3RpJsc6uzh9DP1u1jY1Ro2nDFVwJ',
  'zfinv1XyBqy7TI36OmthAnK2sgFNjuSOEqTMkUziDbyY_p_-sONTrwkIetPKETwa3c8Xhkbg2ej_ToChbjEDl8cHuwX5mdQKCIdMCXx1bFhLWonMWyo12nOFxq3QYutz5M84UM',
];
const embeddedKey = value => Buffer.from(value.slice(6), 'base64url').subarray(0, 32).toString('hex');
const makeAddress = (rawKey, sigByte = 7) => `zfinv1${Buffer.concat([Buffer.from(rawKey, 'hex'), Buffer.alloc(64, sigByte)]).toString('base64url')}`;

test('zfinv1 addresses decode to the raw key they carry, and nothing else parses as one', () => {
  for (const value of UPSTREAM_ADDRESSES) {
    assert.equal(value.length, 134);
    assert.equal(address.isFinalizerAddress(value), true);
    assert.equal(address.finalizerKeyFromAddress(value), embeddedKey(value));
  }
  const key = 'ab'.repeat(16) + '01'.repeat(16);
  assert.equal(address.finalizerKeyFromAddress(makeAddress(key)), key);
  for (const bad of [
    UPSTREAM_ADDRESSES[0].slice(0, -1), `${UPSTREAM_ADDRESSES[0]}A`, UPSTREAM_ADDRESSES[0].replace('zfinv1', 'zfinv2'),
    UPSTREAM_ADDRESSES[0].replace('_', '/'), UPSTREAM_ADDRESSES[0].replace('-', '+'), `${UPSTREAM_ADDRESSES[0].slice(0, -1)}=`,
    'ab'.repeat(32), '', null, undefined, 42,
  ]) {
    assert.equal(address.isFinalizerAddress(bad), false, String(bad));
    assert.equal(address.finalizerKeyFromAddress(bad), null, String(bad));
  }
  assert.equal(address.shortFinalizerAddress(UPSTREAM_ADDRESSES[0], 12, 6), 'zfinv13U71PP…nDFVwJ');
});

test('the roster address map keeps only addresses that carry the member key', () => {
  const key = embeddedKey(UPSTREAM_ADDRESSES[0]);
  const other = embeddedKey(UPSTREAM_ADDRESSES[1]);
  const map = address.finalizerAddressMap([
    { identity: key.toUpperCase(), finalizer_address: UPSTREAM_ADDRESSES[0] },
    { identity: other, finalizer_address: UPSTREAM_ADDRESSES[0] }, // someone else's address
    { identity: 'cd'.repeat(32), finalizer_address: null },
    { identity: 'ef'.repeat(32) },
  ]);
  assert.deepEqual([...map.entries()], [[key, UPSTREAM_ADDRESSES[0]]]);
  assert.equal(address.finalizerAddressMap(null).size, 0);
});

test('search and the finalizer route resolve a zfinv1 address to /finalizer/<raw key> on Crosslink only', () => {
  const search = read('components/SearchBar.tsx');
  assert.match(search, /const finalizerKey = isCrosslink \? finalizerKeyFromAddress\(trimmedQuery\) : null;/);
  // The finalizer check runs before generic address detection and hex routing.
  assert.ok(search.indexOf('if (finalizerKey) {') < search.indexOf("} else if (addressType !== 'invalid') {"));
  assert.match(search, /navigate\(`\/finalizer\/\$\{finalizerKey\}`\)/);
  const layout = read('app/finalizer/[pubkey]/layout.tsx');
  assert.match(layout, /if \(isCrosslink && isFinalizerAddress\(pubkey\)\) \{\s*permanentRedirect\(`\/finalizer\/\$\{finalizerKeyFromAddress\(pubkey\)\}`\);/);
  assert.match(layout, /index: false/);
});

const HASH_A = 'aa'.repeat(32);
const HASH_B = 'bb'.repeat(32);
const POW_HASH = 'cc'.repeat(32);
const decision = (hash, height) => ({
  referenced_hash: hash, signature_count: 9, pow_blocks_in_decision: 1,
  first_seen_at_pow_height: height, last_seen_at_pow_height: height, signer_keys: [],
});

test('the TFC tip is matched only against TFC hashes', () => {
  const decisions = [decision(HASH_A, 101), decision(HASH_B, 100)];
  assert.equal(tfc.tipDecisionIndex({ votedBlockHash: HASH_B.toUpperCase() }, decisions), 1);
  assert.equal(tfc.tipDecisionIndex({ tfcHash: HASH_A, votedBlockHash: HASH_B }, decisions), 0, 'tfcHash wins when present');
  // A PoW block hash is a different identifier space and never matches.
  assert.equal(tfc.tipDecisionIndex({ votedBlockHash: POW_HASH }, decisions), -1);
  assert.equal(tfc.tipDecisionIndex({ votedBlockHash: null }, decisions), -1);
  assert.equal(tfc.tipTfcHash({ votedBlockHash: 'not-a-hash' }), null);
  assert.equal(tfc.powFinality(100, 100), 'finalized');
  assert.equal(tfc.powFinality(101, 100), 'pending');
  assert.equal(tfc.powFinality(101, null), 'unknown');
  assert.equal(tfc.powFinality(101, 100, 'Finalized'), 'finalized', 'the indexer status wins when the node status lags');
  assert.equal(tfc.powFinality(101, null, 'NotYetFinalized'), 'pending');
});

test('PoW views never compare a PoW block hash with the bft-tip TFC hash', () => {
  for (const file of ['components/CrosslinkChainGraph.tsx', 'components/BlockActivityChart.tsx', 'components/crosslink/RecentTfcs.tsx']) {
    const source = read(file);
    assert.doesNotMatch(source, /\.hash\s*===\s*(?:votingHash|votedHash|bftTip)/, file);
    assert.doesNotMatch(source, /yByHash|votedHash|'voting now'|signing now/, file);
  }
  assert.doesNotMatch(read('components/BlockActivityChart.tsx'), /\/v1\/crosslink\/bft-tip/);
  assert.match(read('components/CrosslinkChainGraph.tsx'), /tipDecisionIndex\(bftTip, decisions\)/);
});

test('the chain view history cap matches the API limits, and the live badge follows real freshness', () => {
  const graph = read('components/CrosslinkChainGraph.tsx');
  assert.match(graph, /export const CHAIN_HISTORY_MAX = 100;/);
  assert.doesNotMatch(graph, /500\)|limit >= 200/);
  assert.match(read('app/chain/page.tsx'), /chainFreshness\(\{ now, \.\.\.status \}\)/);
  assert.doesNotMatch(read('app/chain/page.tsx'), /refreshes every 10s/);

  const now = 1_000_000;
  assert.equal(tfc.chainFreshness({ now, lastSuccessAt: null, tipChangedAt: null }), 'unavailable');
  assert.equal(tfc.chainFreshness({ now, lastSuccessAt: now - 10_000, tipChangedAt: now - 20_000 }), 'live');
  assert.equal(tfc.chainFreshness({ now, lastSuccessAt: now - tfc.CHAIN_POLL_STALE_MS - 1, tipChangedAt: now }), 'delayed');
  assert.equal(tfc.chainFreshness({ now, lastSuccessAt: now, tipChangedAt: now - tfc.CHAIN_TIP_STALL_MS - 1 }), 'stalled');
});

test('the Crosslink home leads with consensus and moves the chain graph to /chain', () => {
  const home = read('app/page.tsx');
  assert.doesNotMatch(home, /CrosslinkChainGraph/);
  for (const part of ['<CrosslinkStats />', '<StakingDayBanner compact />', '<CrosslinkRecentBlocks', '<RecentTfcs', '<FinalizerRosterPreview']) {
    assert.ok(home.includes(part), part);
  }
  assert.ok(home.indexOf('<CrosslinkStats />') < home.indexOf('<RecentTfcs') && home.indexOf('<RecentTfcs') < home.indexOf('<FinalizerRosterPreview'));
  for (const file of ['components/crosslink/FinalizerRosterPreview.tsx', 'components/crosslink/RecentTfcs.tsx', 'components/crosslink/CrosslinkRecentBlocks.tsx']) {
    assert.doesNotMatch(read(file), /fetch\(/, `${file} uses the shared query hooks`);
  }
});
