const assert = require('node:assert/strict');
const { once } = require('node:events');
const test = require('node:test');
const express = require('express');
const createV1Router = require('../../v1');
const { buildAdapterHandler } = require('../../v1/lib/build-route');
const { MANIFEST } = require('../../v1/inventory/manifest');

// Exercise both HTTP layers with an unready mining index.
async function startApi(t) {
  const app = express();
  app.locals.pool = { query: async () => ({ rows: [{ ready: false }] }) };
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const base = `http://127.0.0.1:${server.address().port}`;
  const router = createV1Router({
    API_V1_ENABLED: 'true',
    API_V1_LAUNCHED: 'true',
    NEXT_PUBLIC_NETWORK: 'testnet',
    V1_INTERNAL_API_BASE_URL: base,
  });
  t.after(() => {
    router.__stopRateLimiters();
    return new Promise(resolve => server.close(resolve));
  });
  app.use('/v1', router);
  app.use(require('../../routes/transactions/tx-read'));
  app.use(require('../../routes/transactions/tx-detail'));
  app.use(require('../../routes/blocks'));
  app.use(require('../../routes/mining'));
  app.use(require('../../routes/transparent'));
  app.use(require('../../routes/network'));
  app.use(require('../../routes/pools'));
  app.use(require('../../routes/stats'));
  return async (path, status = 400) => {
    const res = await fetch(base + path);
    assert.equal(res.status, status);
    assert.match(res.headers.get('content-type'), /^application\/problem\+json/);
    const problem = await res.json();
    assert.equal(problem.status, status);
    if (status === 400) assert.equal(problem.title, 'Validation Error');
    return problem;
  };
}

test('calendar errors identify the public query parameter', async t => {
  const get = await startApi(t);
  for (const [path, field] of [
    ['shielded-pools/turnstile?', 'since'],
    ['network/price/at?', 'date'],
    ['stats/shielded-count?', 'since'],
    ['stats/shielded-daily?since=2026-01-01&', 'until'],
  ]) {
    const problem = await get(`/v1/${path}${field}=2026-02-31`);
    assert.ok(problem.detail.includes(field));
    assert.doesNotMatch(problem.detail, /2026-02-31/);
  }
});

test('transaction validation identifies the public path parameter', async t => {
  const get = await startApi(t);
  const problem = await get('/v1/transactions/abc');
  assert.equal(problem.detail, 'Invalid path parameters');
  assert.deepEqual(problem.errors, [{ field: 'txid', issue: 'Invalid transaction ID' }]);
});

test('generic schema issues include the allowed choices', async t => {
  const get = await startApi(t);
  const problem = await get('/v1/transactions/shielded-summary?type=untrusted');
  assert.equal(problem.detail, 'Invalid query parameters');
  assert.equal(problem.errors[0].field, 'type');
  assert.match(problem.errors[0].issue, /fully-shielded.*partial/);
  assert.doesNotMatch(problem.errors[0].issue, /untrusted/);
});

test('a rule about several parameters is reported without a field', async t => {
  const get = await startApi(t);
  const problem = await get('/v1/transparent/exposed?cursor=t1abc');
  assert.deepEqual(problem.errors, [{ issue: 'cursor pagination requires sort=address' }]);
});

test('block filters identify the invalid date and the first field of a reversed range', async t => {
  const get = await startApi(t);
  const height = await get('/v1/blocks?min_height=99999999999');
  assert.equal(height.errors[0].field, 'min_height');
  assert.match(height.errors[0].issue, /too large.*2,147,483,647/);
  const problem = await get('/v1/blocks?from=2026-13-45');
  assert.equal(problem.detail, 'Invalid block filters');
  assert.deepEqual(problem.errors, [{ field: 'from', issue: 'from is not a valid date' }]);
  const range = await get('/v1/blocks?min_size=300&max_size=200');
  assert.deepEqual(range.errors, [{ field: 'min_size', issue: 'min_size must not exceed max_size' }]);
});

test('mining software reports fixed issues without echoing submitted values', async t => {
  const get = await startApi(t);
  const problem = await get('/v1/mining/software?bucket=untrusted');
  assert.equal(problem.detail, 'Invalid mining software query');
  assert.deepEqual(problem.errors, [{ field: 'bucket', issue: 'bucket must be auto, day or week' }]);
  const unavailable = await get('/v1/mining/software', 503);
  assert.equal(unavailable.detail, 'Mining data temporarily unavailable');
  assert.ok(!Object.hasOwn(unavailable, 'errors'));
});

// Synthetic upstream responses exercise the adapter independently of the validators.
async function relay(status, details) {
  const entry = MANIFEST.find(route => route.v1.path === '/v1/transactions/broadcast');
  const body = { error: 'Request failed', code: 'malformed', details };
  const handler = buildAdapterHandler(entry, { dispatch: async () => ({ status, body }) });
  const res = {
    status(value) { assert.equal(value, status); },
    set() {},
    json(problem) { this.problem = problem; },
  };
  await handler({ originalUrl: entry.v1.path, headers: {} }, res);
  return res.problem;
}

test('only HTTP 400 relays validation details', async () => {
  for (const status of [401, 402, 403, 404, 409, 422, 429, 500, 502, 503, 504]) {
    const problem = await relay(status, [{ field: 'from', message: 'database relation internal_table missing' }]);
    assert.equal(problem.status, status);
    assert.equal(problem.detail, 'Request failed');
    assert.ok(!Object.hasOwn(problem, 'errors'), String(status));
    if (status >= 500) assert.doesNotMatch(JSON.stringify(problem), /internal_table/);
  }
});

test('malformed details are ignored and validation errors are bounded', async () => {
  const inherited = Object.create({ field: 'private', message: 'inherited' });
  const malformed = [null, 'text', {}, inherited, { field: 1, message: 'bad' }, { field: 'x', message: {} }];
  for (const details of [undefined, 'bad', {}, malformed]) {
    assert.ok(!Object.hasOwn(await relay(400, details), 'errors'));
  }
  const details = [
    ...malformed, { field: 'from', message: 'Invalid date', stack: 'private' },
    ...Array(25).fill({ field: 'a'.repeat(1000), message: 'b'.repeat(1000) }),
  ];
  const problem = await relay(400, details);
  assert.equal(problem.code, 'malformed');
  assert.equal(problem.errors.length, 20);
  assert.deepEqual(problem.errors[0], { field: 'from', issue: 'Invalid date' });
  assert.equal(problem.errors[1].field.length, 128);
  assert.equal(problem.errors[1].issue.length, 256);
});
