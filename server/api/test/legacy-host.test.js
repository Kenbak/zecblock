'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { legacyHostHeaders, isLegacyApiHost, LINK } = require('../legacy-host');

function run(hostname) {
  const headers = {};
  let called = false;
  legacyHostHeaders({ hostname }, { setHeader: (k, v) => { headers[k] = v; } }, () => { called = true; });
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
  const at = source.indexOf('app.use(legacyHostHeaders);');
  assert.ok(at > 0);
  assert.ok(at < source.indexOf('app.use(limiter);'));
});
