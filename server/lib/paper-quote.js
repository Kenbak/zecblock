'use strict';

// Do not use the API's cached quote. It tolerates clock skew and clamps timestamps.
function validateQuote(data, receivedAt) {
  const { usd, last_updated_at: seconds } = data?.zcash || {};
  const updated = seconds * 1000;
  if (!Number.isFinite(usd) || usd <= 0 || !Number.isSafeInteger(seconds) || seconds <= 0 ||
      !Number.isFinite(receivedAt) || updated > receivedAt || receivedAt - updated > 600000) {
    throw new Error('Invalid or stale CoinGecko quote');
  }
  return { source: 'coingecko', price: usd, updated: new Date(updated), received: new Date(receivedAt) };
}

async function fetchQuote({ now = Date.now, fetchImpl = fetch, env = process.env } = {}) {
  const pro = env.COINGECKO_PRO_API_KEY;
  const demo = env.COINGECKO_DEMO_API_KEY;
  const host = pro ? 'pro-api.coingecko.com' : 'api.coingecko.com';
  const headers = pro ? { 'x-cg-pro-api-key': pro } : demo ? { 'x-cg-demo-api-key': demo } : {};
  const url = `https://${host}/api/v3/simple/price?ids=zcash&vs_currencies=usd&include_last_updated_at=true`;
  const response = await fetchImpl(url, { headers, signal: AbortSignal.timeout(10000) });
  if (!response.ok) throw new Error('CoinGecko request failed');
  const data = await response.json();
  return validateQuote(data, now());
}

module.exports = { validateQuote, fetchQuote };
