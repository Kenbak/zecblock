'use strict';

// The API's shared quote (CoinGecko, or an exchange when CoinGecko is
// unavailable), so the bot adds no upstream price requests of its own.
const DEFAULT_API = 'https://api.zecblock.com';
const SOURCES = new Set(['coingecko', 'coinbase', 'kraken']);
const MAX_AGE_MS = 5 * 60_000;

// A detection-time quote, never a historical price at the block timestamp.
// Failed or stale quotes omit USD; no daily-price or cached-price fallback.
async function fetchSpotPrice({ fetchImpl = globalThis.fetch, clock = () => new Date(), api = process.env.BOT_API_BASE || DEFAULT_API } = {}) {
  try {
    // Longer than the API's own worst case of trying every source.
    const response = await fetchImpl(`${api}/v1/network/price`, { signal: AbortSignal.timeout(15_000) });
    if (!response.ok) return { quote: null, unavailable: `http-${response.status}` };
    const { data } = await response.json();
    const fetchedAt = clock();
    if (!SOURCES.has(data?.source) || !Number.isFinite(data.price) || data.price <= 0 ||
        !Number.isSafeInteger(data.sourceUpdatedAt) || data.sourceUpdatedAt <= 0) {
      return { quote: null, unavailable: 'invalid-quote' };
    }
    const age = fetchedAt.getTime() - data.sourceUpdatedAt;
    if (!Number.isFinite(age) || age > MAX_AGE_MS || age < -60_000) {
      return { quote: null, unavailable: 'stale-or-future-quote' };
    }
    return { quote: { source: data.source, currency: 'usd', usd: data.price,
      basis: 'spot-at-detection', sourceUpdatedAt: new Date(data.sourceUpdatedAt).toISOString(),
      fetchedAt: fetchedAt.toISOString() }, unavailable: null };
  } catch (error) {
    return { quote: null, unavailable: ['TimeoutError', 'AbortError'].includes(error.name) ? 'timeout' : 'fetch-failed' };
  }
}

module.exports = { fetchSpotPrice };
