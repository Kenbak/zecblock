'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const express = require('express');

const { BonsaiFaucet, loadWasm, readConfig, faucetNetwork } = require('../lib/bonsai-faucet');
const { createBonsaiRouter } = require('../routes/bonsai');

const NU8 = 4_713_977;
const TIP = NU8 + 400;

function seedFile() {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'bonsai-')), 'seed.hex');
  fs.writeFileSync(file, crypto.randomBytes(60).toString('hex'), { mode: 0o600 });
  return file;
}

// The fake node accepts a transaction that verifies against one of the
// faucet's known coins (each check pairs the coin with its outpoint).
function fakeChain(coins = []) {
  const sent = [];
  const rpc = async (method, params) => {
    if (method === 'getblockchaininfo') {
      return { blocks: TIP, upgrades: { '42e13092': { name: 'NU8', activationheight: NU8, status: 'active' } } };
    }
    if (method === 'getblockcount') return TIP;
    if (method === 'sendrawtransaction') {
      sent.push(params[0]);
      const wasm = await loadWasm();
      for (const c of coins) {
        try {
          return wasm.verifyTransfer(params[0], 'test', faucetAddress, [[c.txid, c.vout, c.value]]);
        } catch { /* not this coin */ }
      }
      throw new Error('spends no known coin');
    }
    throw new Error(`unexpected ${method}`);
  };
  return { rpc, sent };
}

// The verify step in fakeChain needs the faucet address.
let faucetAddress = null;

function fakePool(coins, confirmed = {}) {
  return {
    query: async (sql, params) => {
      if (/FROM transactions t/.test(sql) && !/transaction_outputs/.test(sql)) {
        assert.match(sql, /b\.hash = t\.block_hash/, 'canonical join');
        return { rows: confirmed[params[0]] ? [{ block_height: confirmed[params[0]] }] : [] };
      }
      assert.match(sql, /script_type = 'pq_bonsai'/);
      assert.match(sql, /b\.hash = t\.block_hash/, 'canonical join');
      return { rows: coins.filter((c) => !c.spent).map((c) => ({ txid: c.txid, vout_index: c.vout, value: c.value, block_height: NU8 + 1 })) };
    },
  };
}

const coin = (value) => ({ txid: crypto.randomBytes(32).toString('hex'), vout: 0, value: String(value) });

async function makeFaucet(coins, extra = {}) {
  const chain = fakeChain(coins);
  const config = { ...readConfig({ NETWORK: 'testnet', BONSAI_FAUCET_SEED_FILE: seedFile() }), ...extra };
  const faucet = await new BonsaiFaucet({ pool: fakePool(coins), callRpc: chain.rpc, config, log: { log() {} } }).init();
  faucetAddress = faucet.address;
  return { faucet, chain };
}

test('faucet runs only on Testnet and Regtest', () => {
  assert.equal(faucetNetwork({ NETWORK: 'mainnet' }), null);
  assert.equal(faucetNetwork({ NETWORK: '' }), null);
  assert.equal(faucetNetwork({ NETWORK: 'testnet' }), 'test');
  assert.equal(faucetNetwork({ ZCASH_NETWORK: 'regtest' }), 'regtest');
  assert.equal(readConfig({ NETWORK: 'mainnet', BONSAI_FAUCET_SEED_FILE: '/x' }).enabled, false);
  assert.equal(readConfig({ NETWORK: 'testnet' }).enabled, false);
});

test('drip pays the visitor, sends change home and reserves the coin', async () => {
  const coins = [coin(20_000_000), coin(5_000_000)];
  const { faucet, chain } = await makeFaucet(coins);
  const wasm = await loadWasm();
  const visitor = new wasm.BonsaiKey(crypto.randomBytes(60), false).address('test');
  const paid = await faucet.drip(visitor);
  assert.equal(paid.valueZat, '1000000');
  assert.equal(paid.vout, 0);
  assert.equal(chain.sent.length, 1);
  assert.equal(paid.txid, wasm.verifyTransfer(chain.sent[0], 'test', faucet.address, [[coins[1].txid, coins[1].vout, '5000000']]));

  // The 5M coin is reserved, so the next drip spends the 20M coin.
  await faucet.drip(visitor);
  assert.equal(chain.sent.length, 2);
  // Both reserved: nothing left to pay with.
  await assert.rejects(faucet.drip(visitor), (e) => e.code === 'FAUCET_EMPTY');
  // Once the indexer marks both spent, reservations clear.
  coins.forEach((c) => { c.spent = true; });
  await assert.rejects(faucet.drip(visitor), (e) => e.code === 'FAUCET_EMPTY');
  assert.equal(faucet.reserved.size, 0);
});

test('drip refuses the faucet address itself', async () => {
  const { faucet } = await makeFaucet([coin(20_000_000)]);
  await assert.rejects(faucet.drip(faucet.address), (e) => e.code === 'FAUCET_SELF');
});

test('a failed broadcast releases the coin', async () => {
  const { faucet } = await makeFaucet([coin(20_000_000)]);
  faucet.callRpc = async (m) => {
    if (m === 'sendrawtransaction') throw new Error('rejected');
    if (m === 'getblockcount') return TIP;
    return { blocks: TIP, upgrades: { a: { name: 'NU8', activationheight: NU8 } } };
  };
  const wasm = await loadWasm();
  await assert.rejects(faucet.drip(new wasm.BonsaiKey(crypto.randomBytes(60), false).address('test')));
  assert.equal(faucet.reserved.size, 0);
});

test('maintain splits a large coin when few are spendable', async () => {
  const { faucet, chain } = await makeFaucet([coin(200_000_000)], { minCoins: 12, splitInto: 20 });
  const r = await faucet.maintain();
  assert.equal(r.split.pieces, 20); // 2 TAZ / (2 x 0.02 TAZ) - 1 = 49, capped at 20
  assert.equal(chain.sent.length, 1);
  assert.equal(r.topup, null);
});

test('maintain does not split a coin too small to share', async () => {
  const { faucet, chain } = await makeFaucet([coin(5_000_000)]);
  const r = await faucet.maintain();
  assert.equal(r.split, null);
  assert.equal(chain.sent.length, 0);
});

test('maintain tops up from the upstream faucet when low, at most every 4 minutes', async () => {
  const calls = [];
  const { faucet } = await makeFaucet([], { topupUrl: 'https://upstream.test/faucet' });
  faucet.fetch = async (url, init) => { calls.push([url, JSON.parse(init.body)]); return { status: 200 }; };
  assert.deepEqual((await faucet.maintain()).topup, { status: 200 });
  assert.deepEqual(calls[0], ['https://upstream.test/faucet', { address: faucet.address }]);
  assert.equal((await faucet.maintain()).topup, null);
});

async function serve(router, pool) {
  const app = express();
  app.locals.pool = pool;
  app.use(express.json());
  app.use(router);
  const server = http.createServer(app);
  await new Promise((r) => server.listen(0, r));
  const base = `http://127.0.0.1:${server.address().port}`;
  return { base, close: () => new Promise((r) => server.close(r)) };
}

test('routes: config, coins, faucet validation', async () => {
  // Too small to split (the background maintain pass would reserve a larger coin), enough for a drip.
  const coins = [coin(5_000_000)];
  const { faucet } = await makeFaucet(coins);
  const config = { ...faucet.config };
  const router = createBonsaiRouter({ config, faucetFactory: () => ({ init: async () => faucet }) });
  const pending = 'ab'.repeat(32);
  const mined = 'cd'.repeat(32);
  const { base, close } = await serve(router, fakePool(coins, { [mined]: NU8 + 9 }));
  try {
    const cfg = await (await fetch(`${base}/api/bonsai/config`)).json();
    assert.equal(cfg.network, 'test');
    assert.equal(cfg.nu8Height, NU8);
    assert.equal(cfg.active, true);
    assert.equal(cfg.faucet.address, faucet.address);
    assert.equal(cfg.faucet.balanceZat, '5000000');
    assert.match(cfg.fees.oneToOneZat, /^\d+$/);

    let r = await fetch(`${base}/api/bonsai/coins/t1notbonsai`);
    assert.equal(r.status, 400);
    r = await fetch(`${base}/api/bonsai/coins/${faucet.address}`);
    assert.equal((await r.json()).coins.length, 1);

    r = await fetch(`${base}/api/bonsai/faucet`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"address":"tmXYZ"}' });
    assert.equal(r.status, 400);

    const wasm = await loadWasm();
    const visitor = new wasm.BonsaiKey(crypto.randomBytes(60), false).address('test');
    const post = () => fetch(`${base}/api/bonsai/faucet`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ address: visitor }) });
    r = await post();
    assert.equal(r.status, 200);
    assert.equal((await r.json()).valueZat, '1000000');
    r = await post();
    assert.equal(r.status, 429, 'one drip per address per 10 minutes');
  } finally {
    await close();
  }
});

test('router is empty on mainnet', async () => {
  const router = createBonsaiRouter({ config: readConfig({ NETWORK: 'mainnet', BONSAI_FAUCET_SEED_FILE: '/x' }) });
  const { base, close } = await serve(router);
  try {
    assert.equal((await fetch(`${base}/api/bonsai/config`)).status, 404);
  } finally {
    await close();
  }
});

test('routes: the overall faucet ceiling applies across addresses', async () => {
  const coins = Array.from({ length: 6 }, () => coin(20_000_000));
  const { faucet } = await makeFaucet(coins);
  const previous = process.env.BONSAI_FAUCET_PER_HOUR;
  process.env.BONSAI_FAUCET_PER_HOUR = '2';
  const router = createBonsaiRouter({ config: { ...faucet.config }, faucetFactory: () => ({ init: async () => faucet }) });
  if (previous === undefined) delete process.env.BONSAI_FAUCET_PER_HOUR; else process.env.BONSAI_FAUCET_PER_HOUR = previous;
  const { base, close } = await serve(router, fakePool(coins));
  try {
    const wasm = await loadWasm();
    const statuses = [];
    for (let i = 0; i < 3; i++) {
      const address = new wasm.BonsaiKey(crypto.randomBytes(60), false).address('test');
      const r = await fetch(`${base}/api/bonsai/faucet`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ address }) });
      statuses.push(r.status);
    }
    assert.deepEqual(statuses, [200, 200, 429]);
  } finally {
    await close();
  }
});

test('router starts the faucet at boot and retries a failed start', async () => {
  const { faucet } = await makeFaucet([coin(5_000_000)]);
  let calls = 0;
  const router = createBonsaiRouter({
    config: { ...faucet.config },
    faucetFactory: () => ({
      init: async () => {
        calls += 1;
        if (calls === 1) throw new Error('node down');
        return faucet;
      },
    }),
  });
  const app = { locals: {} };
  // First boot attempt fails (node down) and leaves the faucet retryable.
  assert.equal(await router.startOnBoot(app), undefined);
  assert.ok(router._state().faucetError);
  const { base, close } = await serve(router, fakePool([coin(5_000_000)]));
  try {
    const r = await fetch(`${base}/api/bonsai/config`);
    assert.equal(r.status, 200, 'a later call starts it instead of staying disabled');
    assert.equal(calls, 2);
    assert.equal(router._state().faucet, faucet);
  } finally {
    await close();
  }
});

test('router boot start is a no-op on mainnet', async () => {
  const router = createBonsaiRouter({ config: readConfig({ NETWORK: 'mainnet', BONSAI_FAUCET_SEED_FILE: '/x' }) });
  assert.equal(await router.startOnBoot({ locals: {} }), null);
});
