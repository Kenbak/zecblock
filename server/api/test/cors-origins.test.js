'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { OWN_HTTP_ORIGINS, OWN_WS_ORIGINS, PARTNER_HTTP_ORIGINS, allowedHttpOrigins, allowedWebSocketOrigins } = require('../cors-origins');

test('HTTP CORS allows our domains and the Shielded Labs NSM page', () => {
  const origins = new Set(allowedHttpOrigins({}));
  for (const origin of ['https://zecblock.com', 'https://www.zecblock.com', 'https://cipherscan.app', 'https://nsm.shieldedlabs.net']) {
    assert.equal(origins.has(origin), true, origin);
  }
  assert.equal(origins.has('https://shieldedlabs.net'), false);
  assert.equal(origins.has('https://evil.example'), false);
});

test('CORS_ORIGINS adds trimmed extra origins and ignores empty entries', () => {
  const origins = allowedHttpOrigins({ CORS_ORIGINS: ' https://a.example, ,https://b.example ' });
  assert.deepEqual(origins.slice(-2), ['https://a.example', 'https://b.example']);
  assert.equal(origins.length, OWN_HTTP_ORIGINS.length + PARTNER_HTTP_ORIGINS.length + 2);
});

test('partner origins get HTTP CORS only, not WebSocket access', () => {
  const ws = new Set(allowedWebSocketOrigins({ CORS_ORIGINS: 'https://devnet.example' }));
  for (const origin of PARTNER_HTTP_ORIGINS) assert.equal(ws.has(origin), false, origin);
  const source = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');
  assert.match(source, /const allowedOrigins = allowedHttpOrigins\(\);/);
  assert.match(source, /const OWN_ORIGINS = allowedWebSocketOrigins\(\);/);
});

test('CORS_ORIGINS extras (own devnet frontends) may open WebSockets', () => {
  const ws = new Set(allowedWebSocketOrigins({ CORS_ORIGINS: 'https://bonsai-testnet.zecblock.com, https://pqnet.zecblock.com' }));
  for (const origin of ['https://bonsai-testnet.zecblock.com', 'https://pqnet.zecblock.com', 'https://zecblock.com']) {
    assert.equal(ws.has(origin), true, origin);
  }
  assert.equal(ws.has('https://evil.example'), false);
  assert.equal(allowedWebSocketOrigins({}).length, OWN_WS_ORIGINS.length);
});
