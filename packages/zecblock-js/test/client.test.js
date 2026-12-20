import test from 'node:test';
import assert from 'node:assert/strict';
import { createClient, zatToZec, ZecBlockError, BASE_URLS } from '../index.js';

function fakeFetch(responses) {
  const calls = [];
  const fn = async url => {
    calls.push(String(url));
    const { status = 200, body, headers = {} } = responses.shift();
    return { ok: status < 400, status, json: async () => body, headers: { get: name => headers[name.toLowerCase()] ?? null } };
  };
  return { fn, calls };
}

test('builds keyless v1 URLs for each helper', async () => {
  const { fn, calls } = fakeFetch(Array.from({ length: 4 }, () => ({ body: { data: {}, meta: {} } })));
  const zb = createClient({ fetch: fn });
  await zb.blocks({ limit: 5 });
  await zb.block(3000000);
  await zb.address('t1VTjv7XF3hYqxQkxKmHHErvus3bDrbbkGg');
  await zb.pools();
  assert.deepEqual(calls, [
    `${BASE_URLS.mainnet}/blocks?limit=5`,
    `${BASE_URLS.mainnet}/blocks/3000000`,
    `${BASE_URLS.mainnet}/addresses/t1VTjv7XF3hYqxQkxKmHHErvus3bDrbbkGg`,
    `${BASE_URLS.mainnet}/shielded-pools/overview`,
  ]);
});

test('testnet base URL and pagination follow meta.page.nextCursor', async () => {
  const { fn, calls } = fakeFetch([
    { body: { data: [1, 2], meta: { page: { nextCursor: 'abc' } } } },
    { body: { data: [3], meta: { page: { nextCursor: null } } } },
  ]);
  const zb = createClient({ network: 'testnet', fetch: fn });
  const items = [];
  for await (const item of zb.paginate('/blocks', { limit: 2 })) items.push(item);
  assert.deepEqual(items, [1, 2, 3]);
  assert.equal(calls[1], `${BASE_URLS.testnet}/blocks?limit=2&cursor=abc`);
});

test('errors carry the problem document and Retry-After', async () => {
  const { fn } = fakeFetch([{ status: 429, body: { title: 'Too many requests' }, headers: { 'retry-after': '7' } }]);
  const error = await createClient({ fetch: fn }).mempool().catch(e => e);
  assert.ok(error instanceof ZecBlockError);
  assert.equal(error.status, 429);
  assert.equal(error.retryAfter, 7);
});

test('zatToZec is exact', () => {
  assert.equal(zatToZec('100000000'), '1');
  assert.equal(zatToZec('300495000'), '3.00495');
  assert.equal(zatToZec('1'), '0.00000001');
  assert.equal(zatToZec(-150000000), '-1.5');
});
