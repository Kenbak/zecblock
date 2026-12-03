'use strict';

// Swap cards caption each chain logo with the token and amount that crossed:
// `25 BTC ····› 1,810 ZEC`. These pin the token naming, the stablecoin and
// bridged-ZEC rules, the amount format and the fit-to-card fallbacks.
const test = require('node:test');
const assert = require('node:assert/strict');
const { createCanvas } = require('canvas');
const f = require('../bot/lib/editorial-format');
const p = require('../bot/lib/editorial-policy');
const cards = require('../bot/lib/zecblock-cards');

const near = (extra = {}) => p.swapStory({ id: 1, venue: 'near', source_chain: 'btc', dest_chain: 'zec', source_amount_usd: '1294825',
  sample_count: '24598', greater_count: '0', equal_count: '0', zec_txid: 'a'.repeat(64), swap_created_at: '2026-12-03T12:21:00Z',
  source_token: 'BTC(OMNI)', dest_token: 'ZEC', source_amount: '25', dest_amount: '1810.75530276', ...extra }).evidence.card.visual;

test('amounts keep at most four significant digits, floored, with K/M/B', () => {
  const cases = [[25, '25'], [1810.7553, '1,810'], [82.4731, '82.47'], [440.129, '440.1'], [9999.99, '9,999'],
    [18107.6, '18.1K'], [15540.338, '15.54K'], [250400, '250.4K'], [999999, '999.9K'], [1253000, '1.253M'],
    [3e9, '3B'], [0.04123, '0.04123'], [0.5, '0.5'], [1, '1']];
  for (const [n, want] of cases) assert.equal(f.amountShort(n), want, String(n));
  for (const bad of [0, -1, NaN, Infinity, null]) assert.equal(f.amountShort(bad), null);
});

test('provider token names read as people say them', () => {
  const cases = [['BTC(OMNI)', 'BTC'], ['USDT0', 'USDT'], ['CBBTC', 'cbBTC'], ['WNEAR', 'NEAR'], ['USDCX', 'USDCx'],
    ['ETH.USDT-0XDAC17F958D2EE523A2206206994597C13D831EC7', 'USDT'], ['BTC.BTC', 'BTC'], ['MAYA.CACAO', 'CACAO'],
    ['THOR.RUNE', 'RUNE'], ['eth', 'ETH'], ['PEPE', 'PEPE'],
    ['ZEC/ZEC', 'ZEC'], ['ZEC-ZEC', 'ZEC'], ['BTC~BTC', 'BTC'], ['ETH.USDC-0XA0B86991C6218B36C1D19D4A2E9EB0CE3606EB48', 'USDC']];
  for (const [raw, want] of cases) assert.equal(f.tokenSymbol(raw), want, raw);
  for (const bad of [null, '', 'A VERY LONG TOKEN', 'TOOLONGNAME', '<b>']) assert.equal(f.tokenSymbol(bad), null);
});

test('captions name the token on each side; stablecoins and bridged ZEC show the token alone', () => {
  assert.deepEqual([near().fromLabel, near().toLabel], [{ amount: '25', unit: 'BTC' }, { amount: '1,810', unit: 'ZEC' }]);
  const tron = near({ source_chain: 'tron', source_token: 'USDT', source_amount: '310000', dest_amount: '440.129' });
  assert.deepEqual(tron.fromLabel, { amount: null, unit: 'USDT' });
  assert.deepEqual(tron.toLabel, { amount: '440.1', unit: 'ZEC' });
  assert.deepEqual(near({ source_chain: 'tron', source_token: 'TRX', source_amount: '412650.5' }).fromLabel, { amount: '412.6K', unit: 'TRX' });
  assert.deepEqual(near({ source_chain: 'sol', source_token: 'ZEC', source_amount: '1200.5' }).fromLabel, { amount: null, unit: 'ZEC' });
  // Outflows: ZEC on the left, the destination token on the right.
  const out = near({ source_chain: 'zec', dest_chain: 'eth', source_token: 'ZEC', dest_token: 'ETH', source_amount: '3120.44', dest_amount: '650.12' });
  assert.deepEqual([out.fromLabel, out.toLabel], [{ amount: '3,120', unit: 'ZEC' }, { amount: '650.1', unit: 'ETH' }]);
});

test('missing data keeps the chain-code captions; venue assets are parsed', () => {
  for (const extra of [{ source_token: undefined }, { dest_amount: null }, { dest_amount: '0' }, { source_token: 'NOT A TOKEN' }]) {
    const v = near(extra);
    assert.equal(v.fromLabel, undefined); assert.equal(v.toLabel, undefined);
  }
  assert.deepEqual(near({ source_amount: null }).fromLabel, { amount: null, unit: 'BTC' });

  const venue = (extra = {}) => p.swapStory({ id: `maya-swap-${'d'.repeat(64)}`, venue: 'maya', source_chain: 'btc', dest_chain: 'zec',
    direction: 'inflow', source_amount_usd: '412345', sample_count: '1900', greater_count: '3', equal_count: '0',
    canonical_identity: 'zec-abc', partial_return: false, swap_created_at: '2026-12-03T09:40:00Z',
    zec_legs: [{ side: 'out', txid: 'e'.repeat(64), address: 't1x', amountZat: '100000000000' }],
    source_asset: 'BTC.BTC', dest_asset: 'ZEC.ZEC', source_amount: '6.5', dest_amount: '1000', zec_amount_zat: '100000000000', ...extra }).evidence.card.visual;
  assert.deepEqual([venue().fromLabel, venue().toLabel], [{ amount: '6.5', unit: 'BTC' }, { amount: '1,000', unit: 'ZEC' }]);
});

test('captions never cross the card margin or each other, stepping down before dropping amounts', () => {
  cards.ensureFonts();
  const ctx = createCanvas(cards.W, cards.H).getContext('2d');
  const x1 = cards.W - cards.PAD - 220, x2 = cards.W - cards.PAD - 40;
  const draw = (fromLabel, toLabel) => cards.drawPairCaptions(ctx, { from: 'btc', to: 'zec', fromLabel, toLabel }, x1, x2, 234);
  const plain = draw({ amount: '25', unit: 'BTC' }, { amount: '1,810', unit: 'ZEC' });
  assert.deepEqual([plain.size, plain.labels], [19, ['25 BTC', '1,810 ZEC']]);
  // The widest output amountShort and tokenSymbol allow still fits.
  const wide = draw({ amount: '999.9K', unit: 'USDCx' }, { amount: '999.9K', unit: 'ZEC' });
  assert.ok(wide && wide.labels.every(l => /\d/.test(l)), JSON.stringify(wide));
  // A pathological width drops the non-ZEC amount first, keeping the ZEC one.
  const tight = cards.drawPairCaptions(ctx, { from: 'btc', to: 'zec', fromLabel: { amount: '999.9K', unit: 'ABCDEFG' },
    toLabel: { amount: '999.9K', unit: 'ZEC' } }, x2 - 110, x2, 234, x2 + 120);
  assert.deepEqual(tight.labels, ['ABCDEFG', '999.9K ZEC']);
  // Without labels it falls back to the chain codes.
  assert.deepEqual(draw(undefined, undefined).labels, ['BTC', 'ZEC']);
});

test('amounts count up in their final format without growing wider', () => {
  for (const final of ['1,810', '15.54K', '0.04123', '25', '412.6K', '1.253M']) {
    for (const t of [0, 0.01, 0.37, 0.999]) assert.equal(cards.countLike(final, t).length, final.length, `${final}@${t}`);
    assert.equal(cards.countLike(final, 1), final);
  }
  assert.equal(cards.countLike('1,810', 0.5), '  905');
  assert.equal(cards.countLike('15.54K', 0.5), ' 7.77K');
  assert.equal(cards.countLike('1,810', 0), '    0');
});

test('THORChain and Maya swaps caption RUNE, CACAO and Maya ZEC forms', () => {
  const maya = extra => p.swapStory({ id: `maya-swap-${'d'.repeat(64)}`, venue: 'maya', source_chain: 'zec', dest_chain: 'thor',
    direction: 'outflow', source_amount_usd: '412345', sample_count: '1900', greater_count: '3', equal_count: '0',
    canonical_identity: 'zec-abc', partial_return: false, swap_created_at: '2026-12-03T09:40:00Z',
    zec_legs: [{ side: 'in', txid: 'e'.repeat(64), address: 't1x', amountZat: '100000000000' }],
    source_asset: 'ZEC.ZEC', dest_asset: 'THOR.RUNE', source_amount: '1000', dest_amount: '31250.5', zec_amount_zat: '100000000000', ...extra }).evidence.card.visual;
  assert.deepEqual([maya().fromLabel, maya().toLabel], [{ amount: '1,000', unit: 'ZEC' }, { amount: '31.25K', unit: 'RUNE' }]);
  assert.deepEqual(maya({ dest_chain: 'maya', dest_asset: 'MAYA.CACAO', dest_amount: '2500000' }).toLabel, { amount: '2.5M', unit: 'CACAO' });
});
