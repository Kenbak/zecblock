'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const createV1Router = require('../../v1');
const { apiIndex, INDEX_LINK } = require('../../v1/lib/discovery');

test('api index names the base URL, keyless access, docs and OpenAPI', () => {
  const index = apiIndex('mainnet');
  assert.equal(index.baseUrl, 'https://api.zecblock.com/v1');
  assert.match(index.authentication, /no API key/);
  assert.equal(index.openapi, 'https://zecblock.com/openapi-v1.json');
  assert.equal(index.mcp, 'https://api.zecblock.com/v1/mcp');
  assert.ok(index.examples.every(url => url.startsWith('https://api.zecblock.com/v1/')));
  const testnet = apiIndex('testnet');
  assert.equal(testnet.baseUrl, 'https://api.testnet.zecblock.com/v1');
  assert.equal(testnet.mcp, null);
  assert.match(INDEX_LINK, /rel="service-desc"/);
});

test('GET /v1 returns the index in the v1 envelope instead of a 404', async () => {
  const app = express();
  app.use('/v1', createV1Router({ API_V1_ENABLED: 'true', API_V1_LAUNCHED: 'true', NEXT_PUBLIC_NETWORK: 'mainnet', V1_INTERNAL_API_BASE_URL: 'http://127.0.0.1:9', V1_INTERNAL_SERVICE_KEY: '' }));
  const server = app.listen(0);
  try {
    const { port } = server.address();
    const res = await fetch(`http://127.0.0.1:${port}/v1`);
    assert.equal(res.status, 200);
    assert.match(res.headers.get('link'), /openapi-v1\.json/);
    const body = await res.json();
    assert.equal(body.data.baseUrl, 'https://api.zecblock.com/v1');
    assert.ok(body.meta.requestId);
  } finally {
    server.close();
  }
});
