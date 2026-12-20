'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { bonsaiSupply } = require('../api/lib/bonsai-supply');

function fakePool(values) {
  let calls = 0;
  return {
    get calls() { return calls; },
    async query(sql) {
      assert.match(sql, /script_type = 'pq_bonsai' AND spent = false/);
      const zat = values[Math.min(calls, values.length - 1)];
      calls += 1;
      if (zat instanceof Error) throw zat;
      return { rows: [{ zat, outputs: '3', addresses: '2' }] };
    },
  };
}

test('one figure per tip: every caller at the same block gets the same value', async () => {
  const pool = fakePool(['652015154', '603488251']);
  const [a, b] = await Promise.all([bonsaiSupply(pool, 100), bonsaiSupply(pool, 100)]);
  assert.deepEqual(a, { zat: '652015154', outputs: 3, addresses: 2, height: 100 });
  assert.deepEqual(b, a);
  assert.equal(pool.calls, 1);
  const next = await bonsaiSupply(pool, 101);
  assert.equal(next.zat, '603488251', 'a new block reads again');
  assert.equal(pool.calls, 2);
});

test('without a tip it is reused for 30 seconds; a failed read is not cached', async () => {
  const pool = fakePool([new Error('db down'), '5', '6']);
  await assert.rejects(bonsaiSupply(pool, null, 0));
  assert.equal((await bonsaiSupply(pool, null, 1_000)).zat, '5');
  assert.equal((await bonsaiSupply(pool, null, 20_000)).zat, '5');
  assert.equal((await bonsaiSupply(pool, null, 40_000)).zat, '6');
});

test('top Bonsai addresses: exact zatoshi strings, largest first, limited to ten', async () => {
  const { bonsaiTopAddresses, BONSAI_TOP_ADDRESS_LIMIT } = require('../api/lib/bonsai-supply');
  let seen;
  const pool = {
    async query(sql, params) {
      seen = { sql, params };
      return { rows: [
        { address: 'tu1big', zat: '14028966993', outputs: 1 },
        { address: 'tu1next', zat: '6026245419', outputs: 5 },
      ] };
    },
  };
  const rows = await bonsaiTopAddresses(pool);
  assert.equal(BONSAI_TOP_ADDRESS_LIMIT, 10);
  assert.deepEqual(seen.params, [10]);
  assert.match(seen.sql, /script_type = 'pq_bonsai' AND spent = false AND address IS NOT NULL/);
  assert.match(seen.sql, /ORDER BY SUM\(value\) DESC, address/);
  assert.deepEqual(rows, [
    { address: 'tu1big', balance: '14028966993', output_count: 1 },
    { address: 'tu1next', balance: '6026245419', output_count: 5 },
  ]);
});
