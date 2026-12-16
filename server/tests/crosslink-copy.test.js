'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');

const read = file => fs.readFileSync(file, 'utf8');
const CROSSLINK_UI = [
  'app/page.tsx', 'app/learn/crosslink/page.tsx', 'components/CrosslinkLearn.tsx', 'components/CrosslinkStats.tsx',
  'components/StakingDayBanner.tsx', 'components/CrosslinkChainGraph.tsx', 'app/chain/page.tsx', 'app/chain/layout.tsx',
  'app/validators/page.tsx', 'app/finalizer/[pubkey]/page.tsx',
];

// Node releases stop at an end-of-support height, so pinned tags and round names go stale within weeks.
test('Crosslink pages link the latest node release and carry no pinned release or retired terms', () => {
  for (const file of CROSSLINK_UI) {
    const source = read(file);
    assert.doesNotMatch(source, /releases\/tag\//, file);
    assert.doesNotMatch(source, /\bv14\b|Round 3|Staking Day\b|BFT decision|BFT_VOTING|fat_pointer_to_bft_block/, file);
  }
  assert.match(read('lib/crosslink-links.ts'), /crosslink_monolith\/releases\/latest'/);
  assert.doesNotMatch(read('components/CrosslinkLearn.tsx'), /^'use client'/m);
});

test('one top notice: Crosslink finality stalls share the maintenance banner slot', () => {
  const layout = read('app/layout.tsx');
  assert.doesNotMatch(layout, /ChainSyncBanner/);
  assert.equal(fs.existsSync('components/ChainSyncBanner.tsx'), false);
  const banner = read('components/MaintenanceBanner.tsx');
  assert.match(banner, /status === 'stale' \|\| status === 'unavailable'\s*\?\s*status\s*:\s*finalityStalled \? 'finality' : null/);
  assert.match(banner, /isCrosslink && status === 'fresh'/);
});

test('Crosslink widgets share one /v1/crosslink poll and the stats bar shows no price', () => {
  for (const file of ['components/MaintenanceBanner.tsx', 'components/CrosslinkStats.tsx', 'components/StakingDayBanner.tsx', 'components/StatsBar.tsx', 'app/validators/page.tsx']) {
    const source = read(file);
    assert.match(source, /useCrosslinkStatus\(\)/, file);
    assert.doesNotMatch(source, /fetch\(`\$\{getApiUrl\(\)\}\/v1\/crosslink`\)|setInterval\(fetch/, file);
  }
  assert.match(read('components/StatsBar.tsx'), /'\/v1\/network\/price',\s*undefined,\s*\{ enabled: !isCrosslink/);
});

test('the finalizer roster reads participation in one request', () => {
  const page = read('app/validators/page.tsx');
  assert.match(page, /useApiQuery<unknown>\('\/v1\/crosslink\/participation', PARTICIPATION_QUERY,/);
  assert.match(read('lib/crosslink-participation.ts'), /export const PARTICIPATION_QUERY = \{ window: 500 \} as const;/);
  assert.doesNotMatch(page, /\/v1\/crosslink\/finalizers\/\$\{[^}]+\}\/participation/);
  // The signer list and the resolved finalizer key are both raw hex.
  assert.match(read('app/finalizer/[pubkey]/page.tsx'), /s\.pub_key\?\.toLowerCase\(\) === rawPubkey/);
});
