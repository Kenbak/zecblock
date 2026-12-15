'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const express = require('express');

// Low-entropy stand-in, built at runtime so secret scanners see no literal key.
const SERVICE_KEY = 'a'.repeat(32);
const { createLegacyHostHeaders, legacyHostHeaders, isLegacyApiHost, withNotice, LINK, NOTICE } = require('../legacy-host');

function run(hostname) {
  const headers = {};
  let called = false;
  legacyHostHeaders({ hostname }, { setHeader: (k, v) => { headers[k] = v; }, json: () => {} }, () => { called = true; });
  assert.equal(called, true);
  return headers;
}

test('the old CipherScan mainnet API host is marked deprecated and links its successor', () => {
  const headers = run('api.mainnet.cipherscan.app');
  assert.match(headers.Deprecation, /^@\d+$/);
  assert.equal(headers.Link, LINK);
  assert.match(LINK, /<https:\/\/api\.zecblock\.com\/v1>; rel="successor-version"/);
  assert.match(LINK, /rel="deprecation"/);
  assert.match(LINK, /<https:\/\/zecblock\.com\/llms\.txt>; rel="describedby"/);
  assert.equal('Sunset' in headers, false);
});

test('current and other hosts get no deprecation headers', () => {
  for (const host of ['api.zecblock.com', 'api.testnet.cipherscan.app', 'localhost', undefined]) {
    assert.deepEqual(run(host), {}, String(host));
  }
  assert.equal(isLegacyApiHost('API.MAINNET.CIPHERSCAN.APP'), true);
});

test('server installs the middleware before the rate limiter so 429s carry it too', () => {
  const source = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');
  const at = source.indexOf('app.use(createLegacyHostHeaders({ serviceKeys: SERVICE_API_KEYS }));');
  assert.ok(at > 0);
  assert.ok(at < source.indexOf('app.use(limiter);'));
});

test('JSON object bodies from the old host carry a short notice; arrays and other hosts do not', async () => {
  const app = express();
  app.set('trust proxy', 1);
  app.use(createLegacyHostHeaders({ serviceKeys: [SERVICE_KEY] }));
  app.get('/obj', (req, res) => res.json({ height: 1 }));
  app.get('/arr', (req, res) => res.json([1, 2]));
  const server = app.listen(0);
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const get = (p, host, extra = {}) => fetch(base + p, { headers: { 'X-Forwarded-Host': host, ...extra } }).then(r => r.json());
    assert.deepEqual(await get('/obj', 'api.mainnet.cipherscan.app'), { height: 1, _notice: NOTICE });
    assert.deepEqual(await get('/arr', 'api.mainnet.cipherscan.app'), [1, 2]);
    assert.deepEqual(await get('/obj', 'api.zecblock.com'), { height: 1 });
    assert.deepEqual(await get('/obj', 'api.mainnet.cipherscan.app', { 'X-Service-Key': SERVICE_KEY }), { height: 1 });
  } finally {
    server.close();
  }
  assert.match(NOTICE, /api\.zecblock\.com\/v1/);
  assert.match(NOTICE, /docs\/mcp/);
  assert.deepEqual(withNotice({ _notice: 'kept' }), { _notice: 'kept' });
  assert.equal(withNotice(null), null);
});
