// Pool pages exist only for allowlisted slugs on mainnet, and their Markdown
// versions (listed in llms.txt) must reach the llms-md rewrite.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');

function load(file, dependencies = {}, globals = {}) {
  const exports = {};
  vm.runInNewContext(ts.transpileModule(fs.readFileSync(file, 'utf8'), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX },
  }).outputText, { exports, atob, URL, Response, require: name => dependencies[name] ?? require(name), ...globals });
  return exports;
}

function proxyFor(network) {
  const { NextResponse } = require('next/server');
  return load('proxy.ts', {
    'next/server': { NextResponse },
    './lib/governance-request': {}, './lib/network': { getConfiguredNetwork: () => network },
    './lib/chart-catalog': { CHART_CATALOG: [] }, './lib/name-validation': {}, './lib/address-syntax': {},
    './lib/zcashmining': { QUALITY_SLUGS: { luxor: {}, '2miners-solo': {} } },
  }, { process: { env: { NODE_ENV: 'test' } }, setInterval: () => {} }).proxy;
}

const request = path => {
  const { NextRequest } = require('next/server');
  return new NextRequest(`https://zecblock.com${path}`, { headers: { host: 'zecblock.com', 'x-forwarded-for': '192.0.2.10' } });
};

test('known pool pages and their Markdown versions pass through on mainnet', async () => {
  const proxy = proxyFor('mainnet');
  for (const path of ['/mining/pool/luxor', '/mining/pool/2miners-solo', '/mining/pool/luxor.md']) {
    const response = await proxy(request(path));
    assert.equal(response.headers.get('x-middleware-next'), '1', path);
  }
});

test('unknown pools and non-mainnet pool pages are a real 404', async () => {
  for (const [network, path] of [['mainnet', '/mining/pool/nope'], ['testnet', '/mining/pool/luxor']]) {
    const response = await proxyFor(network)(request(path));
    assert.equal(response.status, 404, `${network} ${path}`);
    assert.equal(response.headers.get('X-Robots-Tag'), 'noindex, follow');
  }
});
