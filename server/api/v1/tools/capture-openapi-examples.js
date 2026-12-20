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
  { key: 'GET /v1/mempool', url: '/v1/mempool', params: {} },
  { key: 'GET /v1/shielded-pools/overview', url: '/v1/shielded-pools/overview', params: {} },
];

// Keep examples readable: at most two items per array, long hex shortened.
function trim(value, depth = 0) {
  if (Array.isArray(value)) return value.slice(0, 2).map(item => trim(item, depth + 1));
  if (value && typeof value === 'object') {
    // coinbase_hex is shortened: its full value trips the secret scanner's
    // "Coinbase access token" rule (the exchange, not the block reward).
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k,
      k === 'coinbase_hex' && typeof v === 'string' ? `${v.slice(0, 12)}…` : trim(v, depth + 1)]));
  }
  if (typeof value === 'string' && value.length > 200) return `${value.slice(0, 64)}…`;
  return value;
}

async function main() {
  const out = {};
  for (const { key, url, params } of TARGETS) {
    const res = await fetch(API + url);
    if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
    const body = await res.json();
    out[key] = { params, url, response: trim({ data: body.data, meta: body.meta }) };
  }
  fs.writeFileSync(path.join(__dirname, '..', 'openapi-examples.json'), JSON.stringify(out, null, 2) + '\n');
}

main().catch(error => { console.error(error); process.exit(1); });
