// Captures response examples for the core public endpoints from the live
// mainnet API into v1/openapi-examples.json, trimmed for size. Re-run by hand
// when a response shape changes:  node v1/tools/capture-openapi-examples.js
const fs = require('node:fs');
const path = require('node:path');

const API = 'https://api.zecblock.com';
const TXID = '19872155009fcb5496c6db9120651943dcf0b43e6b7dde3e36ae2eee49812b79';
const ADDRESS = 't1VTjv7XF3hYqxQkxKmHHErvus3bDrbbkGg';
const TARGETS = [
  { key: 'GET /v1/blocks', url: '/v1/blocks?limit=2', params: {} },
  { key: 'GET /v1/blocks/:heightOrHash', url: '/v1/blocks/3000000', params: { heightOrHash: '3000000' } },
  { key: 'GET /v1/transactions/:txid', url: `/v1/transactions/${TXID}`, params: { txid: TXID } },
  { key: 'GET /v1/addresses/:address', url: `/v1/addresses/${ADDRESS}`, params: { address: ADDRESS } },
  { key: 'GET /v1/addresses/:address/activity', url: `/v1/addresses/${ADDRESS}/activity?from=2026-12-01&to=2026-12-24`, params: { address: ADDRESS } },
  { key: 'GET /v1/transactions', url: '/v1/transactions?limit=2', params: {} },
  { key: 'GET /v1/transactions/shielded', url: '/v1/transactions/shielded?flow_type=shield&limit=2', params: {} },
  { key: 'GET /v1/addresses/:address/utxos', url: `/v1/addresses/${ADDRESS}/utxos?limit=2`, params: { address: ADDRESS } },
  { key: 'GET /v1/mempool/waits', url: '/v1/mempool/waits?days=7', params: {} },
  { key: 'GET /v1/network/stats', url: '/v1/network/stats', params: {} },
  { key: 'GET /v1/network/fees', url: '/v1/network/fees', params: {} },
  { key: 'GET /v1/network/supply', url: '/v1/network/supply', params: {} },
  { key: 'GET /v1/network/halving', url: '/v1/network/halving', params: {} },
  { key: 'GET /v1/network/block-time', url: '/v1/network/block-time?period=6h', params: {} },
  { key: 'GET /v1/mining/hashrate-history', url: '/v1/mining/hashrate-history?period=7d', params: {} },
  { key: 'GET /v1/mining/pool-distribution', url: '/v1/mining/pool-distribution?period=7d', params: {} },
  { key: 'GET /v1/shielded-pools/activity', url: '/v1/shielded-pools/activity?period=7d', params: {} },
  { key: 'GET /v1/shielded-pools/history', url: '/v1/shielded-pools/history?period=7d&format=zatoshi', params: {} },
  { key: 'GET /v1/shielded-pools/flows', url: '/v1/shielded-pools/flows?period=7d', params: {} },
  { key: 'GET /v1/mempool', url: '/v1/mempool', params: {} },
  { key: 'GET /v1/shielded-pools/overview', url: '/v1/shielded-pools/overview', params: {} },
];

// Keep examples readable: at most two items per array, long hex shortened.
function trim(value) {
  if (Array.isArray(value)) return value.slice(0, 2).map(item => trim(item));
  if (value && typeof value === 'object') {
    // coinbase_hex is shortened: its full value trips the secret scanner's
    // "Coinbase access token" rule (the exchange, not the block reward).
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k,
      k === 'coinbase_hex' && typeof v === 'string' ? `${v.slice(0, 12)}…` : trim(v)]));
  }
  if (typeof value === 'string' && value.length > 200) return `${value.slice(0, 64)}…`;
  return value;
}

async function main() {
  const out = {};
  for (const { key, url, params } of TARGETS) {
    const res = await fetch(API + url, { redirect: 'error', signal: AbortSignal.timeout(30000) });
    if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
    const body = await res.json();
    if (body.meta?.network !== 'mainnet' || !Number.isFinite(Date.parse(body.meta.generatedAt)) || !Object.hasOwn(body, 'data')) {
      throw new Error(`${url}: expected a dated mainnet response`);
    }
    out[key] = { params, url, response: trim({ data: body.data, meta: body.meta }) };
  }
  fs.writeFileSync(path.join(__dirname, '..', 'openapi-examples.json'), JSON.stringify(out, null, 2) + '\n');
}

module.exports = { TARGETS };
if (require.main === module) main().catch(error => { console.error(error); process.exit(1); });
