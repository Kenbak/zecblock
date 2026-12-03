'use strict';

// Coin age of the BTC swapped into ZEC: for each NEAR Intents deposit
// transaction, how long each spent coin (prevout) had sat unmoved, from the
// block that created it to the deposit's block. Each input counts only for
// its share of the swapped amount (deposits return change), floored to sats.
//
// This is the age of coins, not of wallets: moving coins between one owner's
// addresses resets their age, so old holdings are undercounted, never over.
// Only swaps at or above MIN_USD are looked up and failed lookups count as
// young, so the old-coin total is a lower bound ("at least").
//
// Lookups go to a public Esplora API (blockstream.info by default) from the
// bot server, never from a visitor's browser. Confirmed results are immutable
// and cached on disk; requests are paced and stop for the tick on HTTP 429.
const fs = require('fs');
const os = require('os');
const path = require('path');
const f = require('./editorial-format');

const OLD_SECONDS = 3 * 365 * 86400;
const MIN_USD = 10000;
const SAT = 100000000n;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const TXID = /^[0-9a-f]{64}$/;
const MAX_CACHE = 50000;

class RateLimited extends Error {}

function createLookup({
  api = process.env.BTC_COIN_AGE_API || 'https://blockstream.info/api',
  cachePath = path.join(process.env.BOT_CACHE_DIR || os.tmpdir(), 'zecblock-btc-coin-age-v1.json'),
  fetchImpl = fetch, minIntervalMs = 1000, sleep = ms => new Promise(r => setTimeout(r, ms)), clock = Date.now,
} = {}) {
  if (api === 'off') return null;
  let cache = {};
  try { cache = JSON.parse(fs.readFileSync(cachePath, 'utf8')) || {}; } catch { cache = {}; }
  let last = 0, dirty = false;

  async function get(p) {
    const wait = last + minIntervalMs - clock();
    if (wait > 0) await sleep(wait);
    last = clock();
    const res = await fetchImpl(api + p, { headers: { 'User-Agent': 'zecblock-bot' }, signal: AbortSignal.timeout(20000) });
    if (res.status === 429) throw new RateLimited('rate-limited');
    if (res.status === 404 || res.status === 400) return null;
    if (!res.ok) throw new Error(`esplora ${res.status}`);
    return res.json();
  }

  // Deposit tx: its block time and each input's (prevout txid, value).
  async function deposit(txid) {
    const k = `d:${txid}`;
    if (k in cache) return cache[k];
    const t = await get(`/tx/${txid}`);
    const v = t === null ? { missing: true } : t.status?.confirmed && Number.isSafeInteger(t.status.block_time)
      ? { t: t.status.block_time, vin: (t.vin || []).map(i => [i.txid, i.prevout?.value]) } : undefined;
    if (v) { cache[k] = v; dirty = true; }
    return v;
  }
  // Block time of the transaction that created a spent coin.
  async function created(txid) {
    const k = `s:${txid}`;
    if (k in cache) return cache[k];
    const s = await get(`/tx/${txid}/status`);
    const v = s === null ? { missing: true } : s.confirmed && Number.isSafeInteger(s.block_time) ? { t: s.block_time } : undefined;
    if (v) { cache[k] = v; dirty = true; }
    return v;
  }

  function save() {
    if (!dirty) return;
    const keys = Object.keys(cache);
    if (keys.length > MAX_CACHE) for (const k of keys.slice(0, keys.length - MAX_CACHE)) delete cache[k];
    try { fs.writeFileSync(cachePath, JSON.stringify(cache)); dirty = false; } catch { /* cache is an optimisation */ }
  }

  /**
   * swaps: [{ sats: '123' (exact decimal sats swapped), txids: [...] }].
   * Resolves as many as fit in `budgetMs`; `complete` is false if any swap is
   * still unresolved (budget spent or rate-limited). Missing txs are resolved.
   */
  async function weekAges(swaps, { budgetMs = 45000 } = {}) {
    const until = clock() + budgetMs;
    let oldSats = 0n, oldest = null, resolved = 0, missing = 0;
    try {
      for (const s of swaps) {
        if (clock() > until) break;
        const txids = (s.txids || []).filter(t => TXID.test(t));
        if (!/^\d+$/.test(String(s.sats)) || !txids.length) { missing++; resolved++; continue; }
        const deps = [];
        for (const t of txids) deps.push(await deposit(t));
        if (deps.some(d => d === undefined)) continue;
        const inputs = [];
        let ok = true;
        for (const d of deps.filter(x => !x.missing)) {
          for (const [txid, value] of d.vin) {
            if (!TXID.test(txid || '') || !Number.isSafeInteger(value) || value <= 0) continue;
            const c = await created(txid);
            if (c === undefined) { ok = false; break; }
            if (!c.missing) inputs.push({ value: BigInt(value), age: d.t - c.t, at: c.t });
          }
          if (!ok) break;
        }
        if (!ok) continue;
        resolved++;
        if (!inputs.length) { missing++; continue; }
        const total = inputs.reduce((a, i) => a + i.value, 0n), swapSats = BigInt(s.sats);
        for (const i of inputs) {
          if (i.age < OLD_SECONDS) continue;
          const share = i.value * swapSats / total;
          if (share <= 0n) continue;
          oldSats += share;
          if (oldest === null || i.at < oldest) oldest = i.at;
        }
      }
    } catch (error) {
      if (!(error instanceof RateLimited)) { save(); throw error; }
    }
    save();
    return { complete: resolved === swaps.length, resolved, missing, total: swaps.length, oldSats: oldSats.toString(), oldest };
  }

  return { weekAges, save };
}

/**
 * The weekly line: ≥1 BTC and ≥10% of the week's BTC → ZEC from coins unmoved
 * 3+ years. Returns { line } for the post text and { card } for the card's
 * qualifier slot, or null.
 */
function coinAge({ inSats, oldSats, oldest }) {
  const old = BigInt(oldSats || 0), inflow = BigInt(inSats || 0);
  if (old < SAT || old * 10n < inflow || !Number.isSafeInteger(oldest)) return null;
  const d = new Date(oldest * 1000), since = `${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
  const btc = f.number(f.floorTo(Number(old) / 1e8, 1), 1);
  return {
    line: `At least ${btc} BTC swapped in had sat unmoved for 3+ years (some since ${since}).`,
    card: `${btc}+ BTC swapped in was unmoved for 3+ years (since ${since}).`,
  };
}
const coinAgeLine = input => coinAge(input)?.line ?? null;

module.exports = { createLookup, coinAge, coinAgeLine, OLD_SECONDS, MIN_USD, RateLimited };
