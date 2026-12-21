const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');

function load(file, dependencies, env = {}) {
  const exports = {};
  vm.runInNewContext(ts.transpileModule(fs.readFileSync(file, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true },
  }).outputText, { exports, AbortSignal, console, process: { env }, require(name) {
    if (name in dependencies) return dependencies[name];
    if (name === 'react/jsx-runtime') return require(name);
    throw new Error(`Unexpected dependency ${name}`);
  } });
  return exports;
}
// Shapes recorded from light.zcash.me/zns-mainnet and /zns-testnet on 2026-12-21 (snake_case on the wire).
const registration = { name: 'sacrebleu', address: 'u1full-public-resolution', txid: 'a'.repeat(64), height: 3500000, lastAction: 'claim', expiresAt: '1826081364' };
const initialData = { state: 'registered', registration, events: null };
const pricing = { annualUsd: 24, foreverUsd: 96 };
const container = ({ children }) => React.createElement('div', null, children);

test('frontend and API name reads use the published registry for each network and preserve independent overrides', async t => {
  const { ZNS_NETWORKS } = require('zcashname-sdk');
  const { loadV1Config } = require('../api/v1/config');
  const overrides = {
    ZNS_MAINNET_URL: 'https://mainnet-registry.example/rpc',
    ZNS_TESTNET_URL: 'https://testnet-registry.example/rpc',
  };

  for (const network of ['mainnet', 'testnet', 'crosslink-testnet']) {
    const registryNetwork = network === 'crosslink-testnet' ? 'testnet' : network;
    for (const env of [{}, overrides]) {
      await t.test(`${network}: ${env === overrides ? 'override' : 'published default'}`, async () => {
        const requests = [];
        const zns = load('lib/zns.ts', {
          './api-config': { NETWORK: network },
          './api-client': {},
          './zns-rpc': { callZnsRpc: async (...args) => { requests.push(args); return registration; } },
          './name-validation': load('lib/name-validation.ts', {}),
        }, env);
        const publishedDefault = 'https://light.zcash.me/zns-' + registryNetwork;
        assert.ok(ZNS_NETWORKS[registryNetwork].urls.includes(publishedDefault), 'the default registry is one the SDK publishes');
        const expectedUrl = env[`ZNS_${registryNetwork.toUpperCase()}_URL`] || publishedDefault;
        const signal = new AbortController().signal;

        assert.equal((await zns.resolveZnsName(registration.name, signal)).address, registration.address);
        assert.equal(requests[0][0], expectedUrl);
        assert.equal(requests[0][1], 'resolve');
        assert.equal(requests[0][2].query, registration.name);
        assert.equal(requests[0][3], signal, 'registry reads retain their caller deadline');
        assert.equal(zns.getZnsUrl(), expectedUrl, 'Crosslink names remain in the testnet namespace');
        assert.equal(zns.getClient, undefined, 'no background-syncing SDK client is constructed on the server');

        for (const networkKey of ['NEXT_PUBLIC_NETWORK', 'ZCASH_NETWORK', 'NETWORK']) {
          const config = loadV1Config({ ...env, [networkKey]: network });
          assert.equal(config.znsUrl, expectedUrl, `${networkKey} must select the same registry as SSR`);
          assert.equal(config.network, network, 'API network identity remains distinct from the shared registry');
        }
      });
    }
  }

  assert.equal(loadV1Config({}).znsUrl, 'https://light.zcash.me/zns-testnet', 'the existing unconfigured API default remains testnet');
  assert.equal(loadV1Config({ NEXT_PUBLIC_NETWORK: 'testnet', NETWORK: 'mainnet' }).znsUrl, 'https://light.zcash.me/zns-testnet', 'explicit frontend network retains precedence');
});

function client(react = React, refresh = {}) {
  return load('app/name/[name]/NameClient.tsx', {
    react,
    '@/lib/api-config': { getApiUrl: () => 'https://api.test' },
    '@/lib/api-client': { readApiData: response => response.json() },
    'next/link': ({ children, href }) => React.createElement('a', { href }, children),
    '@/components/ui/Card': { Card: container, CardHeader: container, CardBody: container },
    '@/components/ui/Badge': { Badge: container },
    '@/components/ui/HashLink': { HashLink: ({ value }) => React.createElement('span', null, value) },
    '@/components/CopyButton': { CopyButton: () => null },
    '@/lib/live-refresh': refresh,
  }).default;
}

test('server HTML contains registration details, full identifiers, expiry and current SDK action without browser APIs', () => {
  const html = renderToStaticMarkup(React.createElement(client(), { name: registration.name, initialData, pricing }));
  for (const text of ['Resolves to', registration.address, registration.txid, '>claim<', 'Last action', 'Expires', '2027-11-13 UTC', 'History is temporarily unavailable.']) assert.ok(html.includes(text), text);
  assert.ok(!html.includes('No events.'));
  assert.ok(!html.includes('Admin-registered'), 'SDK no longer supplies a custody field');
  assert.ok(!html.includes('FOR SALE'), 'the resolver exposes no listing terms');
  assert.ok(!html.includes('Name data is temporarily unavailable'));
});

test('history renders lowercase resolver actions and per-event expiry, with no price column', () => {
  const events = [
    { id: 434, name: 'zecsy', action: 'update', txid: 'b'.repeat(64), height: 3608262, actionIndex: 1, address: 'u1updated', expiresAt: 'none' },
    { id: 6, name: 'zecsy', action: 'release', txid: 'c'.repeat(64), height: 3600000, actionIndex: 0, address: 'u1released', expiresAt: 'none' },
    { id: 386, name: 'zecsy', action: 'claim', txid: 'd'.repeat(64), height: 3575887, actionIndex: 0, address: 'u1claimed', expiresAt: '1828915355' },
    { id: 999, name: 'zecsy', action: 'transfer', txid: 'e'.repeat(64), height: 3700000, actionIndex: 0, address: 'u1future', expiresAt: 'later' },
  ];
  const html = renderToStaticMarkup(React.createElement(client(), {
    name: 'zecsy', pricing, initialData: { state: 'registered', registration: { ...registration, name: 'zecsy', lastAction: 'update', expiresAt: 'none' }, events },
  }));
  assert.ok(html.includes('History (4)'));
  for (const text of ['>update<', '>release<', '>claim<', '>transfer<', 'No expiry', '2027-12-16 UTC', 'b'.repeat(64)]) assert.ok(html.includes(text), text);
  assert.ok(!html.includes('>Price<'), 'events carry no price');
  assert.ok(!html.includes('NaN'), 'an unknown expiry format is not rendered as a date');
});

test('available-name HTML shows the SDK pricing law in USD for the name length', () => {
  const { annualUsd, foreverUsd } = require('zcashname-sdk');
  for (const [name, annual, forever] of [['a', '$12,480', '$49,920'], ['abcde', '$188', '$752'], ['sacrebleu', '$24', '$96'], ['averylongname', '$18', '$72']]) {
    const html = renderToStaticMarkup(React.createElement(client(), {
      name, initialData: { state: 'available' }, pricing: { annualUsd: annualUsd(name), foreverUsd: foreverUsd(name) },
    }));
    assert.ok(html.includes(`${annual} per year`), `${name} annual`);
    assert.ok(html.includes(`${forever} once`), `${name} forever`);
    assert.ok(html.includes('AVAILABLE') && html.includes('ZEC equivalent at the time of payment'));
  }
});

test('blocked refresh preserves SSR data; successful release replaces it; unmounted requests cannot write state', async () => {
  const slots = []; let index = 0; let refresh; let cleanup; let response = 'blocked';
  const react = { ...React,
    useState(value) { const slot = index++; if (!(slot in slots)) slots[slot] = value; return [slots[slot], value => { slots[slot] = value; }]; },
    useEffect(fn) { cleanup = fn(); },
  };
  const Component = client(react, {
    startLiveRefresh(fn) { refresh = fn; return () => {}; },
    async fetchLiveResponse(url) {
      if (response === 'blocked') throw new Error('Blocked by robots.txt');
      return url.endsWith('/events') ? { events: [] } : { pricing: null };
    },
  });
  Component({ name: registration.name, initialData, pricing });
  await refresh();
  assert.equal(slots[0], initialData);
  assert.equal(slots[1], true);
  response = 'available';
  await refresh();
  assert.deepEqual({ ...slots[0] }, { state: 'available' }, 'availability is authoritative; the API publishes no pricing');
  assert.equal(slots[1], false);
  cleanup(); response = 'blocked'; await refresh();
  assert.equal(slots[1], false);
});

test('server resolution distinguishes unavailable service from available name and tolerates missing extras', async () => {
  let fail = false; let result = registration; const signals = [];
  const server = load('lib/name-server.ts', {
    react: { cache: fn => fn },
    'zcashname-sdk': require('zcashname-sdk'),
    './zns': {
      resolveZnsName: async (_, signal) => { signals.push(signal); if (fail) throw new Error('timeout'); return result; },
      getZnsNameEvents: async () => { throw new Error('timeout'); },
    },
  });
  const registered = await server.resolveName('sacrebleu');
  const seeded = await server.resolveNameExtras('sacrebleu', registered);
  assert.equal(seeded.registration, registration); assert.equal(seeded.events, null);
  result = null;
  const available = await server.resolveName('available');
  assert.equal(available.state, 'available');
  assert.deepEqual({ ...(await server.resolveNameExtras('available', available)) }, { state: 'available' });
  fail = true; assert.equal((await server.resolveName('sacrebleu')).state, 'error');
  assert.ok(signals.every(signal => signal instanceof AbortSignal));
});

test('name pricing follows the SDK pricing law, which matches the mint tiers', () => {
  const server = load('lib/name-server.ts', {
    react: { cache: fn => fn }, 'zcashname-sdk': require('zcashname-sdk'), './zns': {},
  });
  // zcashme/zns-mint mint/src/treasury/pricing.rs: ANNUAL_USD tiers, MINIMUM_USD 18, FOREVER_MULTIPLE 4.
  const tiers = [12480, 2720, 920, 472, 188, 112, 48, 32, 24];
  for (let length = 1; length <= 12; length += 1) {
    const annual = tiers[length - 1] ?? 18;
    assert.deepEqual({ ...server.namePricing('a'.repeat(length)) }, { annualUsd: annual, foreverUsd: annual * 4 }, `${length} chars`);
  }
});

test('ZNS transport normalizes current wire fields and rejects malformed registrations, never treating them as available', async () => {
  let raw = { name: 'sacrebleu', address: registration.address, txid: registration.txid, height: registration.height, last_action: 'claim', expires_at: 'none' };
  const zns = load('lib/zns.ts', {
    './api-config': { NETWORK: 'mainnet' },
    './api-client': {}, './zns-rpc': { callZnsRpc: async () => raw }, './name-validation': load('lib/name-validation.ts', {}),
  });
  const result = await zns.resolveZnsName('sacrebleu', AbortSignal.timeout(1000));
  assert.equal(result.lastAction, 'claim');
  assert.equal(result.expiresAt, 'none');
  raw = {}; await assert.rejects(zns.resolveZnsName('sacrebleu', AbortSignal.timeout(1000)), /Invalid ZNS/);
  raw = null; assert.equal(await zns.resolveZnsName('missing', AbortSignal.timeout(1000)), null);
});


test('HTTP name validator matches SDK syntax and rejects invalid names before streaming', async () => {
  const validator = load('lib/name-validation.ts', {});
  // 0.19 clients start downloading every name at construction; point that at a closed local port.
  const sdk = new (require('zcashname-sdk').ZNS)({ url: 'http://127.0.0.1:9' });
  for (const name of ['', 'a', 'sacrebleu', '123', 'A', 'a-b', 'a_b', 'a.zec', 'é', 'a'.repeat(62), 'a'.repeat(63), 'a'.repeat(64), '%', 'a/b']) {
    assert.equal(validator.isValidName(name), sdk.isValidName(name), name);
  }
  const NextResponse = class { constructor(body, options) { this.body = body; this.status = options.status; } static next() { return { status: 200 }; } };
  const exports = {};
  vm.runInNewContext(ts.transpileModule(fs.readFileSync('proxy.ts', 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText, { exports, process: { env: { NODE_ENV: 'development' } }, setInterval: () => {}, require(name) {
    if (name === 'next/server') return { NextResponse };
    if (name === './lib/name-validation') return validator;
    return {};
  } });
  for (const pathname of ['/name/invalid!', '/name/%ZZ', '/name/a/b', '/name/' + 'a'.repeat(64)]) {
    const response = await exports.proxy({ nextUrl: { pathname } });
    assert.equal(response.status, 404); assert.match(response.body, /<h1>Name not found/);
  }
  assert.equal((await exports.proxy({ nextUrl: { pathname: '/name/Sacrebleu' } })).status, 200);
  assert.equal((await exports.proxy({ nextUrl: { pathname: '/name/' + 'a'.repeat(63) } })).status, 200);
});
