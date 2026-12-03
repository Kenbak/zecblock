'use strict';

// Dormant-coins line for the weekly Bitcoin ↔ ZEC post: pro-rata coin ages,
// caching and rate-limit handling, the 1 BTC / 10% / 3-year rule, the
// 280-character fit, and the collector's wait-then-post deadline.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const ca = require('../bot/lib/btc-coin-age');
const bw = require('../bot/lib/btc-weekly');
const data = require('../bot/lib/editorial-data');

const id = c => c.repeat(64);
const DAY = 86400, DEP_T = 1794000000; // deposit block time (Nov 2026)
const tmp = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'coinage-')), 'c.json');

function fakeEsplora(txs, statuses, { limitAfter = Infinity } = {}) {
  const calls = [];
  const fetchImpl = async url => {
    calls.push(url);
    if (calls.length > limitAfter) return { status: 429, ok: false };
    const m = url.match(/\/tx\/([0-9a-f]{64})(\/status)?$/);
    const v = m[2] ? statuses[m[1]] : txs[m[1]];
    if (!v) return { status: 404, ok: false };
    return { status: 200, ok: true, json: async () => v };
  };
  return { fetchImpl, calls };
}
const lookup = (esplora, cachePath = tmp()) => ca.createLookup({ api: 'https://x', cachePath, fetchImpl: esplora.fetchImpl, minIntervalMs: 0 });

const TXS = {
  // 3 BTC old input + 1 BTC fresh input; the swap is 2 BTC (2 BTC change returned).
  [id('a')]: { status: { confirmed: true, block_time: DEP_T }, vin: [{ txid: id('1'), prevout: { value: 300000000 } }, { txid: id('2'), prevout: { value: 100000000 } }] },
};
const STATUSES = {
  [id('1')]: { confirmed: true, block_time: DEP_T - 4 * 365 * DAY },
  [id('2')]: { confirmed: true, block_time: DEP_T - 2 * DAY },
};

test('old coins count pro-rata to the swapped amount, and confirmed results are cached', async () => {
  const cachePath = tmp(), e = fakeEsplora(TXS, STATUSES);
  const r = await lookup(e, cachePath).weekAges([{ sats: '200000000', txids: [id('a')] }]);
  assert.deepEqual([r.complete, r.oldSats, r.oldest], [true, '150000000', DEP_T - 4 * 365 * DAY]);
  assert.equal(e.calls.length, 3);
  const again = fakeEsplora({}, {});
  const r2 = await lookup(again, cachePath).weekAges([{ sats: '200000000', txids: [id('a')] }]);
  assert.equal(again.calls.length, 0);
  assert.equal(r2.oldSats, '150000000');
});

test('a 429 stops the tick as incomplete; unknown transactions count as young', async () => {
  const limited = await lookup(fakeEsplora(TXS, STATUSES, { limitAfter: 1 })).weekAges([{ sats: '200000000', txids: [id('a')] }]);
  assert.deepEqual([limited.complete, limited.resolved], [false, 0]);
  const gone = await lookup(fakeEsplora({}, {})).weekAges([{ sats: '200000000', txids: [id('b')] }, { sats: '1', txids: ['not-a-txid'] }]);
  assert.deepEqual([gone.complete, gone.missing, gone.oldSats], [true, 2, '0']);
});

test('the line needs 1 BTC and 10% of the week from coins unmoved 3+ years', () => {
  const oldest = Date.UTC(2022, 1, 6) / 1000;
  assert.equal(ca.coinAgeLine({ inSats: '4506459212', oldSats: '845370958', oldest }),
    'At least 8.4 BTC swapped in had sat unmoved for 3+ years (some since Feb 2022).');
  assert.equal(ca.coinAge({ inSats: '4506459212', oldSats: '845370958', oldest }).card, '8.4+ BTC swapped in was unmoved for 3+ years (since Feb 2022).');
  assert.equal(ca.coinAgeLine({ inSats: '4506459212', oldSats: '99999999', oldest }), null, 'under 1 BTC');
  assert.equal(ca.coinAgeLine({ inSats: '20000000000', oldSats: '845370958', oldest }), null, 'under 10%');
  assert.equal(ca.coinAgeLine({ inSats: '4506459212', oldSats: '845370958', oldest: null }), null);
});

const addDays = (d, n) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
const weeks = (n, last, inSats, outSats) => Array.from({ length: n }, (_, k) => ({
  start: addDays(last, 7 * (k - n + 1)), inSats: String(inSats), outSats: String(outSats), inCount: 3, outCount: 2 }));
const LINE = 'At least 8.4 BTC swapped in had sat unmoved for 3+ years (some since Feb 2022).';
const CARD = '8.4+ BTC swapped in was unmoved for 3+ years (since Feb 2022).';

test('the line joins the text; the streak gives way when both do not fit', () => {
  const base = { start: '2026-11-09', endExclusive: '2026-11-16' };
  // No streak or record: the line fits.
  const w = weeks(6, '2026-11-09', 1000000000, 300000000); w[4] = { ...w[4], inSats: '0', outSats: '900000000' }; w[2] = { ...w[2], inSats: '9000000000' };
  const s = bw.btcWeeklyStory({ ...base, weeks: w, coinAge: { line: LINE, cardLine: CARD } });
  assert.match(s.content, /\n\nAt least 8\.4 BTC swapped in had sat unmoved for 3\+ years \(some since Feb 2022\)\.\n\nhttps:/);
  assert.equal(s.evidence.coinAge.shown, true);
  assert.ok(s.content.length <= 280);
  assert.equal(s.evidence.card.qualifier, CARD, 'the card shows the old coins too');
  // A streak plus the line exceeds 280: the streak leaves the text; the card shows the old coins.
  const streak = bw.btcWeeklyStory({ ...base, weeks: weeks(6, '2026-11-09', 1000000000, 300000000), coinAge: { line: LINE, cardLine: CARD } });
  assert.ok(streak.content.includes(LINE) && !/in a row/.test(streak.content) && streak.content.length <= 280);
  assert.equal(streak.evidence.card.qualifier, CARD);
  // Without old coins the streak keeps the card slot.
  assert.match(bw.btcWeeklyStory({ ...base, weeks: weeks(6, '2026-11-09', 1000000000, 300000000) }).evidence.card.qualifier, /in a row/);
  // Without a line nothing changes.
  assert.doesNotMatch(bw.btcWeeklyStory({ ...base, weeks: w }).content, /unmoved/);
});

function fakePool({ now }) {
  const weeklyRows = Array.from({ length: 12 }, (_, w) => ({ w, in_sats: '4506459212', out_sats: '669971797', in_n: 5, out_n: 3, missing: 0 }));
  const db = { query: async sql => {
    if (/^(BEGIN|COMMIT|ROLLBACK)/.test(sql)) return {};
    if (/current_database/.test(sql)) return { rows: [{ name: 'zcash_explorer_mainnet', timestamp: String(Math.floor(now / 1000) - 60) }] };
    if (/sync_state/.test(sql)) return { rows: [{ updated_at: new Date(now - 60000).toISOString() }] };
    if (/min\(swap_created_at\)/.test(sql)) return { rows: [{ first: '2026-06-01' }] };
    if (/source_tx_hashes/.test(sql)) return { rows: [{ sats: '200000000', txids: [id('a')] }] };
    if (/cross_chain_swaps WHERE status/.test(sql)) return { rows: weeklyRows };
    return { rows: [] };
  } };
  return { connect: async () => ({ query: db.query, release() {} }) };
}

test('collector waits for coin ages until Monday 09:00 UTC, then posts without them', async () => {
  const pending = { weekAges: async () => ({ complete: false, resolved: 0, total: 1, oldSats: '0', oldest: null }) };
  const early = new Date('2026-11-30T07:00:00Z'), late = new Date('2026-11-30T09:05:00Z');
  const wait = await data.btcWeeklyCandidates(fakePool({ now: early }), early, { coinAge: pending });
  assert.deepEqual(wait.decisions.map(d => d.reason), ['coin-age-pending']);
  const [posted] = await data.btcWeeklyCandidates(fakePool({ now: late }), late, { coinAge: pending });
  assert.doesNotMatch(posted.content, /unmoved/);
  const done = { weekAges: async sw => ({ complete: true, resolved: sw.length, total: sw.length, oldSats: '845370958', oldest: Date.UTC(2022, 1, 6) / 1000 }) };
  const [withLine] = await data.btcWeeklyCandidates(fakePool({ now: early }), early, { coinAge: done });
  assert.ok(withLine.content.includes(LINE));
  assert.equal(withLine.evidence.card.qualifier, CARD);
  const broken = { weekAges: async () => { throw new Error('esplora 500'); } };
  assert.deepEqual((await data.btcWeeklyCandidates(fakePool({ now: early }), early, { coinAge: broken })).decisions.map(d => d.reason), ['coin-age-pending']);
  assert.equal((await data.btcWeeklyCandidates(fakePool({ now: late }), late, { coinAge: null }))[0].key, 'analysis:btc_weekly:2026-11-23');
});
