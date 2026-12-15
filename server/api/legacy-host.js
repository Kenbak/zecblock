'use strict';

const { isKnownServiceKey } = require('./service-auth');

// api.mainnet.cipherscan.app still serves the same API as api.zecblock.com.
// Agents and scripts that find the old host never learn that /v1, the SQL
// dataset and the MCP server exist, and end up paging the legacy /api routes
// one record at a time under the keyless rate limit. Mark every response from
// the old host as deprecated (RFC 9745) and link the successor and the docs
// (RFC 8288). No Sunset is sent: no shutdown date has been decided.
//
// Many agents fetch with `curl -sS` and read only the body, so JSON object
// bodies from the old host also get a short `_notice` field. Arrays and
// non-JSON bodies are left unchanged, and an existing `_notice` is kept.
// Our own services (valid X-Service-Key) get the headers but an unchanged body.

const LEGACY_API_HOSTS = new Set(['api.mainnet.cipherscan.app']);

// 2026-12-15T00:00:00Z, when the old host was first marked deprecated.
const DEPRECATED_AT = 1797292800;

const LINK = [
  '<https://api.zecblock.com/v1>; rel="successor-version"',
  '<https://zecblock.com/docs/mcp>; rel="deprecation"; type="text/html"',
  '<https://zecblock.com/llms.txt>; rel="describedby"; type="text/plain"',
].join(', ');

const NOTICE = 'This host is deprecated. Use https://api.zecblock.com/v1 (docs: https://zecblock.com/docs.md). '
  + 'For history and bulk analysis, use the keyless SQL dataset or MCP server: https://zecblock.com/docs/mcp.md';

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    && Object.getPrototypeOf(value) === Object.prototype;
}

function withNotice(body) {
  return isPlainObject(body) && !('_notice' in body) ? { ...body, _notice: NOTICE } : body;
}

function isLegacyApiHost(hostname) {
  return typeof hostname === 'string' && LEGACY_API_HOSTS.has(hostname.toLowerCase());
}

function createLegacyHostHeaders({ serviceKeys = [] } = {}) {
  return function legacyHostHeaders(req, res, next) {
    if (isLegacyApiHost(req.hostname)) {
      res.setHeader('Deprecation', `@${DEPRECATED_AT}`);
      res.setHeader('Link', LINK);
      if (!isKnownServiceKey(req.headers?.['x-service-key'], serviceKeys)) {
        const json = res.json.bind(res);
        res.json = body => json(withNotice(body));
      }
    }
    next();
  };
}

const legacyHostHeaders = createLegacyHostHeaders();

module.exports = { createLegacyHostHeaders, legacyHostHeaders, isLegacyApiHost, withNotice, DEPRECATED_AT, LINK, NOTICE };
