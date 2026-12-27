'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const { once } = require('node:events');
const createV1Router = require('../../v1');
const { createRequestObservability } = require('../../request-observability');
const { legacyHostHeaders } = require('../../legacy-host');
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

async function serve(t) {
  const app = express();
  app.set('trust proxy', 1);
  app.use(createRequestObservability());
  app.use(legacyHostHeaders);
  const router = createV1Router({
    API_V1_ENABLED: 'true', API_V1_LAUNCHED: 'true', NEXT_PUBLIC_NETWORK: 'mainnet',
    V1_INTERNAL_API_BASE_URL: 'http://127.0.0.1:9', V1_INTERNAL_SERVICE_KEY: '',
  });
  app.use('/v1', router);
  app.get('/api/block/:heightOrHash', (req, res) => res.json({ height: 42 }));
  app.get(['/api/network/attestations', '/api/network/attestations/:id'], (req, res) => res.json({}));
  app.get('/api/seo/tx/:txid', (req, res) => res.json({}));
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => { router.__stopRateLimiters(); server.closeAllConnections(); server.close(); });
  return (path, init) => fetch(`http://127.0.0.1:${server.address().port}${path}`, init);
}

test('GET /v1 retains the complete discovery index and cache policy', async t => {
  const request = await serve(t);
  const res = await request('/v1');
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('link'), INDEX_LINK);
  assert.equal(res.headers.get('cache-control'), 'public, max-age=300');
  const body = await res.json();
  assert.equal(body.data.baseUrl, 'https://api.zecblock.com/v1');
  assert.ok(body.meta.requestId);
});

test('direct public requests discover agent docs without inheriting the index cache policy', async t => {
  const request = await serve(t);
  for (const [path, status] of [
    ['/v1/openapi.json', 200], ['/v1/ask', 200], ['/v1/mcp', 405], ['/v1/blocks?unknown=1', 400],
    ['/api/block/42', 200], ['/api/network/attestations/example', 200],
  ]) {
    const res = await request(path);
    assert.equal(res.status, status, path);
    assert.equal(res.headers.get('link'), '<https://zecblock.com/llms.txt>; rel="describedby"; type="text/plain"', path);
    assert.notEqual(res.headers.get('cache-control'), 'public, max-age=300', path);
    await res.text();
  }
  assert.equal((await request('/api/seo/tx/example', { method: 'HEAD' })).headers.get('link'), null);
});

test('MCP clients receive the discovery header on a successful JSON-RPC request', async t => {
  const request = await serve(t);
  const res = await request('/v1/mcp', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping' }),
  });
  assert.equal(res.status, 200);
  assert.deepEqual((await res.json()).result, {});
  assert.equal(res.headers.get('link'), '<https://zecblock.com/llms.txt>; rel="describedby"; type="text/plain"');
  assert.equal(res.headers.get('cache-control'), 'no-store');
});

test('the deprecated host keeps migration links and advertises llms.txt only once', async t => {
  const request = await serve(t);
  for (const path of ['/v1', '/v1/ask', '/api/block/42']) {
    const res = await request(path, { method: 'HEAD', headers: { 'X-Forwarded-Host': 'api.mainnet.cipherscan.app' } });
    assert.equal(res.status, 200, path);
    const link = res.headers.get('link');
    assert.match(link, /rel="successor-version"/);
    assert.match(link, /rel="deprecation"/);
    assert.equal(link.match(/llms\.txt/g)?.length, 1, path);
    if (path === '/v1') assert.match(link, /rel="service-doc"/);
  }
});
