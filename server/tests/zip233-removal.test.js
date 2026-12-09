'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { zip233Removal, nu8Height } = require('../api/lib/zip233-removal');

const info = (nu8, blocks = 4_718_800) => ({ blocks, upgrades: nu8 ? { '42e13092': { name: 'NU8', activationheight: nu8, status: 'active' } } : {} });

function fakePool({ column = true, row = { total_zat: '10000', missing: '0', transactions: '1' } } = {}) {
  const calls = [];
  return {
    calls,
    async query(sql, params) {
      calls.push(params);
      if (sql.includes('information_schema.columns')) return { rows: column ? [{ '?column?': 1 }] : [] };
      assert.match(sql, /b\.hash = t\.block_hash/, 'canonical blocks only');
      assert.match(sql, /t\.version >= 7/);
      return { rows: [row] };
    },
  };
}

test('nothing to show before NU8 activates', async () => {
  assert.equal(nu8Height(info(null)), null);
  assert.equal(nu8Height(info(5_000_000)), null, 'scheduled but not reached');
  const pool = fakePool();
  assert.equal(await zip233Removal(pool, info(null), 4_718_780), null);
  assert.equal(pool.calls.length, 0, 'no database work on mainnet before NU8');
});

test('sums exact zatoshis from NU8 through the indexed tip', async () => {
  const pool = fakePool();
  const r = await zip233Removal(pool, info(4_718_234), 4_718_780);
  assert.deepEqual(r, { fromHeight: 4_718_234, throughHeight: 4_718_780, totalZat: '10000', transactions: 1 });
  assert.deepEqual(pool.calls.at(-1), [4_718_234, 4_718_780]);
});

test('unknown, not zero, when any v7 transaction lacks an amount or the column is absent', async () => {
  let r = await zip233Removal(fakePool({ row: { total_zat: '10000', missing: '3', transactions: '1' } }), info(4_718_234), 4_718_780);
  assert.equal(r.totalZat, null);
  assert.equal(r.transactions, null);
  r = await zip233Removal(fakePool({ column: false }), info(4_718_234), 4_718_780);
  assert.equal(r.totalZat, null);
});

test('no v7 transactions yet reads as zero', async () => {
  const r = await zip233Removal(fakePool({ row: { total_zat: null, missing: '0', transactions: '0' } }), info(4_718_234), 4_718_300);
  assert.equal(r.totalZat, '0');
  assert.equal(r.transactions, 0);
});
