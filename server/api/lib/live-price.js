'use strict';

/**
 * Current ZEC/USD quote for the API and everything that reads it.
 *
 * CoinGecko is the primary source. When it is unavailable or rate limiting us,
 * the price comes from Coinbase Exchange, then Kraken. The last quote and any
 * CoinGecko cooldown are kept in Redis, so an API restart neither loses the
 * price nor sends every visitor's request upstream.
 */

const { logSafeError } = require('./safe-log');

const STATE_KEY = 'zcash:live_price:v1';
const REFRESH_MS = 60_000; // at most one upstream refresh per minute
const FRESH_MS = 5 * 60_000; // served immediately while a refresh runs behind it
const MAX_STALE_MS = 60 * 60_000; // older quotes and market data are not a "current" price
const MIN_COOLDOWN_MS = 60_000;
const MAX_COOLDOWN_MS = 15 * 60_000;
const FAILURE_RETRY_MS = 10_000; // when every source fails
const CLOCK_SKEW_MS = 60_000;

const COINGECKO_QUERY = '/api/v3/simple/price?ids=zcash&vs_currencies=usd&include_24hr_change=true&include_market_cap=true&include_24hr_vol=true&include_last_updated_at=true';

const finite = value => (typeof value === 'number' && Number.isFinite(value) ? value : null);
const positive = value => {
  const number = typeof value === 'string' && value.trim() ? Number(value) : value;
  return typeof number === 'number' && Number.isFinite(number) && number > 0 ? number : null;
};
const pastTime = (value, now) => (Number.isFinite(value) && value > 0 && value <= now + CLOCK_SKEW_MS ? Math.min(value, now) : null);

function retryAfterMs(value, now) {
  if (!value) return 0;
  if (/^\d+(\.\d+)?$/.test(value.trim())) return Number(value) * 1000;
  const time = Date.parse(value);
  return Number.isFinite(time) ? Math.max(0, time - now) : 0;
}

function coingeckoRequest(env) {
  if (env.COINGECKO_PRO_API_KEY) return { url: `https://pro-api.coingecko.com${COINGECKO_QUERY}`, headers: { 'x-cg-pro-api-key': env.COINGECKO_PRO_API_KEY } };
  const headers = env.COINGECKO_DEMO_API_KEY ? { 'x-cg-demo-api-key': env.COINGECKO_DEMO_API_KEY } : {};
  return { url: `https://api.coingecko.com${COINGECKO_QUERY}`, headers };
}

function createLivePrice({ getRedis = () => null, fetchImpl = (...args) => fetch(...args), now = Date.now, env = process.env, log = logSafeError } = {}) {
  // quote: last usable price. market: last CoinGecko market cap and volume.
  let state = { quote: null, market: null, cooldownUntil: 0 };
  let nextAttemptAt = 0;
  let restored = false;
  let inFlight = null;

  const age = item => (item ? now() - item.timestamp : Infinity);

  async function restore() {
    const redis = getRedis();
    if (!redis?.isOpen) return;
    try {
      const saved = JSON.parse(await redis.get(STATE_KEY) || 'null');
      restored = true;
      if (!saved || typeof saved !== 'object') return;
      // Another API process may have refreshed more recently than this one.
      for (const key of ['quote', 'market']) {
        if (saved[key] && pastTime(saved[key].timestamp, now()) && age(saved[key]) < age(state[key])) state[key] = saved[key];
      }
      if (!positive(state.quote?.price)) state.quote = null;
      const cooldown = finite(saved.cooldownUntil) ?? 0;
      state.cooldownUntil = Math.max(state.cooldownUntil, Math.min(cooldown, now() + MAX_COOLDOWN_MS));
    } catch (error) {
      log('[PRICE] Redis read error:', error);
    }
  }

  async function save() {
    const redis = getRedis();
    if (!redis?.isOpen) return;
    try {
      await redis.setEx(STATE_KEY, MAX_STALE_MS / 1000, JSON.stringify(state));
    } catch (error) {
      log('[PRICE] Redis write error:', error);
    }
  }

  async function getJson(url, { timeout, headers } = {}) {
    const response = await fetchImpl(url, { headers, signal: AbortSignal.timeout(timeout) });
    if (!response.ok) {
      const error = new Error(`HTTP ${response.status}`);
      error.retryAfter = response.headers?.get?.('retry-after');
      throw error;
    }
    return response.json();
  }

  async function fromCoinGecko() {
    const { url, headers } = coingeckoRequest(env);
    const { zcash } = await getJson(url, { timeout: 5000, headers });
    const price = positive(zcash?.usd);
    if (!price) throw new Error('CoinGecko returned no price');
    const timestamp = now();
    state.market = { marketCapUsd: finite(zcash.usd_market_cap), volume24hUsd: finite(zcash.usd_24h_vol), timestamp };
    return { source: 'coingecko', price, change24h: finite(zcash.usd_24h_change), sourceUpdatedAt: pastTime(zcash.last_updated_at * 1000, timestamp), timestamp };
  }

  async function fromCoinbase() {
    const base = 'https://api.exchange.coinbase.com/products/ZEC-USD';
    const [ticker, stats] = await Promise.all([
      getJson(`${base}/ticker`, { timeout: 4000 }),
      getJson(`${base}/stats`, { timeout: 4000 }).catch(() => null), // only adds the 24h change
    ]);
    const price = positive(ticker?.price);
    if (!price) throw new Error('Coinbase returned no price');
    const open = positive(stats?.open);
    const timestamp = now();
    return { source: 'coinbase', price, change24h: open ? (price / open - 1) * 100 : null, sourceUpdatedAt: pastTime(Date.parse(ticker.time), timestamp), timestamp };
  }

  async function fromKraken() {
    const body = await getJson('https://api.kraken.com/0/public/Trades?pair=ZECUSD&count=1', { timeout: 4000 });
    const trade = Object.values(body?.result || {}).find(Array.isArray)?.at(-1);
    const price = positive(trade?.[0]);
    if (!price) throw new Error('Kraken returned no price');
    const timestamp = now();
    return { source: 'kraken', price, change24h: null, sourceUpdatedAt: pastTime(Math.floor(trade[2] * 1000), timestamp), timestamp };
  }

  async function refresh() {
    await restore();
    if (age(state.quote) < REFRESH_MS) return;

    const sources = [];
    if (now() >= state.cooldownUntil) sources.push(['CoinGecko', fromCoinGecko]);
    sources.push(['Coinbase', fromCoinbase], ['Kraken', fromKraken]);

    for (const [name, load] of sources) {
      try {
        state.quote = await load();
        if (name === 'CoinGecko') state.cooldownUntil = 0;
        await save();
        return;
      } catch (error) {
        log(`[PRICE] ${name} unavailable:`, error);
        if (name === 'CoinGecko') {
          const wait = Math.max(MIN_COOLDOWN_MS, retryAfterMs(error.retryAfter, now()));
          state.cooldownUntil = now() + Math.min(wait, MAX_COOLDOWN_MS);
        }
      }
    }
    nextAttemptAt = now() + FAILURE_RETRY_MS;
    await save();
  }

  function refreshOnce() {
    inFlight ??= refresh().finally(() => { inFlight = null; });
    return inFlight;
  }

  function current() {
    if (age(state.quote) > MAX_STALE_MS) return null;
    const { source, price, change24h, sourceUpdatedAt, timestamp } = state.quote;
    const market = age(state.market) <= MAX_STALE_MS ? state.market : null;
    return {
      price,
      change24h,
      marketCapUsd: market?.marketCapUsd ?? null,
      volume24hUsd: market?.volume24hUsd ?? null,
      sourceUpdatedAt,
      timestamp,
      source,
      marketDataUpdatedAt: market?.timestamp ?? null,
    };
  }

  /** The current quote, or null when no source has answered within the last hour. */
  return async function getLivePrice() {
    if (!state.quote && !restored) await restore();
    if (age(state.quote) >= REFRESH_MS && now() >= nextAttemptAt) {
      const refreshing = refreshOnce();
      if (age(state.quote) > FRESH_MS) await refreshing;
    } else if (inFlight && age(state.quote) > FRESH_MS) {
      await inFlight;
    }
    return current();
  };
}

module.exports = { createLivePrice, STATE_KEY };
