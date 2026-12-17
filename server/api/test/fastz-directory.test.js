const test = require('node:test');
const assert = require('node:assert/strict');
const { parseDirectory, fetchDirectory, createFastzDirectory } = require('../../lib/fastz-directory');
const { operatorsFor, publicSnapshot, createWalletServerMonitor } = require('../../lib/wallet-servers');
const { ForkMonitor, MAINNET_NODES } = require('../fork-monitor');

const entry = (id, kind, extra = {}) => ({ id, kind, host: `${id}.fastz.cash`, port: 443, label: id.toUpperCase(), status: 'operational', ...extra });
const document = (endpoints, extra = {}) => ({ schema: 'fastz-status/1', network: { chain: 'main' }, endpoints, ...extra });
const VALID = document([
  entry('rpc', 'global', { label: 'Global', members: ['lon'] }),
  entry('lon', 'region', { label: 'London', lat: 51.51, lon: -0.13 }),
  entry('eu', 'area', { label: 'Europe' }),
  entry('tyo', 'region', { label: 'Tokyo', lat: 35.68, lon: 139.69 }),
]);
const fixedDirectory = (endpoints) => ({ endpoints: () => endpoints, current: async () => endpoints });

test('directory entries become registry endpoints, global then areas then regions', () => {
  assert.deepEqual(parseDirectory(VALID), [
    { id: 'fastz-rpc', host: 'rpc.fastz.cash', port: 443, scope: 'global', label: 'Global' },
    { id: 'fastz-eu', host: 'eu.fastz.cash', port: 443, scope: 'area', label: 'Europe' },
    { id: 'fastz-lon', host: 'lon.fastz.cash', port: 443, scope: 'region', label: 'London', lat: 51.51, lon: -0.13 },
    { id: 'fastz-tyo', host: 'tyo.fastz.cash', port: 443, scope: 'region', label: 'Tokyo', lat: 35.68, lon: 139.69 },
  ]);
});

test('the directory can only name fastz.cash servers on port 443', () => {
  const parsed = parseDirectory(document([
    ...VALID.endpoints,
    entry('evil', 'region', { host: 'evil.example.com' }),
    entry('alt', 'region', { host: 'alt.fastz.cash.example.com' }),
    entry('port', 'region', { port: 9067 }),
    entry('Bad', 'region', { host: 'Bad.fastz.cash' }),
    entry('nolabel', 'region', { label: '' }),
    entry('odd', 'pop'),
    entry('lon', 'region', { label: 'Duplicate' }),
    entry('far', 'region', { label: 'Out of range', lat: 123, lon: 0 }),
  ]));
  assert.deepEqual(parsed.map((e) => e.id), ['fastz-rpc', 'fastz-eu', 'fastz-lon', 'fastz-tyo', 'fastz-far']);
  // A region with an impossible position is kept as a name, but not plotted.
  assert.equal(parsed.find((e) => e.id === 'fastz-far').lat, undefined);
});

test('an unusable document is rejected rather than emptying the list', () => {
  assert.equal(parseDirectory(null), null);
  assert.equal(parseDirectory({ ...VALID, schema: 'fastz-status/2' }), null);
  assert.equal(parseDirectory({ ...VALID, network: { chain: 'test' } }), null);
  assert.equal(parseDirectory(document(VALID.endpoints.filter((e) => e.id !== 'rpc'))), null);
  assert.equal(parseDirectory(document(VALID.endpoints.filter((e) => e.kind !== 'region'))), null);
  assert.equal(parseDirectory(document(Array.from({ length: 65 }, (_, i) => entry(`r${i}`, 'region')))), null);
});

test('fetch is bounded, refuses redirects and validates the body', async () => {
  let seen;
  const ok = async (url, init) => { seen = { url, init }; return new Response(JSON.stringify(VALID)); };
  assert.equal((await fetchDirectory({ fetchImpl: ok })).length, 4);
  assert.equal(seen.url, 'https://status.fastz.cash/data/status.json');
  assert.equal(seen.init.redirect, 'error');
  assert.ok(seen.init.signal instanceof AbortSignal);
  await assert.rejects(fetchDirectory({ fetchImpl: async () => new Response('{}', { status: 503 }) }), /HTTP 503/);
  await assert.rejects(fetchDirectory({ fetchImpl: async () => new Response('{"schema":"x"}') }), /validation/);
  await assert.rejects(fetchDirectory({ fetchImpl: async () => new Response('x'.repeat(600 * 1024)) }), /byte limit/);
});

test('the reader keeps the last good list, retries later, and stays offline until started', async () => {
  let clock = 0;
  let calls = 0;
  let answer = () => parseDirectory(VALID);
  const directory = createFastzDirectory({ now: () => clock, refreshMs: 1000, retryMs: 100, fetchList: async () => { calls += 1; return answer(); } });
  assert.equal(directory.endpoints(), null);
  assert.equal(await directory.current(), null);
  assert.equal(calls, 0, 'nothing is fetched before start');

  await directory.start();
  assert.equal(directory.endpoints().length, 4);
  assert.equal(calls, 1);

  answer = () => { throw new Error('down'); };
  clock = 1000;
  directory.endpoints();
  await directory.refresh();
  assert.equal(calls, 2);
  assert.equal(directory.endpoints().length, 4, 'a failed read keeps the previous list');
  const after = calls;
  clock = 1050;
  directory.endpoints();
  assert.equal(calls, after, 'no retry before the retry delay');
});

test('wallet servers follow the live fastz.cash list and fall back to the bundled one', () => {
  const live = parseDirectory(VALID);
  const operators = operatorsFor('mainnet', { directory: fixedDirectory(live) });
  assert.deepEqual(operators.find((o) => o.id === 'fastz').endpoints, live);
  assert.ok(operators.find((o) => o.id === 'zecrocks').endpoints.length > 0, 'other operators are unchanged');
  const bundled = operatorsFor('mainnet', { directory: fixedDirectory(null) });
  assert.ok(bundled.find((o) => o.id === 'fastz').endpoints.length > live.length);
  const body = publicSnapshot(null, 'mainnet', { directory: fixedDirectory(live) });
  assert.deepEqual(body.operators[0].endpoints.map((e) => e.id), live.map((e) => e.id));
});

test('each wallet server check probes the list current at that moment', async () => {
  let list = parseDirectory(VALID);
  const directory = { endpoints: () => list, current: async () => list };
  const probed = [];
  let clock = 0;
  const monitor = createWalletServerMonitor({
    network: 'mainnet', directory, now: () => clock, refreshMs: 10, staleMs: 10,
    probe: async (endpoint) => { probed.push(endpoint.id); return { reachable: false, error: 'timeout' }; },
    readChain: async () => ({ tip: null, canonical: new Map() }),
  });
  await monitor.read();
  assert.ok(probed.includes('fastz-tyo'));
  list = list.filter((e) => e.id !== 'fastz-tyo');
  probed.length = 0;
  clock = 100;
  const snapshot = await monitor.read();
  assert.ok(!probed.includes('fastz-tyo'));
  assert.equal(snapshot.observations['fastz-tyo'], undefined);
});

test('the fork monitor adds and retires fastz.cash names with stable report identities', () => {
  let live = null;
  const closed = [];
  class Client { constructor(address) { this.address = address; } close() { closed.push(this.address); } }
  const monitor = new ForkMonitor({
    pool: null, grpc: { credentials: { createSsl: () => ({}), createInsecure: () => ({}) } }, CompactTxStreamer: Client,
    network: 'mainnet', directory: { endpoints: () => live, current: async () => live },
  });
  assert.deepEqual(monitor.nodes.map((n) => n.name), MAINNET_NODES.map((n) => n.name));
  monitor.started = true;
  monitor.nodes.forEach((node) => monitor._createClient(node));
  monitor.nodeStatus.get('fastz.cash SA').height = 1;

  live = parseDirectory(document([...VALID.endpoints, entry('sa', 'region', { label: 'São Paulo', lat: -23.55, lon: -46.63 })]));
  monitor._setNodes(monitor._nodeList());
  const names = monitor.nodes.map((n) => n.name);
  assert.deepEqual(names.filter((n) => n.startsWith('fastz.cash')), ['fastz.cash Global', 'fastz.cash EU', 'fastz.cash LON', 'fastz.cash TYO', 'fastz.cash SA']);
  assert.ok(names.includes('zec.rocks Global'));
  // A name still listed keeps its state; the label follows the operator.
  assert.equal(monitor.nodeStatus.get('fastz.cash SA').height, 1);
  assert.equal(monitor.nodeStatus.get('fastz.cash SA').name, 'fastz.cash São Paulo');
  assert.equal(monitor.nodeStatus.get('fastz.cash TYO').status, 'pending');
  assert.ok(monitor.clients.has('fastz.cash TYO'));
  // Retired names are dropped and their connections closed.
  assert.ok(!monitor.nodeStatus.has('fastz.cash USW'));
  assert.ok(!monitor.clients.has('fastz.cash USW'));
  assert.ok(closed.includes('usw.fastz.cash:443'));
  assert.equal(monitor.getStatus().length, monitor.nodes.length);
});
