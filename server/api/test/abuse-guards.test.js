'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const express = require('express');
const { installAbuseGuards, applyServerTimeouts, createTrafficStats, renderPrometheus, MAX_ROUTES, writeTextfileAtomic, readGuardConfig, parseServiceKeyLimits, ipPrefix, serviceKeyId } = require('../abuse-guards');

const KEY = 'test-service-key-0123456789';

async function withApp(config, fn) {
  const app = express();
  app.set('trust proxy', 1);
  const warnings = [];
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  const guards = installAbuseGuards(app, {
    serviceKeys: [KEY],
    config: { maxInFlight: 1000, maxInFlightPerNetwork: 1000, serviceKeyLimits: {}, addressPerIpPerMinute: 1000, servicePerMinute: 1000, serviceAddressPerMinute: 1000, spikeLogPerMinute: 1e9, metricsTextfile: '', ...config },
    logger: { warn: (line) => warnings.push(line) },
    reject: (req, res, status, detail) => res.status(status).json({ error: detail }),
  });
  app.get('/slow', async (req, res) => { await gate; res.json({ ok: true }); });
  app.get(['/api/address/:a', '/v1/addresses/:a', '/api/info', '/health'], (req, res) => res.json({ ok: true }));
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const get = (p, headers = {}) => fetch(base + p, { headers: { 'X-Forwarded-For': '203.0.113.7', ...headers } });
  try {
    await fn({ base, get, guards, release, warnings });
  } finally {
    release();
    guards.stop();
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
}

test('address lookups are limited per outside IP; other routes and other IPs are not affected', async () => {
  await withApp({ addressPerIpPerMinute: 3 }, async ({ get }) => {
    for (let i = 0; i < 3; i += 1) assert.equal((await get('/v1/addresses/t1abc')).status, 200);
    const limited = await get('/api/address/t1abc');
    assert.equal(limited.status, 429);
    assert.match((await limited.json()).error, /Contact @zecblock on X \(https:\/\/x\.com\/zecblock\)/);
    assert.equal((await get('/api/info')).status, 200);
    assert.equal((await get('/v1/addresses/t1abc', { 'X-Forwarded-For': '198.51.100.9' })).status, 200);
  });
});

test('internal v1 adapter calls are never limited or counted', async () => {
  await withApp({ addressPerIpPerMinute: 1, serviceAddressPerMinute: 1 }, async ({ base, guards }) => {
    for (let i = 0; i < 5; i += 1) {
      const res = await fetch(`${base}/api/address/t1abc`, { headers: { 'X-Service-Key': KEY, 'X-CipherScan-Internal': 'v1-adapter' } });
      assert.equal(res.status, 200);
    }
    assert.equal(guards.stats.totals.requests, 0);
  });
});

test('the internal marker does not exempt a request that came through the proxy', async () => {
  await withApp({ serviceAddressPerMinute: 1 }, async ({ get }) => {
    const headers = { 'X-Service-Key': KEY, 'X-CipherScan-Internal': 'v1-adapter' };
    assert.equal((await get('/api/address/t1abc', headers)).status, 200);
    assert.equal((await get('/api/address/t1abc', headers)).status, 429);
  });
});

test('service keys get finite limits for all requests and for address lookups', async () => {
  await withApp({ servicePerMinute: 4, serviceAddressPerMinute: 2, addressPerIpPerMinute: 1 }, async ({ get }) => {
    const headers = { 'X-Service-Key': KEY };
    assert.equal((await get('/api/address/t1abc', headers)).status, 200);
    assert.equal((await get('/api/address/t1abc', headers)).status, 200);
    assert.equal((await get('/api/address/t1abc', headers)).status, 429);
    assert.equal((await get('/api/info', headers)).status, 200);
    assert.equal((await get('/api/info', headers)).status, 429);
  });
});

test('past the simultaneous-request cap the API answers 503 with Retry-After; health checks still pass', async () => {
  await withApp({ maxInFlight: 2 }, async ({ base, get, release, guards }) => {
    const slow = [fetch(`${base}/slow`), fetch(`${base}/slow`)];
    for (let i = 0; i < 50 && guards.inFlight() < 2; i += 1) await new Promise((r) => setTimeout(r, 10));
    assert.equal(guards.inFlight(), 2);
    const busy = await get('/api/info');
    assert.equal(busy.status, 503);
    assert.equal(busy.headers.get('retry-after'), '5');
    assert.equal((await get('/health')).status, 200);
    release();
    await Promise.all(slow);
    for (let i = 0; i < 50 && guards.inFlight() > 0; i += 1) await new Promise((r) => setTimeout(r, 10));
    assert.equal(guards.inFlight(), 0);
    assert.equal((await get('/api/info')).status, 200);
  });
});

test('traffic counters summarize networks without keeping or exporting any IP', () => {
  let now = Date.UTC(2026, 11, 7, 10, 0, 5);
  const stats = createTrafficStats({ now: () => now });
  for (let i = 0; i < 6; i += 1) stats.record({ status: 200, address: true, serviceKeyId: null, ip: '203.0.113.7' });
  stats.record({ status: 200, address: false, serviceKeyId: null, ip: '198.51.100.9' });
  stats.record({ status: 429, address: true, serviceKeyId: null, ip: '2001:db8:1:2::5' });
  stats.record({ status: 200, address: false, serviceKeyId: serviceKeyId(KEY), ip: '127.0.0.1' });
  now += 60 * 1000;
  const minute = stats.lastMinute();
  assert.equal(minute.requests, 9);
  assert.equal(minute.address, 7);
  assert.equal(minute.distinctPrefixes, 3);
  assert.equal(minute.topPrefixShare, 0.75);
  assert.deepEqual(minute.service, { [serviceKeyId(KEY)]: 1 });
  const text = renderPrometheus(stats, () => 3);
  assert.match(text, /^zecblock_api_requests_total 9$/m);
  assert.match(text, /^zecblock_api_rejected_total\{reason="rate_limited"\} 1$/m);
  assert.match(text, /^zecblock_api_in_flight 3$/m);
  assert.match(text, /^zecblock_api_last_minute_distinct_networks 3$/m);
  for (const fragment of ['203.0.113', '198.51.100', '2001:db8', KEY]) assert.equal(text.includes(fragment), false, fragment);
  assert.equal(JSON.stringify(minute).includes('203.0.113.7'), false);
  assert.equal(JSON.stringify(minute).includes('2001:db8:1:2::5'), false);
});

test('prefixes are /24 for IPv4 and /48 for IPv6, whatever the IPv6 spelling', () => {
  assert.equal(ipPrefix('203.0.113.7'), '203.0.113');
  assert.equal(ipPrefix('::ffff:203.0.113.7'), '203.0.113');
  assert.equal(ipPrefix('2001:db8:1:2::5'), '2001:0db8:0001');
  assert.equal(ipPrefix('2001:db8::1'), '2001:0db8:0000');
  assert.equal(ipPrefix('2001:0DB8:0000:0000::9'), '2001:0db8:0000');
  assert.equal(ipPrefix('not-an-ip'), 'unknown');
});

test('one client network cannot hold every slot; other networks and service keys still get through', async () => {
  await withApp({ maxInFlight: 10, maxInFlightPerNetwork: 2 }, async ({ base, get, release, guards }) => {
    const held = [0, 1].map(() => fetch(`${base}/slow`, { headers: { 'X-Forwarded-For': '203.0.113.7' } }));
    for (let i = 0; i < 50 && guards.inFlight() < 2; i += 1) await new Promise((r) => setTimeout(r, 10));
    assert.equal((await get('/api/info', { 'X-Forwarded-For': '203.0.113.99' })).status, 503);
    assert.equal((await get('/api/info', { 'X-Forwarded-For': '198.51.100.9' })).status, 200);
    assert.equal((await get('/api/info', { 'X-Forwarded-For': '203.0.113.99', 'X-Service-Key': KEY })).status, 200);
    release();
    await Promise.all(held);
    for (let i = 0; i < 50 && guards.inFlight() > 0; i += 1) await new Promise((r) => setTimeout(r, 10));
    assert.equal(guards.inFlightNetworks(), 0);
  });
});

test('per-key overrides replace the default service limits', async () => {
  const id = serviceKeyId(KEY);
  await withApp({ servicePerMinute: 1, serviceAddressPerMinute: 1, serviceKeyLimits: { [id]: { all: 3, address: 2 } } }, async ({ get }) => {
    const headers = { 'X-Service-Key': KEY };
    assert.equal((await get('/api/address/t1abc', headers)).status, 200);
    assert.equal((await get('/api/address/t1abc', headers)).status, 200);
    assert.equal((await get('/api/address/t1abc', headers)).status, 429);
    assert.equal((await get('/api/info', headers)).status, 429);
  });
  assert.deepEqual(parseServiceKeyLimits(`${id}:60000:12000, bad, abcdefgh:1:1`), { [id]: { all: 60000, address: 12000 } });
});

test('the HTTP server bounds slow request uploads', () => {
  const server = applyServerTimeouts(http.createServer(), {});
  assert.equal(server.headersTimeout, 15000);
  assert.equal(server.requestTimeout, 30000);
  assert.equal(server.timeout, 120000);
  assert.equal(applyServerTimeouts(http.createServer(), { API_REQUEST_TIMEOUT_MS: '45000' }).requestTimeout, 45000);
});

test('the metrics textfile is written atomically when configured', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'zb-guards-'));
  const file = path.join(dir, 'zecblock_api.prom');
  const stats = createTrafficStats();
  stats.record({ status: 200, address: false, serviceKeyId: null, ip: '203.0.113.7' });
  writeTextfileAtomic(file, renderPrometheus(stats, () => 0));
  assert.deepEqual(fs.readdirSync(dir), ['zecblock_api.prom']);
  assert.equal(fs.statSync(file).mode & 0o777, 0o644);
  assert.match(fs.readFileSync(file, 'utf8'), /zecblock_api_requests_total 1/);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('defaults sit well above measured normal traffic and are overridable', () => {
  const defaults = readGuardConfig({});
  assert.deepEqual(defaults, { maxInFlight: 400, maxInFlightPerNetwork: 48, addressPerIpPerMinute: 120, servicePerMinute: 30000, serviceAddressPerMinute: 6000, serviceKeyLimits: {}, spikeLogPerMinute: 2500, rejectionLogPerMinute: 200, logTopNetworks: false, metricsTextfile: '' });
  const custom = readGuardConfig({ API_MAX_IN_FLIGHT: '50', ADDRESS_RATE_LIMIT_MAX: 'x', API_METRICS_TEXTFILE: '/tmp/a.prom' });
  assert.equal(custom.maxInFlight, 50);
  assert.equal(custom.addressPerIpPerMinute, 120);
  assert.equal(custom.metricsTextfile, '/tmp/a.prom');
});

test('busy minutes name the top networks and their main User-Agent; the Prometheus file never does', () => {
  let now = Date.UTC(2026, 11, 7, 11, 4, 1);
  const stats = createTrafficStats({ now: () => now });
  for (let i = 0; i < 5; i += 1) stats.record({ status: 200, address: true, ip: `203.0.113.${i}`, userAgent: 'python-requests/2.32' });
  stats.record({ status: 200, address: true, ip: '203.0.113.9', userAgent: 'curl/8\u0000\nX' });
  stats.record({ status: 200, address: false, ip: '2001:db8:1:2::5', userAgent: 'Mozilla/5.0 '.repeat(20) });
  for (let i = 0; i < 20; i += 1) stats.record({ status: 200, address: false, ip: '198.51.100.7', userAgent: `agent-${i}` });
  now += 60 * 1000;
  const minute = stats.lastMinute();
  assert.deepEqual(minute.topNetworks.map((n) => n.network), ['198.51.100.0/24', '203.0.113.0/24', '2001:0db8:0001::/48']);
  assert.equal(minute.topNetworks[1].agent, 'python-requests/2.32');
  assert.equal(minute.topNetworks[2].agent.length, 80);
  assert.ok(minute.topNetworks.every((n) => !/\b203\.0\.113\.\d+\b(?!\/)/.test(n.network)));
  const text = renderPrometheus(stats, () => 0);
  for (const fragment of ['203.0.113', '198.51.100', '2001:0db8', 'python-requests', 'agent-']) assert.equal(text.includes(fragment), false, fragment);
});

test('a busy minute writes one journal line naming networks, not IPs', async () => {
  const lines = [];
  const app = express();
  const stats = createTrafficStats();
  const guards = installAbuseGuards(app, { serviceKeys: [], stats, config: { maxInFlight: 1000, maxInFlightPerNetwork: 1000, serviceKeyLimits: {}, addressPerIpPerMinute: 1000, servicePerMinute: 1000, serviceAddressPerMinute: 1000, spikeLogPerMinute: 1, logTopNetworks: true, metricsTextfile: '' }, logger: { warn: (l) => lines.push(l) }, reject: () => {} });
  guards.stop();
  assert.equal(typeof guards.logBusyMinute, 'function');
  const busy = { requests: 3222, address: 2810, distinctPrefixes: 195, topPrefixShare: 0.132, service: {}, topNetworks: [{ network: '203.0.113.0/24', requests: 425, agent: 'python-requests/2.32' }] };
  stats.lastMinute = () => busy;
  guards.logBusyMinute();
  guards.logBusyMinute();
  assert.equal(lines.length, 1);
  assert.match(lines[0], /top_networks=\[203\.0\.113\.0\/24 requests=425 rejected=0 agent="python-requests\/2\.32"\]/);
});

test('a quiet minute with many rejections is also named, with per-network rejection counts', () => {
  let now = Date.UTC(2026, 11, 7, 11, 46, 1);
  const stats = createTrafficStats({ now: () => now });
  for (let i = 0; i < 400; i += 1) stats.record({ status: i < 120 ? 200 : 429, address: true, ip: '198.51.100.7', userAgent: 'scraper/1.0' });
  for (let i = 0; i < 50; i += 1) stats.record({ status: 200, address: false, ip: `203.0.113.${i}`, userAgent: 'Mozilla/5.0' });
  now += 60 * 1000;
  const lines = [];
  const app = express();
  const guards = installAbuseGuards(app, { serviceKeys: [], stats, config: { maxInFlight: 1000, maxInFlightPerNetwork: 1000, serviceKeyLimits: {}, addressPerIpPerMinute: 1000, servicePerMinute: 1000, serviceAddressPerMinute: 1000, spikeLogPerMinute: 2500, rejectionLogPerMinute: 200, logTopNetworks: true, metricsTextfile: '' }, logger: { warn: (l) => lines.push(l) }, reject: () => {} });
  guards.stop();
  guards.logBusyMinute();
  assert.equal(lines.length, 1);
  assert.match(lines[0], /^\[traffic\] rejecting minute: requests=450 address=400 rejected=280 /);
  assert.ok(lines[0].includes('198.51.100.0/24 requests=400 rejected=280 agent="scraper/1.0"'));
  assert.equal(lines[0].includes('198.51.100.7'), false);
});

test('by default the [traffic] line has totals only and no User-Agent is kept', () => {
  let now = Date.UTC(2026, 11, 7, 12, 10, 1);
  const stats = createTrafficStats({ now: () => now, collectAgents: false });
  for (let i = 0; i < 400; i += 1) stats.record({ status: i < 120 ? 200 : 429, address: true, ip: '198.51.100.7', userAgent: 'scraper/1.0' });
  now += 60 * 1000;
  assert.equal(stats.lastMinute().topNetworks[0].agent, '(none)');
  const lines = [];
  const config = readGuardConfig({});
  assert.equal(config.logTopNetworks, false);
  const guards = installAbuseGuards(express(), { serviceKeys: [], stats, config, logger: { warn: (l) => lines.push(l) }, reject: () => {} });
  guards.stop();
  guards.logBusyMinute();
  assert.equal(lines.length, 1);
  assert.match(lines[0], /^\[traffic\] rejecting minute: requests=400 address=400 rejected=280 networks=1 /);
  for (const fragment of ['198.51.100', 'scraper', 'top_networks']) assert.equal(lines[0].includes(fragment), false, fragment);
  assert.equal(readGuardConfig({ API_LOG_TOP_NETWORKS: 'true' }).logTopNetworks, true);
});

test('route metrics use route patterns, never concrete addresses or hashes', async () => {
  await withApp({}, async ({ get, guards }) => {
    await get('/api/address/t1SecretAddressValue');
    await get('/v1/addresses/t1OtherAddress');
    await get('/api/info');
    await get('/no-such-route/abcdef0123456789');
    await new Promise((r) => setTimeout(r, 20));
    const text = renderPrometheus(guards.stats, () => 0);
    assert.match(text, /zecblock_api_route_requests_total\{route="\/api\/address\/:a",method="GET",class="2xx"\} 1/);
    assert.match(text, /zecblock_api_route_requests_total\{route="\/v1\/addresses\/:a",method="GET",class="2xx"\} 1/);
    assert.match(text, /zecblock_api_route_requests_total\{route="\/api\/info",method="GET",class="2xx"\} 1/);
    assert.match(text, /zecblock_api_route_requests_total\{route="unmatched",method="GET",class="4xx"\} 1/);
    assert.match(text, /zecblock_api_route_duration_seconds_count\{route="\/api\/info"\} 1/);
    assert.match(text, /zecblock_api_route_duration_seconds_bucket\{route="\/api\/info",le="\+Inf"\} 1/);
    assert.doesNotMatch(text, /SecretAddressValue|OtherAddress|abcdef0123456789/);
  });
});

test('rejected requests are grouped and distinct route patterns are capped', () => {
  const stats = createTrafficStats();
  stats.record({ status: 429, address: true, ip: '203.0.113.7', route: 'rejected', method: 'GET', seconds: 0.001 });
  for (let i = 0; i < MAX_ROUTES + 5; i += 1) stats.record({ status: 200, address: false, ip: '203.0.113.7', route: `/r${i}`, method: 'GET', seconds: 0.01 });
  assert.equal(stats.routes.size, MAX_ROUTES);
  assert.ok(stats.routes.has('other'));
  // "rejected" plus MAX_ROUTES - 2 patterns fit; the rest go to "other".
  assert.equal(stats.routes.get('other').count, (MAX_ROUTES + 5) - (MAX_ROUTES - 2));
  assert.ok(stats.routes.has('rejected'));
});
