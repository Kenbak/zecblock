'use strict';

// Weekly Bitcoin ↔ ZEC card: exact-sat net, streak/record wording, refusals,
// the collector's coverage and missing-amount rules, and the rendered card.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const bw = require('../bot/lib/btc-weekly');
const data = require('../bot/lib/editorial-data');
const landing = require('../bot/lib/landing-gif');
const { renderEditorial } = require('../bot/lib/zecblock-cards');

const addDays = (d, n) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
const BTC = 100000000;
// Real mainnet weeks, Sep 7 – Nov 29 2026 (sats in, sats out, swaps in, swaps out).
const REAL = [
  [1659745054, 1264770988, 260, 314], [12947018347, 2372685935, 474, 395], [10268730463, 3088540079, 335, 379],
  [6286505597, 9920092173, 246, 405], [2938227296, 10534035710, 209, 397], [1208783510, 45680222646, 217, 371],
  [6044456241, 4050364358, 213, 420], [1320581218, 2748725619, 148, 334], [369581700, 732132328, 125, 220],
  [4506459212, 669971797, 172, 194], [5235318759, 927546012, 163, 203], [6827630863, 3243550824, 191, 226],
];
const weeksOf = (rows, last = '2026-11-23') => rows.map(([i, o, ni, no], k) => ({
  start: addDays(last, 7 * (k - rows.length + 1)), inSats: String(i), outSats: String(o), inCount: ni, outCount: no }));
const story = (rows = REAL, last = '2026-11-23') => bw.btcWeeklyStory({ start: last, endExclusive: addDays(last, 7), weeks: weeksOf(rows, last) });

test('net, both sides and the streak come from exact satoshis, floored', () => {
  const s = story();
  assert.equal(s.key, 'analysis:btc_weekly:2026-11-23');
  assert.equal(s.content, '🟨 Bitcoin ↔ ZEC last week (Nov 23 – 29, 2026, UTC): +35.8 BTC net into ZEC via NEAR Intents.\n\n'
    + '68.2 BTC swapped in, 32.4 BTC out (2.1× more in than out). 3rd net-inflow week in a row.\n\nhttps://zecblock.com/crosschain');
  assert.equal(s.evidence.weeks.at(-1).netSats, String(6827630863 - 3243550824));
  const c = s.evidence.card;
  assert.deepEqual([c.hero, c.unit, c.tone, c.line], ['+35.8', 'BTC', 'in', 'net from Bitcoin into ZEC.']);
  assert.equal(c.visual.weeks.length, 12);
  assert.equal(s.evidence.streak, 3);
});

test('outflow weeks read as outflow; a record without a streak says so', () => {
  const out = story(REAL.slice(0, 6), '2026-10-12');
  assert.match(out.content, /−444\.7 BTC net out of ZEC/);
  assert.match(out.content, /37\.7× more out than in\)\. 3rd net-outflow week in a row\./);
  assert.equal(out.evidence.card.tone, 'out');
  // Flip the week before so there is no streak: the record wording takes over.
  const rows = REAL.slice(0, 6).map(r => [...r]); rows[4] = [10534035710, 2938227296, 1, 1];
  assert.match(story(rows, '2026-10-12').content, /Largest net outflow in 6 weeks\./);
  // Nothing swapped the other way.
  const oneWay = REAL.slice(0, 4).map(r => [...r]); oneWay[3] = [3 * BTC, 0, 5, 0];
  assert.match(story(oneWay, '2026-09-28').content, /\(no BTC swapped out\)/);
});

test('refuses malformed periods, short histories, gaps, tiny weeks and zero net', () => {
  const ok = weeksOf(REAL);
  const s = w => bw.btcWeeklyStory({ start: '2026-11-23', endExclusive: '2026-11-30', weeks: w });
  assert.equal(bw.btcWeeklyStory({ start: '2026-11-24', endExclusive: '2026-12-01', weeks: ok }), null, 'not a Monday');
  assert.equal(s(ok.slice(-3)), null, 'fewer than four weeks');
  assert.equal(s([...ok.slice(0, 5), ...ok.slice(6)]), null, 'a missing week');
  assert.equal(s(ok.map((w, i) => (i === 11 ? { ...w, inSats: '1.5' } : w))), null, 'non-integer sats');
  assert.equal(s(ok.map((w, i) => (i === 11 ? { ...w, inSats: '5000000', outSats: '4000000' } : w))), null, 'under 0.1 BTC moved');
  assert.equal(s(ok.map((w, i) => (i === 11 ? { ...w, inSats: '300000000', outSats: '300000000' } : w))), null, 'zero net');
});

test('the chart caps one extreme week instead of flattening the rest', () => {
  const v = story().evidence.card.visual;
  const m = bw.chartModel(v);
  assert.ok(m.broken);
  // Oct 12 (−444.7) is capped against the next largest net, Sep 14 (+105.7).
  assert.ok(Math.abs(m.cap - (12947018347 - 2372685935) / 1e8 * 1.25) < 1e-9);
  const calm = bw.chartModel({ weeks: v.weeks.map(w => ({ ...w, net: Math.max(w.net, -50) })) });
  assert.equal(calm.broken, false);
});

function fakeDb(rows, { first = '2026-06-14', syncAgeMs = 60000, now }) {
  return { query: async (sql) => {
    if (/current_database/.test(sql)) return { rows: [{ name: 'zcash_explorer_mainnet', timestamp: String(Math.floor(now / 1000) - 60) }] };
    if (/sync_state/.test(sql)) return { rows: [{ updated_at: new Date(now - syncAgeMs).toISOString() }] };
    if (/min\(swap_created_at\)/.test(sql)) return { rows: [{ first }] };
    if (/cross_chain_swaps WHERE status/.test(sql)) return { rows };
    return { rows: [] };
  } };
}
const pool = db => ({ connect: async () => ({ query: async (sql, p) => (/^(BEGIN|COMMIT|ROLLBACK)/.test(sql) ? {} : db.query(sql, p)), release() {} }) });

test('collector: UTC weeks, coverage start, stale sync and missing amounts', async () => {
  const now = new Date('2026-12-03T12:00:00Z');
  const rows = REAL.map(([i, o, ni, no], w) => ({ w, in_sats: String(i), out_sats: String(o), in_n: ni, out_n: no, missing: 0 }));
  const [s] = await data.btcWeeklyCandidates(pool(fakeDb(rows, { now })), now);
  assert.equal(s.key, 'analysis:btc_weekly:2026-11-23');
  assert.equal(s.evidence.weeks[0].start, '2026-09-07');
  // Weeks before the first indexed swap are not shown as zeros.
  const [late] = await data.btcWeeklyCandidates(pool(fakeDb(rows, { now, first: '2026-10-01' })), now);
  assert.equal(late.evidence.weeks[0].start, '2026-10-05');
  const missing = rows.map(r => (r.w === 7 ? { ...r, missing: 1 } : r));
  assert.deepEqual((await data.btcWeeklyCandidates(pool(fakeDb(missing, { now })), now)).decisions.map(d => d.reason), ['btc-amount-missing']);
  assert.deepEqual((await data.btcWeeklyCandidates(pool(fakeDb(rows, { now, syncAgeMs: 3600000 })), now)).decisions.map(d => d.reason), ['sync-unavailable-or-stale']);
});

test('the still card renders and the media hook routes to the BTC GIF', async () => {
  const s = story();
  const file = await renderEditorial(s);
  try { assert.ok(fs.statSync(file).size > 10000); } finally { fs.unlinkSync(file); }
  let routed = null;
  const media = landing.storyMedia({ still: async () => 'still.png', logger: { warn() {} }, btcWeekly: async (st, out) => { routed = st.key; fs.writeFileSync(out, 'gif'); } });
  const out = await media(s);
  try { assert.equal(routed, s.key); assert.match(out, /btc-weekly/); } finally { fs.unlinkSync(out); }
});
