'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const x = require('../bot/lib/exchange-flows');
const data = require('../bot/lib/editorial-data');

// Real totals for Nov 16–22, 2026 from /v1/exchange-flows/daily (exact zatoshis).
const WEEK = [
  { entity: 'binance', depositsZat: '32494548981536', withdrawalsZat: '10229576425030', depositCount: 373, withdrawalCount: 1520 },
  { entity: 'kraken', depositsZat: '11306547865880', withdrawalsZat: '13882902529082', depositCount: 356, withdrawalCount: 1009 },
  { entity: 'coinbase', depositsZat: '48154816942', withdrawalsZat: '3697152122519', depositCount: 9, withdrawalCount: 8 },
  { entity: 'coinbase_prime', depositsZat: '10002714658174', withdrawalsZat: '6401903102750', depositCount: 91, withdrawalCount: 26 },
  { entity: 'gemini', depositsZat: '0', withdrawalsZat: '0', depositCount: 0, withdrawalCount: 0 },
  { entity: 'grayscale', depositsZat: '240000', withdrawalsZat: '212560279104', depositCount: 1, withdrawalCount: 1 },
  { entity: 'hyperunit', depositsZat: '1801281063983', withdrawalsZat: '1348788966324', depositCount: 148, withdrawalCount: 227 },
];
const week = rows => x.weeklyNetFlowStory({ start: '2026-11-16', endExclusive: '2026-11-23', rows });

test('weekly recap: exact net, movers by size, inactive entities left out, ≤ 280 characters', () => {
  const s = week(WEEK);
  assert.equal(s.type, 'exchange_netflow_weekly');
  assert.equal(s.key, 'analysis:exchange_netflow:2026-11-16');
  const net = WEEK.reduce((a, r) => a + BigInt(r.depositsZat) - BigInt(r.withdrawalsZat), 0n);
  assert.equal(s.evidence.netZat, net.toString());
  assert.ok(s.content.length <= 280, `length ${s.content.length}`);
  assert.match(s.content, /Exchange flows last week \(Nov 16 – 22, 2026, UTC\): 198,803\.\d\d ZEC net into labelled exchange and custody wallets\./);
  assert.match(s.content, /^.*\n\nBinance \+222\.6K · Coinbase −36\.4K · Coinbase Prime \+36\.0K · Kraken −25\.7K/m);
  assert.ok(!/Gemini/.test(s.content) && !s.evidence.entities.some(e => e.entity === 'gemini'));
  assert.equal(s.evidence.card.visual.rows.length, 6);
  assert.equal(s.evidence.card.hero, '+198.8K');
  assert.match(s.content, /\nhttps:\/\/zecblock\.com\/docs#exchange-flows-daily$/);
});

test('weekly recap: net outflow reads "out of"; a quiet or invalid week posts nothing', () => {
  const out = week([{ entity: 'kraken', depositsZat: '100', withdrawalsZat: '500000000000', depositCount: 1, withdrawalCount: 3 },
    { entity: 'binance', depositsZat: '0', withdrawalsZat: '100000000', depositCount: 0, withdrawalCount: 1 }]);
  assert.match(out.content, /ZEC net out of labelled/);
  assert.equal(out.evidence.card.tone, 'out');
  assert.equal(week([WEEK[0]]), null, 'one active entity is not a comparison');
  assert.equal(x.weeklyNetFlowStory({ start: '2026-11-17', endExclusive: '2026-11-24', rows: WEEK }), null, 'weeks start on Monday');
  assert.equal(week([{ ...WEEK[0], depositsZat: '1.5' }, WEEK[1]]), null);
  assert.equal(week([{ ...WEEK[0], entity: 'other:x' }, WEEK[1]]), null);
});

test('weekly collector: needs an ok dataset covering the whole completed week', async () => {
  const now = new Date('2026-11-23T07:00:00Z');
  const pool = { query: async sql => {
    if (/current_database/.test(sql)) return { rows: [{ name: 'zcash_explorer_mainnet', timestamp: Math.floor(now / 1000) - 60 }] };
    if (/exchange_flow_daily/.test(sql)) return { rows: WEEK };
    throw new Error(`unexpected ${sql.slice(0, 40)}`);
  } };
  const state = through => ({ status: 'ok', state: { coverage_from_time: 1477612800, through_time: through } });
  const run = st => data.exchangeWeeklyCandidates(pool, now, { store: { status: async () => st } });
  const ok = await run(state(Date.parse('2026-11-23T00:05:00Z') / 1000));
  assert.equal(ok[0].key, 'analysis:exchange_netflow:2026-11-16');
  const short = await run(state(Date.parse('2026-11-22T23:00:00Z') / 1000));
  assert.equal(short.decisions[0].reason, 'week-incomplete');
  const stale = await run({ status: 'stale', reason: 'labels-changed', state: {} });
  assert.equal(stale.decisions[0].reason, 'exchange-flows-stale');
});

const HAS_FFMPEG = require('child_process').spawnSync('ffmpeg', ['-version']).status === 0;

test('weekly recap renders a still card', async () => {
  const png = await require('../bot/lib/zecblock-cards').renderEditorial(week(WEEK));
  assert.ok(fs.statSync(png).size > 10000); fs.unlinkSync(png);
});

test('weekly recap renders a GIF', { skip: !HAS_FFMPEG && 'ffmpeg not installed' }, async () => {
  const out = require('path').join(require('os').tmpdir(), `netflow-test-${process.pid}.gif`);
  try {
    const r = await require('../bot/lib/netflow-gif').renderNetflowGif(week(WEEK), out);
    assert.ok(r.bytes > 10000);
    assert.equal(fs.readFileSync(out).subarray(0, 6).toString(), 'GIF89a');
  } finally { try { fs.unlinkSync(out); } catch { /* not written */ } }
});

// ─── Weekly balance (migration 051) ─────────────────────────────────────────

const addDay = (d, n) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
// Week Nov 23–29, 2026 with real closing balances (zat) for three entities; earlier days flat.
const BAL = { binance: ['107693404018345', '114253404018345'], coinbase_prime: ['54217383253807', '52967383253807'], kraken: ['47046685295476', '48086685295476'] };
const balanceDays = () => {
  const open = Object.values(BAL).reduce((a, [o]) => a + BigInt(o), 0n), close = Object.values(BAL).reduce((a, [, c]) => a + BigInt(c), 0n);
  return Array.from({ length: x.BALANCE_DAYS }, (_, i) => ({ date: addDay('2026-11-29', i - x.BALANCE_DAYS + 1),
    balanceZat: (i === x.BALANCE_DAYS - 1 ? close : i === x.BALANCE_DAYS - 2 ? close - 100000000000n : open).toString() }));
};
const balanceWeek = (over = {}) => x.weeklyBalanceStory({ start: '2026-11-23', endExclusive: '2026-11-30', days: balanceDays(),
  entities: Object.entries(BAL).map(([entity, [openZat, closeZat]]) => ({ entity, openZat, closeZat })), ...over });

test('weekly balance: exact close and change, biggest movers, ≤ 280 characters', () => {
  const s = balanceWeek();
  assert.equal(s.type, 'exchange_balance_weekly');
  assert.equal(s.key, 'analysis:exchange_balance:2026-11-23');
  const close = Object.values(BAL).reduce((a, [, c]) => a + BigInt(c), 0n), open = Object.values(BAL).reduce((a, [o]) => a + BigInt(o), 0n);
  assert.deepEqual([s.evidence.closeZat, s.evidence.changeZat], [close.toString(), (close - open).toString()]);
  assert.ok(s.content.length <= 280, `length ${s.content.length}`);
  assert.match(s.content, /^🟨 Labelled exchange wallets held 2,153,075 ZEC at the end of last week \(Nov 23 – 29, 2026, UTC\), up 63\.5K on the week\./);
  assert.match(s.content, /\n\nBinance \+65\.6K · Coinbase Prime −12\.5K · Kraken \+10\.4K\n\nhttps:\/\/zecblock\.com\/exchanges$/);
  assert.deepEqual([s.evidence.card.hero, s.evidence.card.visual.kind, s.evidence.card.visual.tone, s.evidence.card.visual.change],
    ['2.15M', 'balance', 'in', '+63.5K this week']);
  assert.equal(s.evidence.card.visual.points.length, x.BALANCE_DAYS);
});

test('weekly balance: a fall reads down; mismatched, partial or invalid input posts nothing', () => {
  const down = balanceWeek({ entities: [{ entity: 'binance', openZat: '300000000000', closeZat: '100000000000' }],
    days: Array.from({ length: x.BALANCE_DAYS }, (_, i) => ({ date: addDay('2026-11-29', i - x.BALANCE_DAYS + 1), balanceZat: i === x.BALANCE_DAYS - 1 ? '100000000000' : '300000000000' })) });
  assert.match(down.content, /down 2\.0K on the week/);
  assert.equal(down.evidence.card.visual.tone, 'out');
  assert.equal(balanceWeek({ entities: [{ entity: 'binance', openZat: '1', closeZat: '2' }] }), null, 'entities must add up to the series');
  assert.equal(balanceWeek({ days: balanceDays().slice(1) }), null, 'needs the full window');
  assert.equal(balanceWeek({ entities: [{ entity: 'hyperunit', openZat: '1', closeZat: '2' }] }), null, 'bridge custody is not an exchange');
  assert.equal(x.weeklyBalanceStory({ start: '2026-11-24', endExclusive: '2026-12-01', days: balanceDays(), entities: [] }), null, 'weeks start on Monday');
  const flat = balanceDays().map(d => ({ ...d, balanceZat: '5' }));
  assert.equal(balanceWeek({ days: flat, entities: [{ entity: 'binance', openZat: '5', closeZat: '5' }] }), null, 'no change, no post');
});

test('weekly balance collector: ok dataset only; unavailable and stale are decisions', async () => {
  const now = new Date('2026-11-30T07:00:00Z');
  const pool = { query: async sql => {
    if (/current_database/.test(sql)) return { rows: [{ name: 'zcash_explorer_mainnet', timestamp: Math.floor(now / 1000) - 60 }] };
    throw new Error(`unexpected ${sql.slice(0, 40)}`);
  } };
  const days = balanceDays().map(d => ({ ...d, coverage: 'complete' }));
  const ok = { exchangeBalances: async (_db, q) => {
    assert.equal(q.entity, 'exchanges');
    if (q.from === '2026-11-22') return { status: 'ok', byEntity: Object.entries(BAL).map(([id, [o]]) => ({ id, balanceZat: o })), days: [] };
    assert.deepEqual([q.from, q.to], [days[0].date, '2026-11-29']);
    return { status: 'ok', byEntity: Object.entries(BAL).map(([id, [, c]]) => ({ id, balanceZat: c })), days };
  } };
  const got = await data.exchangeBalanceWeeklyCandidates(pool, now, { balances: ok });
  assert.equal(got[0].key, 'analysis:exchange_balance:2026-11-23');
  const stale = await data.exchangeBalanceWeeklyCandidates(pool, now, { balances: { exchangeBalances: async () => ({ status: 'stale', staleReason: 'labels-changed', days, byEntity: [] }) } });
  assert.deepEqual([stale.decisions[0].reason, stale.decisions[0].detail], ['exchange-balances-stale', 'labels-changed']);
  const missing = await data.exchangeBalanceWeeklyCandidates(pool, now, { balances: { exchangeBalances: async () => { const e = new Error('x'); e.status = 503; e.reason = 'not-built'; throw e; } } });
  assert.equal(missing.decisions[0].reason, 'exchange-balances-unavailable');
  const partial = await data.exchangeBalanceWeeklyCandidates(pool, now, { balances: { exchangeBalances: async () => ({ status: 'ok', byEntity: [], days: [...days.slice(0, -1), { ...days.at(-1), coverage: 'partial' }] }) } });
  assert.equal(partial.decisions[0].reason, 'week-incomplete');
});

test('weekly balance renders a still card', async () => {
  const png = await require('../bot/lib/zecblock-cards').renderEditorial(balanceWeek());
  assert.ok(fs.statSync(png).size > 10000); fs.unlinkSync(png);
});

test('weekly balance renders a GIF', { skip: !HAS_FFMPEG && 'ffmpeg not installed' }, async () => {
  const out = require('path').join(require('os').tmpdir(), `balance-test-${process.pid}.gif`);
  try {
    const r = await require('../bot/lib/balance-gif').renderBalanceGif(balanceWeek(), out);
    assert.ok(r.bytes > 10000);
    assert.equal(fs.readFileSync(out).subarray(0, 6).toString(), 'GIF89a');
  } finally { try { fs.unlinkSync(out); } catch { /* not written */ } }
});
