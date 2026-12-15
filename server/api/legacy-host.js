'use strict';

// api.mainnet.cipherscan.app still serves the same API as api.zecblock.com.
// Agents and scripts that find the old host never learn that /v1, the SQL
// dataset and the MCP server exist, and end up paging the legacy /api routes
// one record at a time under the keyless rate limit. Mark every response from
// the old host as deprecated (RFC 9745) and link the successor and the docs
// (RFC 8288). No Sunset is sent: no shutdown date has been decided.

const LEGACY_API_HOSTS = new Set(['api.mainnet.cipherscan.app']);

// 2026-12-15T00:00:00Z, when the old host was first marked deprecated.
const DEPRECATED_AT = 1797292800;

const LINK = [
  '<https://api.zecblock.com/v1>; rel="successor-version"',
  '<https://zecblock.com/docs/mcp>; rel="deprecation"; type="text/html"',
  '<https://zecblock.com/llms.txt>; rel="describedby"; type="text/plain"',
].join(', ');

function isLegacyApiHost(hostname) {
  return typeof hostname === 'string' && LEGACY_API_HOSTS.has(hostname.toLowerCase());
}

function legacyHostHeaders(req, res, next) {
  if (isLegacyApiHost(req.hostname)) {
    res.setHeader('Deprecation', `@${DEPRECATED_AT}`);
    res.setHeader('Link', LINK);
  }
  next();
}

module.exports = { legacyHostHeaders, isLegacyApiHost, DEPRECATED_AT, LINK };
