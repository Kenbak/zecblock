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
