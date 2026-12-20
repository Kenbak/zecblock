'use strict';

// What an agent or developer gets at the bare API roots (`/` and `/v1`):
// where the docs are and a first request to try, instead of a 404.

const SITE = { mainnet: 'https://zecblock.com', testnet: 'https://testnet.zecblock.com' };
const API = { mainnet: 'https://api.zecblock.com', testnet: 'https://api.testnet.zecblock.com' };

function apiIndex(network) {
  const net = network === 'testnet' ? 'testnet' : 'mainnet';
  const api = `${API[net]}/v1`;
  return {
    name: 'ZecBlock Zcash API',
    network: net,
    baseUrl: api,
    authentication: 'None for public reads: no API key and no account.',
    docs: `${SITE.mainnet}/docs`,
    docsMarkdown: `${SITE.mainnet}/docs.md`,
    openapi: `${SITE.mainnet}/openapi-v1.json`,
    mcp: net === 'mainnet' ? `${api}/mcp` : null,
    examples: [`${api}/blocks?limit=5`, `${api}/blocks/3000000`, `${api}/mempool`],
  };
}

const INDEX_LINK = [
  '<https://zecblock.com/docs>; rel="service-doc"; type="text/html"',
  '<https://zecblock.com/openapi-v1.json>; rel="service-desc"; type="application/json"',
  '<https://zecblock.com/llms.txt>; rel="describedby"; type="text/plain"',
].join(', ');

function setIndexHeaders(res) {
  res.set('Link', INDEX_LINK);
  res.set('Cache-Control', 'public, max-age=300');
}

module.exports = { apiIndex, setIndexHeaders, INDEX_LINK };
