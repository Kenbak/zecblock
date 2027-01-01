'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const { registerNetworkReadinessRoutes } = require('../api/routes/network-readiness');
const { periodPayload, PERIOD_SQL, accountingPeriodSql } = require('../api/lib/accounting-period');
const { accountingHistorySql, historyPoints } = require('../api/lib/accounting-history');
const info = { chain: 'test', blocks: 4465027, bestblockhash: 'tip', upgrades: {
  'blossom': { name: 'Blossom', activationheight: 584000 },
  '77190ad9': { name: 'NU7', activationheight: 4465026, status: 'active' },
} };
const totals = { blocks: 2, feeBlocks: 2, receiptBlocks: 2, missingBlocks: 0, nsmSamples: 2,
  feesPaidZat: '6', feesToNsmZat: '2', minerFeeAllocationZat: '4', firstHeight: 4465026, lastHeight: 4465027 };
const row = { totals, selected: totals, bucket_seconds: '300', points: [],
  baseline: { height: 4465025, hash: 'baseline', balance: '9007199254740993' },
  tip: { height: 4465027, hash: 'tip', balance: '9007199254740995' } };
async function withRoute({ clock, chainInfo = info, result = row, canonical = true, allocationsAvailable = false } = {}, fn) {
  const queries = []; const rpc = [];
  let arrived;
  const app = express(); const router = express.Router();
  app.locals.pool = { query: async (sql, params) => {
    if (sql.includes('to_regclass')) return { rows: [{ available: allocationsAvailable }] };
    queries.push({ sql, params }); return { rows: [typeof result === 'function' ? await result(sql) : result] }; } };
  app.locals.callZebraRPC = async (method, params) => { rpc.push({method, params});
    if (method === 'getblockchaininfo') {
      arrived?.resolve();
      return { ...chainInfo };
    }
    const matches = typeof canonical === 'function' ? canonical(params[0]) : canonical;
    if (!matches) return 'replacement';
    return params[0] === 4465025 ? 'baseline' : 'tip';
  };
  registerNetworkReadinessRoutes(router, clock); app.use(router);
  const server = await new Promise(resolve => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
  const base = `http://127.0.0.1:${server.address().port}`;
  async function beginRead(period) {
    arrived = Promise.withResolvers();
    const waiting = history(base, period);
    await Promise.race([arrived.promise, waiting]);
    await flush();
    return { waiting };
  }
  try { await fn(base, queries, rpc, beginRead); }
  finally { await new Promise(resolve => server.close(resolve)); }
}
test('period mode exposes exact values, full activation bounds and separate reserve growth', async () => {
  await withRoute({}, async (base, queries, rpc) => {
    for (const period of ['1d', '7d', '30d', 'all']) {
      const response = await fetch(`${base}/api/network/accounting/history?period=${period}`);
      assert.equal(response.status, 200);
      const data = await response.json();
      assert.equal(data.period, period); assert.equal(data.totals.feesToNsmZat, '2');
      assert.equal(data.totals.receiptBlocks, 2); assert.equal(data.selected.receiptBlocks, 2);
      assert.equal(data.reserve.growthSinceNu7Zat, '2'); assert.equal(data.reserve.baselineZat, '9007199254740993');
    }
    assert.equal(queries.length, 4);
    assert.deepEqual(queries[3].params, [4465027, 4465026, 'test', null]);
    assert.ok(queries[0].params[3] >= Math.floor(Date.now()/1000)-86402);
    assert.equal(rpc.filter(r => r.method === 'getblockhash').length, 8);
  });
});
test('period uses historical allocations only when the independent cache exists', async () => {
  for (const allocationsAvailable of [false, true]) await withRoute({ allocationsAvailable }, async (base, queries) => {
    const response = await fetch(`${base}/api/network/accounting/history?period=all`);
    assert.equal(response.status, 200);
    assert.equal(queries[0].sql.includes('LEFT JOIN public.block_subsidy_allocations'), allocationsAvailable);
  });
});
test('ambiguous pagination/period combinations and unknown periods are rejected before querying', async () => {
  await withRoute({}, async (base, queries) => {
    for (const query of ['period=30', 'period=1d&limit=120', 'period=all&before=4465027', 'period=all&period=1d']) {
      assert.equal((await fetch(`${base}/api/network/accounting/history?${query}`)).status, 400);
    }
    assert.equal(queries.length, 0);
  });
});
test('preactivation and unscheduled networks never serve NU7 aggregates', async () => {
  for (const chainInfo of [{...info, blocks:4465025}, {...info, upgrades:{}}]) {
    await withRoute({chainInfo}, async (base, queries) => {
      assert.equal((await fetch(`${base}/api/network/accounting/history?period=all`)).status, 503);
      assert.equal(queries.length, 0);
    });
  }
});
test('cache hits coalesce database reads but revalidate canonical anchors', async () => {
  await withRoute({}, async (base, queries, rpc) => {
    await Promise.all(Array.from({length:5}, () => fetch(`${base}/api/network/accounting/history?period=all`)));
    assert.equal(queries.length, 1);
    assert.equal(rpc.filter(r => r.method === 'getblockhash').length, 10);
  });
  let matches = true;
  await withRoute({canonical:() => matches}, async (base, queries) => {
    assert.equal((await fetch(`${base}/api/network/accounting/history?period=all`)).status, 200);
    matches = false;
    assert.equal((await fetch(`${base}/api/network/accounting/history?period=all`)).status, 503);
    assert.equal(queries.length, 2, 'retry once after a cached anchor changes');
  });
});
const history = (base, period = '1d') => fetch(`${base}/api/network/accounting/history?period=${period}`,
  { signal: AbortSignal.timeout(5000) });
const flush = () => new Promise(resolve => setImmediate(resolve));
function fakeClock() {
  let time = Date.UTC(2026, 11, 1);
  const timers = new Map();
  return {
    now: () => time, timers,
    setTimer(fn, delay) {
      const timer = { unref() { this.unrefed = true; } };
      timers.set(timer, { at: time + delay, fn });
      return timer;
    },
    clearTimer: timer => timers.delete(timer),
    async advance(ms) {
      time += ms;
      for (const [timer, { at, fn }] of timers) {
        if (at > time) continue;
        assert.ok(timer.unrefed);
        timers.delete(timer);
        fn();
      }
      await flush();
    },
  };
}

test('a new block reuses the canonical snapshot and preserves the measured index lag', async () => {
  const clock = fakeClock();
  const chainInfo = { ...info, blocks: info.blocks + 1 };
  await withRoute({ clock, chainInfo }, async (base, queries, rpc) => {
    const first = await (await history(base)).json();
    await clock.advance(30000);
    chainInfo.blocks++;
    chainInfo.bestblockhash = 'next';
    const response = await history(base);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    assert.equal(queries.length, 1);
    assert.deepEqual(await response.json(), first);
    assert.equal(first.nodeHeight - first.indexedHeight, 1);
    assert.equal(rpc.filter(r => r.method === 'getblockhash').length, 4);
  });
});

test('a change in chain or activation height starts a new period snapshot', async () => {
  const chainInfo = { ...info, upgrades: { ...info.upgrades } };
  await withRoute({ chainInfo }, async (base, queries) => {
    await history(base);
    chainInfo.upgrades['77190ad9'] = { ...info.upgrades['77190ad9'], activationheight: info.blocks };
    await history(base);
    chainInfo.chain = 'main';
    chainInfo.upgrades.blossom = { name: 'Blossom', activationheight: 653600 };
    await history(base);
    assert.deepEqual(queries.map(q => q.params.slice(1, 3)), [
      [4465026, 'test'], [4465027, 'test'], [4465027, 'main'],
    ]);
  });
});

test('stale requests share one refresh and wait for it only past 120 seconds', async () => {
  const clock = fakeClock();
  const gate = Promise.withResolvers();
  let loads = 0;
  const result = () => ++loads === 1 ? row : gate.promise;
  await withRoute({ clock, result }, async (base, queries, rpc, beginRead) => {
    const first = await (await history(base)).json();
    await clock.advance(30001);
    const reads = await Promise.all([history(base), history(base)]);
    for (const response of reads) assert.deepEqual(await response.json(), first);
    assert.equal(loads, 2);
    assert.equal(queries[1].params[3] - queries[0].params[3], 30);
    await clock.advance(90000);
    const { waiting } = await beginRead();
    assert.equal(loads, 2);
    gate.resolve({ ...row, bucket_seconds: '600' });
    const latest = await (await waiting).json();
    assert.equal(latest.bucketSeconds, 600);
    assert.equal(loads, 2);
  });
});

test('an expired period loads immediately ahead of its queued refresh', async () => {
  const clock = fakeClock(), gate = Promise.withResolvers();
  let loads = 0;
  await withRoute({ clock, result: () => ++loads === 3 ? gate.promise : row }, async (base, queries, rpc, beginRead) => {
    await history(base);
    await history(base, 'all');
    await clock.advance(45000);
    await clock.advance(75001);
    const { waiting } = await beginRead('all');
    const beforeRelease = loads;
    gate.resolve(row);
    assert.equal((await waiting).status, 200);
    await flush();
    assert.equal(beforeRelease, 4);
    assert.equal(loads, 4);
  });
});

test('a lower node tip reloads history without requesting heights above it', async () => {
  const chainInfo = { ...info };
  let fail = false;
  const canonical = height => {
    if (height > chainInfo.blocks || fail) throw new Error('RPC unavailable');
    return true;
  };
  const result = () => ({ ...row, tip: { ...row.tip, height: chainInfo.blocks } });
  await withRoute({ chainInfo, canonical, result }, async (base, queries, rpc) => {
    await history(base);
    chainInfo.blocks--;
    rpc.length = 0;
    const response = await history(base);
    assert.equal(response.status, 200);
    assert.equal((await response.json()).indexedHeight, chainInfo.blocks);
    assert.deepEqual(rpc.filter(r => r.params).map(r => r.params[0]), [chainInfo.blocks, row.baseline.height]);
    fail = true;
    assert.equal((await history(base)).status, 503);
    assert.equal(queries.length, 2);
  });
});

for (const replaced of [true, false]) test(replaced
  ? 'waiting requests use a newer snapshot after entry replacement'
  : 'waiting requests report reconciliation for changed refresh anchors', async () => {
  const clock = fakeClock(), gate = Promise.withResolvers(), chainInfo = { ...info };
  let loads = 0;
  const result = () => ++loads === 2 ? gate.promise : row;
  await withRoute({ clock, chainInfo, result }, async (base, queries, rpc, beginRead) => {
    await history(base);
    await clock.advance(45000);
    await clock.advance(75001);
    const { waiting } = await beginRead();
    if (replaced) {
      chainInfo.upgrades = { ...info.upgrades, '77190ad9': { name: 'NU7', activationheight: info.blocks } };
      await history(base);
      chainInfo.upgrades = info.upgrades;
      await history(base);
    }
    gate.resolve({ ...row, tip: { ...row.tip, hash: 'previous' } });
    const response = await waiting;
    assert.equal(response.status, replaced ? 200 : 503);
    const data = await response.json();
    if (replaced) assert.equal(Date.parse(data.observedAt), clock.now());
    else assert.equal(data.error, 'Indexed history is reconciling with the node');
    assert.equal(loads, replaced ? 4 : 2);
  });
});

test('read refreshes pause for 15 seconds after a failed attempt finishes', async () => {
  const clock = fakeClock(), gate = Promise.withResolvers();
  let loads = 0;
  await withRoute({ clock, result: () => ++loads === 2 ? gate.promise : row }, async base => {
    await history(base);
    await clock.advance(45000);
    await clock.advance(20000);
    gate.reject(new Error('unavailable'));
    await flush();
    await clock.advance(14999);
    assert.equal((await history(base)).status, 200);
    assert.equal(loads, 2);
    await clock.advance(1);
    await history(base);
    assert.equal(loads, 3);
  });
});

test('retry a replaced tip once and discard a refresh started before the replacement', async () => {
  const clock = fakeClock();
  const gate = Promise.withResolvers();
  let loads = 0;
  const replacement = { ...row, tip: { ...row.tip, hash: 'replacement', balance: '9007199254740996' } };
  const result = () => [row, gate.promise, replacement][loads++];
  await withRoute({ clock, result, canonical: height => height === row.baseline.height || loads < 2 }, async base => {
    assert.equal((await history(base)).status, 200);
    await clock.advance(45000);
    assert.equal(loads, 2);
    assert.equal((await (await history(base)).json()).reserve.growthSinceNu7Zat, '3');
    gate.resolve({ ...replacement, bucket_seconds: '600' });
    await flush();
    assert.equal((await (await history(base)).json()).bucketSeconds, 300);
    assert.equal(loads, 3);
  });
});

test('failed refresh retains the snapshot for 120 seconds and foreground errors are retried', async () => {
  const clock = fakeClock();
  let fail = false;
  const result = () => { if (fail) throw new Error('unavailable'); return row; };
  await withRoute({ clock, result }, async (base, queries) => {
    const first = await (await history(base)).json();
    fail = true;
    await clock.advance(45000);
    assert.equal(queries.length, 2);
    await clock.advance(75000);
    assert.deepEqual(await (await history(base)).json(), first);
    await clock.advance(1);
    assert.equal((await history(base)).status, 503);
    fail = false;
    assert.equal((await history(base)).status, 200);
  });
});

test('period timers serialize refreshes, sample current node height and stop after ten idle minutes', async () => {
  const clock = fakeClock();
  const chainInfo = { ...info };
  const gate = Promise.withResolvers();
  let loads = 0;
  await withRoute({ clock, chainInfo, result: () => ++loads === 3 ? gate.promise : row }, async (base, queries) => {
    await history(base);
    await history(base, 'all');
    chainInfo.blocks++;
    await clock.advance(45000);
    assert.equal(loads, 3);
    gate.resolve(row);
    await flush();
    assert.equal(loads, 4);
    assert.equal(queries[2].params[0], chainInfo.blocks);
    assert.equal(queries[2].params[3] - queries[0].params[3], 45);
    const data = await (await history(base)).json();
    assert.equal(data.nodeHeight, chainInfo.blocks);
    assert.equal(Date.parse(data.observedAt), clock.now());
    for (let n = 0; n < 14; n++) await clock.advance(45000);
    assert.equal(loads, 29);
    assert.equal(clock.timers.size, 0);
  });
});

test('a missing ZIP 233 lookup triggers a refresh after 15 seconds', async () => {
  const clock = fakeClock();
  const chainInfo = { ...info, upgrades: { ...info.upgrades, nu8: { name: 'NU8', activationheight: info.blocks } } };
  let attempts = 0;
  const result = sql => {
    if (sql.includes('information_schema') && ++attempts === 1) throw new Error('unavailable');
    return sql.includes('sum(t.zip233_amount)') ? { missing: 0, total_zat: '3', transactions: 1 } : row;
  };
  await withRoute({ clock, chainInfo, result }, async base => {
    assert.equal((await (await history(base)).json()).zip233, undefined);
    await clock.advance(14999);
    await history(base);
    assert.equal(attempts, 1);
    await clock.advance(1);
    await history(base);
    await flush();
    assert.equal((await (await history(base)).json()).zip233.totalZat, '3');
    assert.equal(attempts, 2);
  });
});

test('missing baseline/end observations never become zero or inferred fee totals', () => {
  for (const change of [{baseline:null}, {tip:{...row.tip,balance:null}}]) {
    const data = periodPayload({...row,...change}, 'all', {}, info, 'now');
    assert.equal(data.reserve.growthSinceNu7Zat, null);
  }
  assert.match(PERIOD_SQL, /floor\(paid\*3\/5\)/);
  assert.match(PERIOD_SQL, /a\.height=b\.height AND a\.hash=b\.hash AND a\.chain=\$3/);
});

// Run against a temporary PostgreSQL schema to exercise real numeric/window
// semantics, per-block rounding, missing fees and orphan observation exclusion.
test('PostgreSQL buckets retain exact rounding, selected boundaries, gaps and canonical reserve samples',
  {skip: !process.env.TEST_ACCOUNTING_DATABASE_URL}, async () => {
    const { Client } = require('pg'); const client = new Client({connectionString:process.env.TEST_ACCOUNTING_DATABASE_URL});
    await client.connect();
    try {
      await client.query(`BEGIN;
        CREATE TEMP TABLE blocks(height bigint,hash text,timestamp bigint,transaction_count int,size int);
        CREATE TEMP TABLE transactions(txid text,block_height bigint,block_hash text,is_coinbase boolean,fee bigint,
          total_output bigint,value_balance_sapling bigint,value_balance_orchard bigint,value_balance_ironwood bigint,
          version int DEFAULT 6,sapling_spend_count int DEFAULT 0,sapling_output_count int DEFAULT 0,
          orchard_actions int DEFAULT 0,ironwood_actions int DEFAULT 0);
        CREATE TEMP TABLE node_accounting_observations(height bigint,hash text,chain text,nsm_balance_zat bigint,subsidy jsonb,
          observed_at timestamptz,circulating_supply_zat bigint,pool_balances_zat jsonb);
        CREATE TEMP TABLE block_subsidy_allocations(height bigint,hash text,chain text,founders_zat bigint,
          funding_streams_zat bigint,miner_zat bigint,source text);
        INSERT INTO blocks(height,hash,timestamp,transaction_count) VALUES(99,'base',599,1),(100,'a',600,2),(101,'b',610,2),(102,'c',920,1);
        INSERT INTO transactions(txid,block_height,block_hash,is_coinbase,fee,total_output,value_balance_sapling,value_balance_orchard,value_balance_ironwood) VALUES('ca',100,'a',true,0,100,0,0,0),('ta',100,'a',false,3,0,0,0,0),
          ('cb',101,'b',true,0,100,0,0,0),('tb',101,'b',false,3,0,0,0,0),('cc',102,'c',true,0,100,0,0,0);
        INSERT INTO node_accounting_observations(height,hash,chain,nsm_balance_zat,subsidy) VALUES(99,'base','test',9007199254740993,'{"founders":0,"fundingstreamstotal":0}'),
          (100,'a','test',9007199254740994,'{"founders":0,"fundingstreamstotal":0}'),
          (101,'b','test',9007199254740995,'{"founders":0,"fundingstreamstotal":0}'),
          (102,'orphan','test',1,'{"founders":0,"fundingstreamstotal":0}');`);
      let result = (await client.query(PERIOD_SQL, [102,100,'test',null])).rows[0];
      assert.equal(result.totals.feesPaidZat,'6'); assert.equal(result.totals.feesToNsmZat,'2');
      assert.equal(result.points[0].minerReceiptsZat,'200');
      assert.equal(result.points[0].nsmBalanceZat,'9007199254740995');
      assert.equal(result.points[0].nsmSampleHeight,101);
      assert.equal(result.points[0].nsmSampleHash,'b');
      assert.equal(result.points[0].nsmSampleTimestamp,610);
      assert.equal(result.points[1].nsmBalanceZat,null); assert.equal(result.tip.balance,null);
      for (const key of ['nsmSampleHeight','nsmSampleHash','nsmSampleTimestamp']) assert.equal(result.points[1][key],null);
      // A missed bucket-end observation does not erase an earlier real sample.
      // The exact latest reserve and selected-period boundaries remain strict.
      await client.query("UPDATE node_accounting_observations SET nsm_balance_zat=NULL WHERE hash='b'");
      const lastRecorded = (await client.query(PERIOD_SQL, [102,100,'test',null])).rows[0];
      assert.equal(lastRecorded.points[0].nsmBalanceZat,'9007199254740994');
      assert.equal(lastRecorded.points[0].nsmSampleHeight,100);
      assert.equal(lastRecorded.points[0].nsmSampleHash,'a');
      assert.equal(lastRecorded.points[0].nsmSampleTimestamp,600);
      assert.equal(lastRecorded.tip.balance,null);
      const bounded = (await client.query(PERIOD_SQL, [102,100,'test',605])).rows[0];
      assert.equal(bounded.points[0].nsmBalanceZat,null, 'never carry a sample from before the selected period');
      for (const key of ['nsmSampleHeight','nsmSampleHash','nsmSampleTimestamp']) assert.equal(bounded.points[0][key],null);
      await client.query("UPDATE node_accounting_observations SET nsm_balance_zat=9007199254740995 WHERE hash='b'");
      assert.equal(result.points[1].cumulativeRemovalZat,'2');
      assert.equal(result.totals.receiptBlocks, 2); assert.equal(result.selected.receiptBlocks, 2);
      assert.equal(result.points[1].receiptBlocks, 0); assert.equal(result.points[1].minerReceiptsZat, null);
      // Only the fixture namespace changes; production SQL joins the public cache.
      const cachedSql = accountingPeriodSql(true).replaceAll('public.block_subsidy_allocations', 'pg_temp.block_subsidy_allocations');
      await client.query("INSERT INTO block_subsidy_allocations VALUES(102,'c','main',0,0,101,'getblocksubsidy');");
      result = (await client.query(cachedSql, [102,100,'test',null])).rows[0];
      assert.equal(result.points[1].minerReceiptsZat, null, 'wrong-network cache is excluded');
      await client.query("UPDATE block_subsidy_allocations SET chain='test',hash='orphan'");
      result = (await client.query(cachedSql, [102,100,'test',null])).rows[0];
      assert.equal(result.points[1].minerReceiptsZat, null, 'orphan cache is excluded');
      await client.query("UPDATE block_subsidy_allocations SET hash='c'");
      result = (await client.query(cachedSql, [102,100,'test',null])).rows[0];
      assert.equal(result.totals.receiptBlocks, 3); assert.equal(result.selected.receiptBlocks, 3);
      assert.equal(result.points[1].receiptBlocks, 1); assert.equal(result.points[1].minerReceiptsZat, '100', 'actual receipts preserve one-zatoshi underclaim');
      assert.equal(result.points[1].nsmBalanceZat, null); assert.equal(result.tip.balance, null);
      await client.query(`INSERT INTO block_subsidy_allocations VALUES(100,'a','test',-1,0,101,'getblocksubsidy');
        UPDATE node_accounting_observations SET subsidy='{"founders":"malformed","fundingstreamstotal":0}' WHERE hash='orphan';`);
      result = (await client.query(cachedSql, [102,100,'test',null])).rows[0];
      assert.equal(result.points[0].minerReceiptsZat, '200', 'invalid cache falls back to valid samples');
      // Legacy reads share the same allocation authority without creating NSM samples.
      const historySql = accountingHistorySql(true).replaceAll('public.block_subsidy_allocations', 'pg_temp.block_subsidy_allocations');
      const history = historyPoints((await client.query(historySql, [102,null,3,'test'])).rows, {nu7Height:100}, 'test');
      assert.equal(history[2].minerReceiptsZat, '100'); assert.equal(history[2].minerSubsidyZat, '101');
      assert.equal(history[2].nsmBalanceZat, null); assert.equal(history[2].observedAt, null);
      // Non-numeric sample JSON is unavailable rather than a numeric-cast crash.
      await client.query(`UPDATE node_accounting_observations SET subsidy='{"founders":"malformed","fundingstreamstotal":0}' WHERE hash='b';`);
      result = (await client.query(PERIOD_SQL, [102,100,'test',null])).rows[0];
      assert.equal(result.points[0].minerReceiptsZat, null); assert.equal(result.points[0].receiptBlocks, 1);
      await client.query(`UPDATE node_accounting_observations SET subsidy='{"founders":0,"fundingstreamstotal":0}' WHERE hash='b';`);
      result = (await client.query(PERIOD_SQL, [102,100,'test',605])).rows[0];
      assert.equal(result.selected.feesPaidZat,'3'); assert.equal(result.points[0].feesToNsmZat,'1');
      assert.equal(result.points[0].cumulativeRemovalZat,'2');
      await client.query('UPDATE transactions SET fee=NULL WHERE txid=\'tb\'');
      result = (await client.query(PERIOD_SQL, [102,100,'test',null])).rows[0];
      assert.equal(result.totals.feesPaidZat,null); assert.equal(result.points[0].feesToNsmZat,null);
      assert.equal(result.points[1].cumulativeRemovalZat,null);
      await client.query("DELETE FROM blocks WHERE height=101; DELETE FROM transactions WHERE block_height=101;");
      result = (await client.query(PERIOD_SQL, [102,100,'test',null])).rows[0];
      assert.equal(result.totals.missingBlocks,1); assert.equal(result.totals.feesPaidZat,null);
      assert.equal(result.points[1].cumulativeRemovalZat,null);
      for (const key of ['nsmBalanceZat','nsmSampleHeight','nsmSampleHash','nsmSampleTimestamp']) assert.equal(result.points[1][key],null);
      await client.query(`TRUNCATE blocks,transactions,node_accounting_observations;
        INSERT INTO blocks(height,hash,timestamp,transaction_count) SELECT h,'block-'||h,100000+h*25,2 FROM generate_series(100,6100) h;
        INSERT INTO transactions(txid,block_height,block_hash,is_coinbase,fee,total_output,value_balance_sapling,value_balance_orchard,value_balance_ironwood) SELECT 'coinbase-'||h,h,'block-'||h,true,0,100,0,0,0 FROM generate_series(100,6100) h;
        INSERT INTO transactions(txid,block_height,block_hash,is_coinbase,fee,total_output,value_balance_sapling,value_balance_orchard,value_balance_ironwood) SELECT 'tx-'||h,h,'block-'||h,false,3,0,0,0,0 FROM generate_series(100,6100) h;`);
      result = (await client.query(PERIOD_SQL, [6100,100,'test',null])).rows[0];
      assert.equal(result.totals.blocks,6001); assert.equal(result.totals.feesToNsmZat,'6001');
      assert.ok(result.points.length <= 241); assert.equal(result.points.at(-1).cumulativeRemovalZat,'6001');
      result = (await client.query(PERIOD_SQL, [6100,100,'test',100000+6000*25])).rows[0];
      assert.equal(result.selected.blocks,101); assert.equal(result.selected.feesToNsmZat,'101');
      assert.equal(result.totals.feesToNsmZat,'6001');
    } finally { await client.query('ROLLBACK'); await client.end(); }
  });
