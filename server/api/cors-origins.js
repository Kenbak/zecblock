'use strict';

// Browser origins allowed to read the HTTP API with CORS.
//
// HTTP CORS and WebSocket upgrades use separate lists. Neither affects rate
// limiting (only a service key bypasses the limiter).
//
// CORS_ORIGINS is for this deployment's own extra frontends (for example a
// devnet explorer on its own host). Those origins get HTTP CORS and WebSocket
// access. Third-party pages belong in PARTNER_HTTP_ORIGINS, never in
// CORS_ORIGINS, so they stay HTTP-only.

const OWN_HTTP_ORIGINS = [
  'https://testnet.cipherscan.app',
  'https://testnet.zecblock.com',
  'https://cipherscan.app',
  'https://zecblock.com',
  'https://www.zecblock.com',
  'https://crosslink.cipherscan.app',
  'https://crosslink.zecblock.com',
  'http://localhost:3000',
  'http://localhost:3001',
];

// Our own frontends allowed to open WebSockets (live blocks and mempool).
const OWN_WS_ORIGINS = [
  'https://cipherscan.app',
  'https://zecblock.com',
  'https://www.zecblock.com',
  'https://www.cipherscan.app',
  'https://testnet.cipherscan.app',
  'https://testnet.zecblock.com',
  'https://crosslink.cipherscan.app',
  'https://crosslink.zecblock.com',
  'http://localhost:3000',
  'http://localhost:3001',
];

// Third-party pages that read public chain data from visitors' browsers.
// They receive normal per-IP rate limits and no WebSocket access.
const PARTNER_HTTP_ORIGINS = [
  'https://nsm.shieldedlabs.net', // Shielded Labs NSM balance page (reads /v1/network/accounting)
];

function parseExtraOrigins(value) {
  return (value || '').split(',').map((origin) => origin.trim()).filter(Boolean);
}

function allowedHttpOrigins(env = process.env) {
  return [...OWN_HTTP_ORIGINS, ...PARTNER_HTTP_ORIGINS, ...parseExtraOrigins(env.CORS_ORIGINS)];
}

function allowedWebSocketOrigins(env = process.env) {
  return [...OWN_WS_ORIGINS, ...parseExtraOrigins(env.CORS_ORIGINS)];
}

module.exports = {
  OWN_HTTP_ORIGINS,
  OWN_WS_ORIGINS,
  PARTNER_HTTP_ORIGINS,
  allowedHttpOrigins,
  allowedWebSocketOrigins,
};
