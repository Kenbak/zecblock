'use strict';

const { MANIFEST } = require('../inventory/manifest');

// All networks share the documentation index on the main site.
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

const LLMS_LINK = '<https://zecblock.com/llms.txt>; rel="describedby"; type="text/plain"';
const INDEX_LINKS = [
  '<https://zecblock.com/docs>; rel="service-doc"; type="text/html"',
  '<https://zecblock.com/openapi-v1.json>; rel="service-desc"; type="application/json"',
  LLMS_LINK,
];

function appendLinks(res, links) {
  // The deprecated host already supplies this link alongside its migration links.
  const existing = String(res.getHeader('Link') ?? '');
  const missing = existing ? links.filter(link => !existing.includes(link)) : links;
  if (missing.length) res.append('Link', missing.join(', '));
}

function agentDiscovery(req, res, next) {
  appendLinks(res, [LLMS_LINK]);
  next();
}

// Legacy handlers live in separate Express routers. Use the matched route
// pattern, never a concrete address, hash or query string.
const publicLegacyRoutes = new Set(MANIFEST
  .filter(entry => entry.classification === 'public' && entry.legacyPath)
  .map(entry => `${entry.method} ${entry.legacyPath}`));

function addLegacyAgentLink(req, res) {
  const method = req.method === 'HEAD' ? 'GET' : req.method;
  const paths = req.route.path;
  const isPublic = path => publicLegacyRoutes.has(`${method} ${path}`);
  if (Array.isArray(paths) ? paths.every(isPublic) : isPublic(paths)) appendLinks(res, [LLMS_LINK]);
}

function setIndexHeaders(res) {
  appendLinks(res, INDEX_LINKS);
  res.set('Cache-Control', 'public, max-age=300');
}

module.exports = { apiIndex, setIndexHeaders, agentDiscovery, addLegacyAgentLink, LLMS_LINK, INDEX_LINK: INDEX_LINKS.join(', ') };
