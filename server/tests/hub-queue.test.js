const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');

const {
  createHubQueueLookup,
  classifyHubResponse,
  nextFlushHeight,
  registryHubUrl,
  resolveHubUrl,
  txidToHubKey,
} = require('../api/lib/hub-queue');
const { injectDependencies } = require('../api/routes/transactions/_helpers');
const hubQueueRouter = require('../api/routes/transactions/tx-hub-queue');

const TXID = '00112233445566778899aabbccddeeff00112233445566778899aabbccddee10';
const HUB = 'https://hub.example';

const REGISTRY = [
  { id: 'shim-a', role: 'shim', network: 'mainnet', hostname: 'shim-a.example', hubId: 'hub-2' },
  { id: 'shim-b', role: 'shim', network: 'mainnet', hostname: 'shim-b.example', hubId: 'hub-2' },
  { id: 'hub-1', role: 'hub', network: 'mainnet', hostname: 'hub-1.example', hubId: null },
  { id: 'hub-2', role: 'hub', network: 'mainnet', hostname: 'Hub-2.Example', hubId: null },
  { id: 'hub-t', role: 'hub', network: 'testnet', hostname: 'hub-t.example', hubId: null },
];

test('registryHubUrl picks the hub the network\'s shims point at', () => {
  assert.equal(registryHubUrl(REGISTRY, 'mainnet'), 'https://hub-2.example');
  assert.equal(registryHubUrl(REGISTRY, 'testnet'), 'https://hub-t.example');
  assert.equal(registryHubUrl(REGISTRY.slice(0, 3), 'mainnet'), 'https://hub-1.example', 'only listed hub');
  assert.equal(registryHubUrl([], 'mainnet'), null);
  assert.equal(registryHubUrl([{ role: 'hub', network: 'mainnet', hostname: 'bad/host' }], 'mainnet'), null);
  assert.equal(registryHubUrl(null, 'mainnet'), null);
});

test('resolveHubUrl prefers the override, else the registry on mainnet only', () => {
  assert.equal(resolveHubUrl({ ZERO_INDEXER_HUB_URL: ' https://override.example ' }, REGISTRY), 'https://override.example');
  assert.equal(resolveHubUrl({ ZERO_INDEXER_HUB_URL: '' }, REGISTRY), 'https://hub-2.example');
  assert.equal(resolveHubUrl({ NETWORK: 'mainnet' }, REGISTRY), 'https://hub-2.example');
  assert.equal(resolveHubUrl({ NETWORK: 'testnet' }, REGISTRY), null);
  assert.equal(resolveHubUrl({ ZCASH_NETWORK: 'crosslink-testnet' }, REGISTRY), null);
});

test('the shipped registry yields an https hub for mainnet', () => {
  const url = resolveHubUrl({ NETWORK: 'mainnet' });
  assert.match(url, /^https:\/\/[a-z0-9.-]+$/);
});

test('the queried hub serves every registered mainnet shim', () => {
  // Only one hub is asked. If a shim points at another hub, its queued
  // transactions would read as not found: extend the lookup before adding it.
  const registry = require('../data/attestation-endpoints.json');
  const url = resolveHubUrl({ NETWORK: 'mainnet' }, registry);
  const hub = registry.find((e) => e.role === 'hub' && e.network === 'mainnet' && `https://${e.hostname}` === url);
  assert.ok(hub);
  const shims = registry.filter((e) => e.role === 'shim' && e.network === 'mainnet');
  assert.ok(shims.length > 0);
  for (const shim of shims) assert.equal(shim.hubId, hub.id, `${shim.id} points at another hub`);
});

function hubResponse(status, { height = null, body = '' } = {}) {
  const headers = new Headers({ 'content-type': 'application/octet-stream' });
  if (height !== null) headers.set('x-tx-height', String(height));
  return new Response(status === 404 || body.length === 0 ? (status === 404 ? 'not found' : null) : body, { status, headers });
}

function fakeHub(respond) {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url, body: Buffer.from(init.body) });
    return respond(calls.length);
  };
  return { calls, fetchImpl };
}

function clock(start = 1_000_000) {
  let t = start;
  return { now: () => t, advance: (ms) => { t += ms; } };
}

test('txidToHubKey reverses the display txid bytes', () => {
  const key = txidToHubKey(TXID);
  assert.equal(key.length, 32);
  assert.equal(key.toString('hex'), Buffer.from(TXID, 'hex').reverse().toString('hex'));
  assert.equal(key[0], 0x10);
});

test('nextFlushHeight is the next multiple of 60 above the tip', () => {
  assert.equal(nextFlushHeight(3_659_950), 3_660_000);
  assert.equal(nextFlushHeight(3_659_999), 3_660_000);
  assert.equal(nextFlushHeight(3_660_000), 3_660_060);
  assert.equal(nextFlushHeight(0), null);
  assert.equal(nextFlushHeight(null), null);
});

test('classifyHubResponse reads only the queued sentinel as queued', () => {
  assert.equal(classifyHubResponse(200, '0', 0), 'queued');
  assert.equal(classifyHubResponse(200, '0', 1), 'not_queued', 'mempool tx bytes');
  assert.equal(classifyHubResponse(200, '3660001', 1), 'not_queued', 'mined tx bytes');
  assert.equal(classifyHubResponse(200, null, 0), 'not_queued');
  assert.equal(classifyHubResponse(404, null, 0), 'not_queued');
  assert.equal(classifyHubResponse(429, null, 0), 'unavailable');
  assert.equal(classifyHubResponse(503, null, 0), 'unavailable');
});

test('lookup posts the reversed txid and recognises the sentinel', async () => {
  const hub = fakeHub(() => hubResponse(200, { height: 0 }));
  const lookup = createHubQueueLookup({ hubUrl: `${HUB}/`, fetchImpl: hub.fetchImpl });
  assert.equal(await lookup.lookup(TXID.toUpperCase()), 'queued');
  assert.equal(hub.calls.length, 1);
  assert.equal(hub.calls[0].url, `${HUB}/transaction`);
  assert.deepEqual(hub.calls[0].body, txidToHubKey(TXID));
});

test('lookup is disabled without a hub URL and rejects malformed txids', async () => {
  const hub = fakeHub(() => hubResponse(200, { height: 0 }));
  assert.equal(await createHubQueueLookup({ fetchImpl: hub.fetchImpl }).lookup(TXID), 'disabled');
  const lookup = createHubQueueLookup({ hubUrl: HUB, fetchImpl: hub.fetchImpl });
  assert.equal(await lookup.lookup('zz'), 'invalid');
  assert.equal(hub.calls.length, 0);
});

test('answers are cached per txid, and expire', async () => {
  const c = clock();
  const hub = fakeHub(() => hubResponse(200, { height: 0 }));
  const lookup = createHubQueueLookup({ hubUrl: HUB, fetchImpl: hub.fetchImpl, now: c.now, queuedTtlMs: 15_000 });
  await lookup.lookup(TXID);
  await lookup.lookup(TXID);
  assert.equal(hub.calls.length, 1);
  c.advance(15_001);
  await lookup.lookup(TXID);
  assert.equal(hub.calls.length, 2);
});

test('unavailable answers are not cached', async () => {
  const hub = fakeHub((n) => (n === 1 ? hubResponse(503) : hubResponse(404)));
  const lookup = createHubQueueLookup({ hubUrl: HUB, fetchImpl: hub.fetchImpl });
  assert.equal(await lookup.lookup(TXID), 'unavailable');
  assert.equal(await lookup.lookup(TXID), 'not_queued');
  assert.equal(hub.calls.length, 2);
});

test('concurrent lookups for one txid share a single hub request', async () => {
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  const hub = fakeHub(async () => { await gate; return hubResponse(200, { height: 0 }); });
  const lookup = createHubQueueLookup({ hubUrl: HUB, fetchImpl: hub.fetchImpl });
  const answers = Promise.all(Array.from({ length: 20 }, () => lookup.lookup(TXID)));
  release();
  assert.deepEqual(new Set(await answers), new Set(['queued']));
  assert.equal(hub.calls.length, 1);
});

test('the token bucket bounds hub requests across distinct txids', async () => {
  const c = clock();
  const hub = fakeHub(() => hubResponse(404));
  const lookup = createHubQueueLookup({
    hubUrl: HUB, fetchImpl: hub.fetchImpl, now: c.now, burst: 5, ratePerSecond: 1, maxInFlight: 100,
  });
  const txids = Array.from({ length: 50 }, (_, i) => i.toString(16).padStart(64, '0'));
  const answers = [];
  for (const txid of txids) answers.push(await lookup.lookup(txid));
  assert.equal(hub.calls.length, 5);
  assert.equal(answers.filter((a) => a === 'unavailable').length, 45);
  c.advance(2_000);
  await lookup.lookup('f'.repeat(64));
  await lookup.lookup('e'.repeat(64));
  await lookup.lookup('d'.repeat(64));
  assert.equal(hub.calls.length, 7, 'two tokens refilled in two seconds');
});

test('the in-flight cap refuses extra concurrent hub requests', async () => {
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  const hub = fakeHub(async () => { await gate; return hubResponse(404); });
  const lookup = createHubQueueLookup({ hubUrl: HUB, fetchImpl: hub.fetchImpl, maxInFlight: 2, burst: 100 });
  const answers = Promise.all(['1', '2', '3', '4'].map((d) => lookup.lookup(d.repeat(64))));
  release();
  assert.deepEqual(await answers, ['not_queued', 'not_queued', 'unavailable', 'unavailable']);
  assert.equal(hub.calls.length, 2);
});

test('a hub error or timeout reads as unavailable', async () => {
  const lookup = createHubQueueLookup({ hubUrl: HUB, fetchImpl: async () => { throw new Error('boom'); } });
  assert.equal(await lookup.lookup(TXID), 'unavailable');
  const slow = createHubQueueLookup({
    hubUrl: HUB,
    timeoutMs: 20,
    fetchImpl: (url, init) => new Promise((_, reject) => {
      init.signal.addEventListener('abort', () => reject(new Error('aborted')));
    }),
  });
  assert.equal(await slow.lookup(TXID), 'unavailable');
});

test('a 200 with transaction bytes is not reported as queued', async () => {
  const hub = fakeHub(() => hubResponse(200, { height: 0, body: 'x'.repeat(5000) }));
  const lookup = createHubQueueLookup({ hubUrl: HUB, fetchImpl: hub.fetchImpl });
  assert.equal(await lookup.lookup(TXID), 'not_queued');
});

async function startServer(hubQueue, chainTip) {
  const app = express();
  app.locals.hubQueue = hubQueue;
  app.locals.chainTip = chainTip;
  app.use(injectDependencies);
  app.use(hubQueueRouter);
  const server = await new Promise((resolve) => {
    const listening = app.listen(0, '127.0.0.1', () => resolve(listening));
  });
  return {
    baseUrl: `http://127.0.0.1:${server.address().port}`,
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

test('GET /api/hub/queue/:txid returns only the per-txid answer and the flush estimate', async (t) => {
  const answers = { [TXID]: 'queued' };
  const stub = { lookup: async (txid) => answers[txid.toLowerCase()] || 'not_queued' };
  const srv = await startServer(stub, { height: 3_659_950, hash: '' });
  t.after(srv.close);

  const queued = await fetch(`${srv.baseUrl}/api/hub/queue/${TXID}`);
  assert.equal(queued.status, 200);
  assert.deepEqual(await queued.json(), {
    success: true,
    enabled: true,
    queued: true,
    tipHeight: 3_659_950,
    nextFlushHeight: 3_660_000,
    flushIntervalBlocks: 60,
  });

  const other = await fetch(`${srv.baseUrl}/api/hub/queue/${'a'.repeat(64)}`);
  const body = await other.json();
  assert.equal(body.queued, false);
  assert.equal(body.nextFlushHeight, null);
  assert.deepEqual(Object.keys(body).sort(), ['enabled', 'flushIntervalBlocks', 'nextFlushHeight', 'queued', 'success', 'tipHeight']);

  const bad = await fetch(`${srv.baseUrl}/api/hub/queue/nothex`);
  assert.equal(bad.status, 400);
});

test('GET /api/hub/queue/:txid is 503 with Retry-After when the hub cannot be asked', async (t) => {
  const srv = await startServer({ lookup: async () => 'unavailable' }, { height: 100, hash: '' });
  t.after(srv.close);
  const res = await fetch(`${srv.baseUrl}/api/hub/queue/${TXID}`);
  assert.equal(res.status, 503);
  assert.equal(res.headers.get('retry-after'), '10');
});

test('GET /api/hub/queue/:txid reports disabled when no hub is configured', async (t) => {
  const srv = await startServer(createHubQueueLookup({}), { height: 100, hash: '' });
  t.after(srv.close);
  const body = await (await fetch(`${srv.baseUrl}/api/hub/queue/${TXID}`)).json();
  assert.equal(body.enabled, false);
  assert.equal(body.queued, false);
});
