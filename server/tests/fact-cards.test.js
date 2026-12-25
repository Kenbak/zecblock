'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');

function load(file) {
  const filename = path.resolve(file);
  const code = ts.transpileModule(fs.readFileSync(filename, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true } }).outputText;
  const m = { exports: {} };
  const local = name => {
    if (!name.startsWith('.') && !name.startsWith('@/')) return require(name);
    const base = name.startsWith('@/') ? path.resolve(name.slice(2)) : path.resolve(path.dirname(filename), name);
    if (fs.existsSync(`${base}.ts`)) return load(`${base}.ts`);
    return require(base);
  };
  new Function('module', 'exports', 'require', code)(m, m.exports, local);
  return m.exports;
}

const cards = load('lib/fact-cards.ts');
const NOW = new Date('2026-11-04T13:00:00Z');

test('every card is unique, categorized, searchable and links to a live page', () => {
  const ids = cards.FACT_CARDS.map(c => c.id);
  assert.equal(new Set(ids).size, ids.length);
  for (const card of cards.FACT_CARDS) {
    assert.ok(cards.CARD_CATEGORIES.includes(card.category), card.id);
    assert.match(card.href, /^\//);
    assert.ok(card.tags.length > 0 && card.description.endsWith('.'), card.id);
  }
  // Cross-chain indexes are mainnet only.
  assert.ok(cards.factCardsFor('testnet').every(c => c.category !== 'Cross-chain'));
  assert.deepEqual(cards.searchFactCards(cards.FACT_CARDS, 'thorchain', 'All').map(c => c.id).sort(), ['swap-venues', 'thorchain']);
  assert.deepEqual(cards.searchFactCards(cards.FACT_CARDS, 'HALVING countdown', 'Supply').map(c => c.id), ['halving']);
  assert.equal(cards.searchFactCards(cards.FACT_CARDS, 'privacy', 'Mining').length, 0);
});

test('zatoshi formatting stays exact and never reads unknown as zero', () => {
  assert.equal(cards.toZat(null), null);
  assert.equal(cards.toZat(1.5), null);
  assert.equal(cards.toZat('170233907905448').toString(), '170233907905448');
  assert.equal(cards.formatWholeCoins(BigInt('170233907905448'), 'ZEC'), '1,702,339 ZEC');
  assert.equal(cards.formatExactCoins(BigInt(10000), 'ZEC'), '0.0001 ZEC');
  assert.equal(cards.formatExactCoins(BigInt(156250000), 'TAZ'), '1.5625 TAZ');
});

test('shielded supply needs every pool balance and states the share exactly', () => {
  const current = { sprout: 1226669590712, sapling: 42148205158434, orchard: 32436166998613, ironwood: 421965171007932, transparent: 1197152753798789, shielded: 497776212755691, chainSupply: 1702339079054480 };
  const card = cards.shieldedSupplyCard('mainnet', { data: { current } });
  assert.equal(card.headline, '29.24%');
  assert.equal(card.visual.kind, 'split');
  assert.deepEqual(card.visual.rows.map(r => r.label), ['Ironwood', 'Orchard', 'Sapling', 'Sprout', 'Transparent']);
  assert.equal(cards.shieldedSupplyCard('mainnet', { data: { current: { ...current, ironwood: null } } }), null);
  assert.equal(cards.shieldedSupplyCard('mainnet', { success: false }), null);
});

test('shielded transaction share uses seven closed UTC days', () => {
  const daily = Array.from({ length: 9 }, (_, i) => ({ date: new Date(Date.UTC(2026, 9, 26 + i)).toISOString().slice(0, 10), shielded: 1, transparent: 1 }));
  daily.push({ date: '2026-11-04', shielded: 1000, transparent: 0 });
  const card = cards.shieldedTransactionsCard('mainnet', { data: { trends: { daily } } }, NOW);
  assert.equal(card.headline, '50.0%', 'today’s partial day is excluded');
  assert.equal(card.visual.bars.filter(b => b.highlight).length, 7);
  assert.equal(cards.shieldedTransactionsCard('mainnet', { data: { trends: { daily: daily.slice(0, 3) } } }, NOW), null);
});

test('issued supply requires every monitored pool', () => {
  const pools = [{ id: 'transparent', chainValueZat: 1197038484126889, monitored: true }, { id: 'lockbox', chainValueZat: 7410581250000, monitored: true }];
  const card = cards.issuedSupplyCard('mainnet', { data: pools });
  assert.equal(card.headline, '12,044,491 ZEC');
  assert.equal(card.detail, '74,106 ZEC of it sits in the development lockbox.');
  assert.equal(cards.issuedSupplyCard('mainnet', { data: [{ ...pools[0], monitored: false }] }), null);
});

test('issued supply counts a zero unmonitored fdldf pool and names both lockboxes after NU8', () => {
  // Zakura 1.10.0 mainnet before NU8: fdldf listed at zero with monitored false.
  const before = [
    { id: 'transparent', chainValueZat: 1207991303490905, monitored: true },
    { id: 'lockbox', chainValueZat: 8269543617888, monitored: true },
    { id: 'fdldf', chainValueZat: 0, monitored: false },
  ];
  const card = cards.issuedSupplyCard('mainnet', { data: before });
  assert.notEqual(card, null);
  assert.equal(card.detail, '82,695 ZEC of it sits in the development lockbox.');
  // After NU8 the FDLDF lockbox holds value and is monitored.
  const after = [before[0], before[1], { id: 'fdldf', chainValueZat: 416666600, monitored: true }];
  assert.equal(cards.issuedSupplyCard('mainnet', { data: after }).detail, '82,700 ZEC of it sits in the two development lockboxes.');
  // A non-zero pool the node does not monitor is unknown, not counted.
  assert.equal(cards.issuedSupplyCard('mainnet', { data: [before[0], { id: 'fdldf', chainValueZat: 5, monitored: false }] }), null);
});

test('fees state only a closed day and convert with the spot price', () => {
  const fees = { data: { daily: [{ date: '2026-11-02T23:00:00Z', median: 10000, txCount: 9000 }, { date: '2026-11-03T23:00:00Z', median: 50000, txCount: 10 }] } };
  const card = cards.feesCard('mainnet', fees, { data: { price: 1286.07 } });
  assert.equal(card.headline, '0.0001 ZEC');
  assert.match(card.caption, /\$0\.13/);
  assert.equal(cards.feesCard('mainnet', fees, null).caption, 'median fee');
});

const venue = (overrides = {}) => ({
  success: true, start: '2026-10-05T00:00:00Z', end: '2026-11-04T00:00:00Z',
  coverage: { stale: false, earliest: '2025-05-21T00:00:00Z' },
  summary: { swaps: 1876, volume_usd: '85108992.61', inflow_usd: '64270721.96', outflow_usd: '20838270.65', inflow_zec: '52332.07500783', outflow_zec: '16688.93651917' },
  ...overrides,
});

test('venue cards refuse stale indexes and flag partial coverage', () => {
  const card = cards.venueCard('maya', venue());
  assert.equal(card.headline, '$85.1M');
  assert.equal(card.detail, '1,876 swaps · 52,332 ZEC in · 16,689 ZEC out');
  assert.equal(cards.venueCard('maya', venue({ coverage: { stale: true } })), null);
  assert.match(cards.venueCard('thorchain', venue({ coverage: { stale: false, earliest: '2026-10-20T00:00:00Z' } })).detail, /since Oct 20, 2026$/);
});

test('swap venues are ranked side by side and never summed', () => {
  const near = { data: venue({ summary: { ...venue().summary, volume_usd: '239111061.26', swaps: 25467 } }) };
  const thor = venue({ summary: { ...venue().summary, volume_usd: '1501296.95', swaps: 436 }, coverage: { stale: false, earliest: '2026-10-20T00:00:00Z' } });
  const card = cards.swapVenuesCard({ 'near-intents': near, maya: venue(), thorchain: thor });
  assert.equal(card.headline, 'NEAR Intents');
  assert.deepEqual(card.visual.rows.map(r => r.label), ['NEAR Intents', 'Maya', 'THORChain']);
  assert.match(card.detail, /not added together/);
  assert.match(card.detail, /THORChain since Oct 20, 2026/);
  assert.doesNotMatch(JSON.stringify(card), /\$325/, 'no combined total');
  // Without the largest venue, "Maya led" would be false.
  assert.equal(cards.swapVenuesCard({ maya: venue(), thorchain: thor }), null);
});

test('mining and hashrate ignore unknown leaders and open windows', () => {
  const pools = cards.miningPoolsCard('mainnet', { data: { totalBlocks: 100, pools: [{ name: 'Unknown', blocks: 40 }, { name: 'ViaBTC', blocks: 30 }] } });
  assert.equal(pools.headline, '30.0%');
  assert.match(pools.caption, /ViaBTC/);
  // Operator totals win over per-label rows: ViaBTC's two labels outrank Foundry.
  const operators = cards.miningPoolsCard('mainnet', { data: { totalBlocks: 100, unattributedBlocks: 5,
    pools: [{ name: 'Foundry USA', blocks: 30 }, { name: 'ViaBTC', blocks: 25 }, { name: 'ViaBTC-Solo', blocks: 20 }],
    operators: [{ name: 'ViaBTC', blocks: 45, pools: ['ViaBTC', 'ViaBTC-Solo'] }, { name: 'Foundry USA', blocks: 30, pools: ['Foundry USA'] }] } });
  assert.equal(operators.headline, '45.0%');
  assert.match(operators.caption, /ViaBTC$/);
  assert.deepEqual(operators.visual.rows.map(r => r.label), ['ViaBTC', 'Foundry USA', 'Unknown']);
  const points = [{ hashrate: 30e9, windowEnd: '2026-11-03T00:00:00Z' }, { hashrate: 1e9, windowEnd: '2026-11-05T00:00:00Z' }];
  assert.equal(cards.hashrateCard('mainnet', { data: { points } }, NOW).headline, '30.0 GSol/s');
});

test('the halving card uses the schedule estimate', () => {
  const card = cards.halvingCard('mainnet', { data: { halvingStatus: 'available', halvingBlock: 6132390, blocksRemaining: 2590760, eraStartBlock: 2726400, eraProgress: 48.5, estimatedSeconds: 73505450, estimatedDate: '2029-03-04T07:47:50Z' } });
  assert.equal(card.headline, '851 days');
  assert.equal(card.detail, '2,590,760 blocks to go · estimated Mar 4, 2029');
  assert.equal(cards.halvingCard('mainnet', { data: { halvingStatus: 'unavailable' } }), null);
});

const utcDays = (count, end, row) => Array.from({ length: count }, (_, i) => ({ date: new Date(Date.parse(`${end}T00:00:00Z`) - (count - 1 - i) * 86_400_000).toISOString().slice(0, 10), ...row(i) }));

test('net shielding sums seven closed days exactly and names the direction', () => {
  const points = utcDays(8, '2026-11-04', () => ({ shield: 100.1, deshield: 300.2, shieldTx: 10, deshieldTx: 20 }));
  points.at(-1).shield = 1e6; // today, still filling
  const card = cards.netShieldingCard('mainnet', { data: { points } }, NOW);
  assert.equal(card.headline, '1,401 ZEC');
  assert.equal(card.caption, 'net out of shielded pools over 7 days');
  assert.equal(card.detail, 'Oct 28 – Nov 3 UTC · public amounts only');
  assert.deepEqual(card.visual.rows.map(r => r.display), ['701 ZEC', '2,101 ZEC']);
  assert.deepEqual(card.visual.rows.map(r => r.label), ['Shielded', 'Deshielded']);
  const inward = cards.netShieldingCard('testnet', { data: { points: points.map(p => ({ ...p, shield: 500 })) } }, NOW);
  assert.equal(inward.headline, '1,399 TAZ');
  assert.match(inward.caption, /^net into shielded pools/);
  // A missing day, a missing amount or an old window is unavailable, never a smaller total.
  assert.equal(cards.netShieldingCard('mainnet', { data: { points: points.filter((_, i) => i !== 3) } }, NOW), null);
  assert.equal(cards.netShieldingCard('mainnet', { data: { points: points.map((p, i) => i === 2 ? { ...p, deshield: null } : p) } }, NOW), null);
  assert.equal(cards.netShieldingCard('mainnet', { data: { points } }, new Date('2026-11-20T00:00:00Z')), null);
});

test('activity cards use complete days and never add overlapping pools', () => {
  const points = utcDays(30, '2026-11-03', () => ({ totalTransactions: 1000, sprout: 0, sapling: 50, orchard: 20, ironwood: 600, complete: true }));
  const daily = cards.dailyTransactionsCard('mainnet', { data: { points } }, NOW);
  assert.equal(daily.headline, '1,000');
  assert.equal(daily.visual.bars.length, 28);
  assert.equal(daily.visual.bars.filter(b => b.highlight).length, 7);
  const pools = cards.shieldedByPoolCard('mainnet', { data: { points } }, NOW);
  assert.equal(pools.headline, '60.0%');
  assert.match(pools.caption, /used Ironwood$/);
  assert.deepEqual(pools.visual.rows.map(r => r.label), ['Ironwood', 'Sapling', 'Orchard'], 'an unused pool is omitted');
  assert.equal(pools.visual.kind, 'ranking');
  assert.match(pools.detail, /a transaction can use several pools$/);
  assert.deepEqual(pools.visual.rows.map(r => r.display), ['60.0%', '5.0%', '2.0%']);
  const incomplete = points.map((p, i) => i === 27 ? { ...p, complete: false } : p);
  assert.equal(cards.dailyTransactionsCard('mainnet', { data: { points: incomplete } }, NOW), null);
  assert.equal(cards.shieldedByPoolCard('mainnet', { data: { points: incomplete } }, NOW), null);
});

test('valuation cards need a current snapshot and every input', () => {
  const point = { date: '2026-11-03', lt1m: 3000, b1_3m: 2000, b3_6m: 1000, b6_12m: 1000, b1_2y: 1000, gt2y: 2000, total: 10000 };
  const dormant = cards.dormantSupplyCard({ data: { points: [{ ...point, date: '2026-11-02', gt2y: 0 }, point] } }, NOW);
  assert.equal(dormant.headline, '30.0%');
  assert.equal(dormant.detail, '3,000 ZEC of 10,000 ZEC · shielded coins not counted');
  assert.deepEqual(dormant.visual.rows.map(r => [r.label, r.display]), [['Under 3 months', '50.0%'], ['3–12 months', '20.0%'], ['1–2 years', '10.0%'], ['Over 2 years', '20.0%']]);
  assert.equal(cards.dormantSupplyCard({ data: { points: [{ ...point, b1_2y: null }] } }, NOW), null);
  assert.equal(cards.dormantSupplyCard({ data: { points: [{ ...point, date: '2026-10-20' }] } }, NOW), null, 'a stale snapshot is not current');

  const snapshot = { date: '2026-11-03', priceUsd: 963.5875, realizedPrice: 674.957606455734, mvrv: 1.4276266994898965 };
  const mvrv = cards.mvrvCard({ data: snapshot }, NOW);
  assert.equal(mvrv.headline, '1.43');
  assert.equal(mvrv.detail, 'Nov 3, 2026 · shielded cost basis is modelled');
  assert.deepEqual(mvrv.visual.rows.map(r => r.display), ['$963.59', '$674.96']);
  assert.equal(cards.mvrvCard({ data: { ...snapshot, realizedPrice: null } }, NOW), null);
  assert.equal(cards.mvrvCard({ data: { ...snapshot, date: '2026-10-01' } }, NOW), null);
  assert.ok(cards.factCardsFor('testnet').every(c => c.category !== 'Valuation'));
});

test('the market heat card matches the page score and needs a complete, current history', () => {
  const day = i => new Date(NOW.getTime() - (700 - i) * 86_400_000).toISOString().slice(0, 10);
  const points = Array.from({ length: 700 }, (_, i) => ({ date: day(i), soprSource: 'transparent_spends', realizedPrice: 100, priceUsd: 100 + i % 50, mvrv: (100 + i % 50) / 100, sopr: 1 + (i % 50) / 1000 }));
  const price = { data: { price: 1000, timestamp: NOW.getTime(), sourceUpdatedAt: NOW.getTime() } };
  const card = cards.marketHeatCard({ data: { points } }, price, NOW);
  const { marketHeat } = load('lib/valuation.ts');
  const heat = marketHeat(points, price.data, NOW.getTime());
  assert.equal(card.headline, heat.band);
  assert.deepEqual(card.visual, { kind: 'gauge', score: heat.score, low: 'Cold', high: 'Hot' });
  assert.match(card.detail, /^30 days earlier: /);
  const old = { data: { ...price.data, timestamp: NOW.getTime() - 360_000, sourceUpdatedAt: NOW.getTime() - 360_000 } };
  for (const quote of [null, old]) {
    assert.equal(cards.marketHeatCard({ data: { points } }, quote, NOW).detail, 'Daily data to Nov 3, 2026', 'a score without a current quote names its day');
  }
  assert.equal(cards.marketHeatCard(null, price, NOW), null);
  assert.equal(cards.marketHeatCard({ data: { points: points.slice(0, -10) } }, price, NOW), null, 'a stale history is not current');
  assert.equal(cards.marketHeatCard({ data: { points: points.map((p, i) => i === 650 ? { ...p, sopr: null } : p) } }, price, NOW), null);
});

test('the market heat card reads an uncached quote', () => {
  const source = fs.readFileSync('lib/fact-cards-server.ts', 'utf8');
  const block = source.slice(source.indexOf("case 'market-heat'"), source.indexOf("case 'mvrv'"));
  assert.match(block, /'\/v1\/network\/price', undefined, \{ cache: 'no-store' \}/);
});

test('swap sources rank NEAR Intents inflows only and refuse a stale index', () => {
  const flows = [{ chain: 'eth', inflow_usd: '15856615.14' }, { chain: 'btc', inflow_usd: '9666847.55' }, { chain: 'zzz', inflow_usd: '0' }];
  const card = cards.swapSourcesCard({ data: venue({ flows }) });
  assert.equal(card.headline, 'Ethereum');
  assert.deepEqual(card.visual.rows.map(r => r.label), ['Ethereum', 'Bitcoin']);
  assert.equal(card.detail, '$64.3M swapped in via NEAR Intents in 30 days');
  assert.deepEqual(card.visual.rows.map(r => [r.display, r.logo]), [['$15.9M', '/chains/eth.png'], ['$9.7M', '/chains/btc.png']]);
  assert.equal(cards.swapSourcesCard({ data: venue({ flows, coverage: { stale: true } }) }), null);
  assert.equal(cards.swapSourcesCard({ data: venue({ flows: [...flows, { chain: 'sol' }] }) }), null, 'an unreadable chain could hide the leader');
});

test('mining software names a tagged leader and keeps untagged blocks in the total', () => {
  const categories = [{ software: 'unknown', label: 'No software tag', blocks: 500 }, { software: 'zakura', label: 'Zakura', blocks: 400 }, { software: 'zebra', label: 'Zebra', blocks: 100 }, { software: 'other', label: 'zcashd', blocks: 0 }];
  const card = cards.miningSoftwareCard('mainnet', { data: { totalBlocks: 1000, from: '2026-10-29', to: '2026-11-04', categories } });
  assert.equal(card.headline, '40.0%');
  assert.match(card.caption, /were tagged Zakura$/);
  assert.deepEqual(card.visual.rows.map(r => [r.label, r.color]), [['No tag', 'muted'], ['Zakura', 'gold'], ['Zebra', 'gold']]);
  assert.equal(card.detail, '1,000 blocks · Oct 29 – Nov 4 UTC · self-reported tags');
  assert.equal(cards.miningSoftwareCard('mainnet', { data: { totalBlocks: 1000, categories: [...categories, { software: 'missing', label: 'Tag data unavailable', blocks: 3 }] } }), null);
  assert.equal(cards.miningSoftwareCard('mainnet', { data: { totalBlocks: 500, categories: categories.slice(0, 1) } }), null);
});

test('orphan rate counts orphans against all observed blocks on closed days', () => {
  const days = utcDays(10, '2026-11-04', () => ({ canonicalBlocks: 990, orphanedBlocks: 10, partial: false }));
  days.at(-1).partial = true;
  days.at(-1).orphanedBlocks = 900;
  const card = cards.orphanRateCard('mainnet', { data: { days } }, NOW);
  assert.equal(card.headline, '1.00%');
  assert.equal(card.detail, '70 of 7,000 blocks our observers saw · Oct 28 – Nov 3 UTC');
  assert.equal(card.visual.bars.length, 9);
  assert.equal(cards.orphanRateCard('mainnet', { data: { days: days.slice(-4) } }, NOW), null);
});

test('orphan rate counts only races once the API splits out late blocks', () => {
  const days = utcDays(10, '2026-11-04', () => ({ canonicalBlocks: 990, orphanedBlocks: 10, raceOrphanedBlocks: 8, lateOrphanedBlocks: 2, partial: false }));
  days.at(-1).partial = true;
  const card = cards.orphanRateCard('mainnet', { data: { days } }, NOW);
  // 56 races ÷ (6,930 canonical + 56 races); the 14 late blocks leave both sides.
  assert.equal(card.headline, '0.80%');
  assert.equal(card.detail, '56 lost races of 6,986 blocks · 14 late blocks excluded · Oct 28 – Nov 3 UTC');
  assert.equal(card.source, 'Observed competing blocks · within 2s of the winner');
  assert.ok(Math.abs(card.visual.bars[0].value - 8 / 998 * 100) < 1e-9);
});

test('chain size states the latest sample only while it is fresh', () => {
  const GIB = 1024 ** 3;
  const points = [{ time: '2026-10-05T12:00:00Z', sizeBytes: 262 * GIB, height: 3517427 }, { time: '2026-11-04T12:00:00Z', sizeBytes: 265 * GIB + GIB / 2, height: 3568621 }];
  const card = cards.chainSizeCard('mainnet', { data: { available: true, points } }, NOW);
  assert.equal(card.headline, '265.5 GiB');
  assert.equal(card.detail, 'Up 3.50 GiB in 30 days · measured on our node');
  assert.equal(cards.chainSizeCard('mainnet', { data: { available: false, points } }, NOW), null);
  assert.equal(cards.chainSizeCard('mainnet', { data: { available: true, points } }, new Date('2026-11-07T00:00:00Z')), null);
});

test('cards stay short enough to read at a glance', () => {
  assert.equal(cards.formatDayRange('2026-11-06', '2026-11-12'), 'Nov 6–12');
  assert.equal(cards.formatDayRange('2026-10-28', '2026-11-03'), 'Oct 28 – Nov 3');
  const pools = Array.from({ length: 9 }, (_, i) => ({ name: i === 0 ? 'ViaBTC' : `Pool ${i}`, blocks: 20 - i }));
  const mining = cards.miningPoolsCard('mainnet', { data: { totalBlocks: 200, pools } });
  assert.equal(mining.visual.rows.length, 4, 'a ranking lists four rows at most');
  assert.equal(mining.visual.rows[0].logo, '/brands/mining/viabtc.png');
  assert.equal(mining.visual.rows[1].logo, undefined, 'an unknown pool gets no logo rather than a wrong one');
  for (const card of [mining, cards.mvrvCard({ data: { date: '2026-11-03', priceUsd: 963.5875, realizedPrice: 674.95, mvrv: 1.43 } }, NOW), cards.venueCard('maya', venue())]) {
    assert.ok(card.caption.length <= 48, card.caption);
    assert.ok(card.detail.length <= 80, card.detail);
  }
});

test('card pool logos match the app pool logos', () => {
  const entries = file => [...fs.readFileSync(file, 'utf8').matchAll(/^\s+'?([a-z0-9]+)'?: '(\/brands\/mining\/[a-z0-9.-]+)',$/gm)].map(m => `${m[1]}=${m[2]}`).sort();
  const app = entries('components/PoolLogo.tsx');
  assert.ok(app.length >= 10);
  assert.deepEqual(entries('lib/pool-logos.ts'), app);
  for (const entry of app) assert.ok(fs.existsSync(path.join('public', entry.split('=')[1])), entry);
});

test('calendar card counts down to the next milestone without inventing an hour, then lists what follows', () => {
  const now = Date.parse('2026-11-15T19:00:00Z');
  const ev = (id, kind, title, iso, extra = {}) => ({ id, kind, title, time: Date.parse(iso), dateOnly: iso.length === 10, timeEstimated: false, height: 3_600_000, heightEstimated: true, status: 'upcoming', ...extra });
  const events = [
    ev('a', 'vote', 'Dev Fund poll: voting opens', '2026-11-16'),
    ev('b', 'milestone', 'Standard fee drops to 1,000 zatoshis', '2026-11-19T14:15:00Z', { timeEstimated: true, height: 3_590_000, heightEstimated: false }),
    ev('c', 'deadline', 'Q4 2026 grants: review closes', '2026-12-16T20:00:00Z'),
    ev('past', 'vote', 'Old', '2026-11-01T00:00:00Z', { status: 'past' }),
  ];
  const card = cards.calendarCard(events, now);
  assert.equal(card.headline, 'Tomorrow');
  assert.equal(card.caption, 'Dev Fund poll · voting opens');
  assert.doesNotMatch(card.detail, /UTC/);
  assert.deepEqual(card.visual.rows.map(r => r.label), ['Standard fee drops to 1,000 zatoshis', 'Q4 grants · review closes']);
  assert.equal(card.visual.rows[0].when, '≈Nov 19');
  assert.equal(card.visual.rows[0].block, '#3,590,000');
  const exact = cards.calendarCard(events.slice(1), now);
  assert.equal(exact.headline, '3 days');
  assert.match(exact.caption, /^until Standard fee drops/);
  assert.match(exact.detail, /14:15 UTC · block #3,590,000/);
  assert.equal(cards.calendarCard([events[3]], now), null);
  assert.equal(cards.findFactCard('calendar').networks.join(), 'mainnet');
  const month = ev('m', 'upgrade', 'Ironwood becomes post-quantum sound', '2027-01-01', { monthOnly: true, height: null, heightEstimated: false });
  const target = cards.calendarCard([month, events[2]], Date.parse('2026-12-20T00:00:00Z'));
  assert.equal(target.headline, 'January');
  assert.equal(target.detail, 'Target month: January 2027');
  const listed = cards.calendarCard([events[2], month], Date.parse('2026-12-15T00:00:00Z'));
  assert.equal(listed.visual.rows[0].when, 'January 2027');
});

test('NU7 confirmations card compares 10-block waits before and with NU7 on mainnet only', () => {
  const day = 86_400; const end = 1_794_838_829;
  const win = (averageSeconds, p90Seconds, days) => ({ fromHeight: 1, toHeight: 2, fromTimestamp: end - days * day, toTimestamp: end, intervals: 100, averageSeconds, medianSeconds: null, p90Seconds, targetSeconds: 25 });
  const story = { network: 'mainnet', phase: 'active', before: win(75.4, 171, 7), after: win(25, 57, 7) };
  const card = cards.nu7ConfirmationsCard(story);
  assert.equal(card.headline, '12.6 → 4.2 min');
  assert.equal(card.caption, 'for 10 confirmations');
  assert.equal(card.detail, 'Slowest 1 in 10 blocks: 2.9 min → 57s');
  assert.deepEqual(card.visual.rows.map(r => r.display), ['12.6 min', '4.2 min']);
  assert.match(card.source, /latest 7 days/);
  assert.match(cards.nu7ConfirmationsCard({ ...story, after: win(25, 57, 3) }).source, /NU7 so far/);
  assert.equal(cards.nu7ConfirmationsCard({ ...story, after: win(25, null, 2) }).detail, 'Average block: 75.4s → 25.0s');
  assert.equal(cards.nu7ConfirmationsCard({ ...story, after: win(25, 57, 0.5) }), null);
  assert.equal(cards.nu7ConfirmationsCard({ ...story, network: 'testnet' }), null);
  assert.equal(cards.nu7ConfirmationsCard({ ...story, phase: 'upcoming' }), null);
  assert.equal(cards.nu7ConfirmationsCard({ ...story, before: null }), null);
  assert.equal(cards.nu7ConfirmationsCard(null), null);
});

test('NU8 cards state one fact each and return null without authoritative data', () => {
  const nu8 = load('lib/nu8-cards.ts');
  const snap = (height, nu8Height) => ({ height, observedBlockTime: 25, tipTimestamp: Date.parse('2026-12-14T08:00:00Z') / 1000,
    schedule: { eras: [{ height: 0, seconds: 150 }, { height: 653600, seconds: 75 }, { height: 3543405, seconds: 25 }], nu7Height: 3543405, nu8Height } });
  const pending = nu8.nu8CountdownCard('mainnet', snap(3675000, 3685000));
  assert.equal(pending.caption, 'until NU8 activates (estimated)');
  assert.match(pending.detail, /^10,000 blocks to go · block #3,685,000/);
  assert.deepEqual([pending.visual.kind, pending.visual.from, pending.visual.to], ['progress', 'NU7', 'NU8']);
  const live = nu8.nu8CountdownCard('testnet', { ...snap(4743659, 4726000), schedule: { ...snap(0, 4726000).schedule, nu7Height: 4465026 } });
  assert.equal(live.headline, 'NU8 is live');
  assert.equal(live.caption, 'Active since block #4,726,000');
  assert.equal(nu8.nu8CountdownCard('mainnet', snap(3675000, null)), null, 'unscheduled');

  const ready = nu8.nu8ReadinessCard('mainnet', { referenceUpgrade: 'NU8', latestProtocol: 170210, readinessPct: 2.4, latestCount: 7, totalActive: 297 });
  assert.equal(ready.headline, '2.4%');
  assert.match(ready.detail, /7 of 297 nodes report protocol 170210 or newer/);
  assert.equal(nu8.nu8ReadinessCard('mainnet', { referenceUpgrade: 'NU7', latestProtocol: 170190, readinessPct: 100, latestCount: 297, totalActive: 297 }), null, 'NU7 readiness is never shown as NU8');
  assert.equal(nu8.nu8ReadinessCard('mainnet', { referenceUpgrade: 'NU8', latestProtocol: 170210, readinessPct: null, totalActive: 0 }), null);

  const supply = nu8.bonsaiSupplyCard('testnet', 4726000, { current: { bonsai: 126091958304, bonsaiHeight: 4743659 } });
  assert.equal(supply.headline, '1,260.91 TAZ', 'exact zatoshis, truncated');
  assert.equal(supply.caption, 'in post-quantum Bonsai coins');
  assert.equal(nu8.bonsaiSupplyCard('mainnet', 3685000, { current: { bonsai: 0, bonsaiHeight: 3675341 } }), null, 'before activation');
  assert.equal(nu8.bonsaiSupplyCard('mainnet', 3685000, { current: { bonsai: 0, bonsaiHeight: 3685010 } }), null, 'no Bonsai coin yet');
  assert.equal(nu8.bonsaiSupplyCard('mainnet', null, { current: { bonsai: 5, bonsaiHeight: 3685010 } }), null, 'unscheduled');
  assert.equal(nu8.bonsaiSupplyCard('mainnet', 3685000, { current: { bonsai: 1.5, bonsaiHeight: 3685010 } }), null, 'not integer zatoshis');
  assert.equal(nu8.bonsaiSupplyCard('mainnet', 3685000, null), null);

  const daily = [['2026-12-11', 59291], ['2026-12-12', 35933], ['2026-12-13', 1528], ['2026-12-14', 90]].map(([date, transactions]) => ({ date, transactions }));
  const stats = { flows: {}, network: { activity: { daysCovered: 4, daily } } };
  const txs = nu8.pqTransactionsCard('testnet', stats, new Date('2026-12-14T09:00:00Z'));
  assert.equal(txs.headline, '96,842');
  assert.equal(txs.caption, 'post-quantum transactions since NU8');
  assert.deepEqual(txs.visual.bars.map(b => b.projected), [false, false, false, true], 'today is a partial, outlined day');
  assert.equal(nu8.pqTransactionsCard('testnet', { ...stats, network: { activity: { daysCovered: 30, daily } } }).caption, 'post-quantum transactions in 30 days');
  assert.equal(nu8.pqTransactionsCard('testnet', { network: stats.network }), null, 'summary still building');
  assert.equal(nu8.pqTransactionsCard('mainnet', { flows: {}, network: { activity: { daysCovered: 1, daily: [] } } }), null, 'none yet');
  assert.equal(nu8.pqTransactionsCard('mainnet', { flows: {}, network: null }), null);

  const defs = ['nu8-countdown', 'nu8-readiness', 'nu8-supply', 'nu8-transactions'].map(cards.findFactCard);
  assert.ok(defs.every(def => def && def.category === 'Upgrades'));
});
