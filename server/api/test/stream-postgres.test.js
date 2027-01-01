'use strict';

const assert = require('node:assert/strict');
const http = require('node:http');
const test = require('node:test');
const { createHash, randomBytes } = require('node:crypto');
const { setTimeout: sleep } = require('node:timers/promises');
const { Pool } = require('pg');
const WebSocket = require('ws');
const { createStream, routeUpgrades } = require('../stream');

const URL_ENV = process.env.STREAM_TEST_DATABASE_URL;
const A = 't1Yw8NGbPDs7fgpxzJ8gzCgurAQ8GFQBkk2';
const B = 't1MKn34KBa8Xh4g8qU8psibBXvURafphVn7';
const C = 't3cFfPt1Bcvgez9ZbMBFWeZsskxTkPzGCow';
const id = text => createHash('sha256').update(text).digest('hex');

// Writes blocks the way the indexer does: one transaction per block, and one
// per rollback, which also archives what it removes.
class Chain {
  constructor(pool) { this.pool = pool; this.blocks = []; this.salt = 0; }
  async tx(work) {
    const client = await this.pool.connect();
    try { await client.query('BEGIN'); await work(client); await client.query('COMMIT'); } finally { client.release(); }
  }
  /** moves: [[txName, address, received, sent], …]; the first transaction is the coinbase. */
  async add(moves = []) {
    const height = 1000 + this.blocks.length;
    const block = { height, hash: id(`block${height}/${this.salt += 1}`), prev: this.blocks.at(-1)?.hash ?? id('genesis'), moves };
    await this.tx(async client => {
      await client.query('INSERT INTO blocks VALUES($1,$2,$3,$4,$5)', [height, block.hash, 1_700_000_000 + height * 25, block.prev, 1]);
      const names = [...new Set(['coinbase', ...moves.map(m => m[0])])];
      for (const [index, name] of names.entries()) {
        const txid = name === 'coinbase' ? id(`coinbase${block.hash}`) : id(name);
        await client.query('INSERT INTO transactions VALUES($1,$2)', [txid, height]);
        for (const [, address, received, sent] of moves.filter(m => m[0] === name)) {
          await client.query('INSERT INTO address_transactions VALUES($1,$2,$3,$4,$5,$6)', [address, txid, height, index, sent, received]);
        }
      }
    });
    this.blocks.push(block);
    return block;
  }
  async rollback(count) {
    const gone = this.blocks.splice(this.blocks.length - count);
    await this.tx(async client => {
      for (const b of gone) await client.query("INSERT INTO orphaned_blocks VALUES($1,$2,$3,'indexer')", [b.hash, b.height, b.prev]);
      const from = gone[0].height;
      await client.query('DELETE FROM address_transactions WHERE block_height >= $1', [from]);
      await client.query('DELETE FROM transactions WHERE block_height >= $1', [from]);
      await client.query('DELETE FROM blocks WHERE height >= $1', [from]);
    });
    return gone;
  }
}

async function fixture(t, { options = {}, rpc } = {}) {
  const schema = `stream_${randomBytes(6).toString('hex')}`;
  const admin = new Pool({ connectionString: URL_ENV, max: 1 });
  await admin.query(`CREATE SCHEMA ${schema}`);
  const pool = new Pool({ connectionString: URL_ENV, options: `-c search_path=${schema}`, max: 8 });
  await pool.query(`
    CREATE TABLE blocks(height bigint PRIMARY KEY, hash text, timestamp bigint, previous_block_hash text, transaction_count int);
    CREATE TABLE transactions(txid text PRIMARY KEY, block_height bigint);
    CREATE TABLE address_transactions(address text, txid text, block_height int, tx_index int, value_in bigint, value_out bigint,
      PRIMARY KEY(address, block_height, tx_index, txid));
    CREATE TABLE orphaned_blocks(hash text PRIMARY KEY, height bigint, previous_block_hash text, source text);
    CREATE TABLE transaction_outputs(txid text, vout_index int, address text, value bigint);`);
  const errors = [];
  const running = [];
  const clients = [];
  const chain = new Chain(pool);
  async function start(more = {}) {
    const server = http.createServer();
    const legacy = new WebSocket.Server({ noServer: true });
    legacy.on('connection', ws => ws.send('legacy'));
    const stream = createStream({
      enabled: true, network: 'mainnet', pool, callRpc: rpc || (async () => []),
      identify: () => ({ key: 'client', service: false }), mayOpen: async () => true,
      allowOrigin: req => !req.headers.origin, onError: (context, error) => errors.push(`${context}: ${error.stack}`),
      options: { pollMs: 10, dropCheckMs: 30, ...options }, ...more,
    });
    routeUpgrades(server, { stream, legacy });
    stream.start();
    await new Promise(resolve => { server.listen(0, '127.0.0.1', resolve); });
    const api = { stream, url: `ws://127.0.0.1:${server.address().port}` };
    api.stop = () => { stream.stop(); server.closeAllConnections(); server.close(); running.splice(running.indexOf(api), 1); };
    running.push(api);
    return api;
  }
  t.after(async () => {
    clients.forEach(ws => ws.terminate());
    [...running].forEach(api => api.stop());
    await sleep(50);
    await pool.end();
    await admin.query(`DROP SCHEMA ${schema} CASCADE`);
    await admin.end();
  });
  async function connect(api) {
    const ws = new WebSocket(`${api.url}/v1/stream`);
    clients.push(ws);
    const messages = [];
    ws.on('message', raw => messages.push(JSON.parse(raw)));
    ws.on('close', code => { client.closed = code; });
    const client = {
      ws, messages,
      send: message => ws.send(JSON.stringify(message)),
      subscribe: (body = {}) => client.send({ type: 'subscribe', ...body }),
      async until(match, what = String(match)) {
        for (let i = 0; i < 500; i += 1) {
          const found = messages.find(match);
          if (found) return found;
          await sleep(10);
        }
        throw new Error(`timed out: ${what}\n${JSON.stringify(messages).slice(0, 2000)}\n${errors}`);
      },
      type: name => client.until(m => m.type === name, name),
      block: height => client.until(m => m.type === 'block' && m.data.height === height, `block ${height}`),
      ordered: () => messages.filter(m => m.type === 'block' || m.type === 'reorg').map(m => `${m.type[0]}${m.data.height}`),
    };
    await new Promise((resolve, reject) => { ws.once('open', resolve); ws.once('error', reject); });
    return client;
  }
  return { pool, chain, start, connect, errors };
}

const cursor = block => `${block.height}:${block.hash}`;
const opts = { skip: !URL_ENV, timeout: 60_000 };

test('live blocks carry exact, grouped movements of watched addresses only', opts, async t => {
  const { chain, start, connect, errors } = await fixture(t);
  await chain.add();
  const client = await connect(await start());
  client.subscribe({ id: 7, addresses: [A, B] });
  const ready = await client.type('subscribed');
  assert.equal(ready.data.id, 7);
  assert.equal(ready.data.addressCount, 2);
  assert.equal(ready.cursor, cursor(chain.blocks[0]));
  await client.type('live');
  const block = await chain.add([
    ['coinbase', A, '9007199254740993', '0'],
    ['pay', A, '25', '100'], ['pay', B, '70', '0'],
    ['other', C, '5', '0'],
  ]);
  const got = await client.block(1001);
  assert.equal(got.cursor, cursor(block));
  assert.equal(got.data.previousHash, chain.blocks[0].hash);
  assert.equal(got.data.replay, false);
  assert.equal('confirmed' in got.data, false);
  assert.deepEqual(got.data.transactions.map(tx => [tx.txid, tx.coinbase, tx.addresses]), [
    [id(`coinbase${block.hash}`), true, [{ address: A, receivedZat: '9007199254740993', sentZat: '0', netZat: '9007199254740993' }]],
    [id('pay'), false, [
      { address: A, receivedZat: '25', sentZat: '100', netZat: '-75' },
      { address: B, receivedZat: '70', sentZat: '0', netZat: '70' }]],
  ]);
  assert.deepEqual(errors, []);
});

test('a live reorg names the removed blocks, then sends their replacements', opts, async t => {
  const { chain, start, connect } = await fixture(t);
  for (let i = 0; i < 4; i += 1) await chain.add();
  const client = await connect(await start());
  client.subscribe({ addresses: [A] });
  await client.type('live');
  await chain.add([['x', A, '5', '0']]);
  await client.block(1004);
  const gone = await chain.rollback(2);
  const reorg = await client.type('reorg');
  assert.equal(reorg.cursor, cursor(chain.blocks.at(-1)));
  assert.deepEqual(reorg.data.removed, gone.reverse().map(({ height, hash }) => ({ height, hash })));
  await chain.add([['x', A, '5', '0']]);
  await chain.add();
  await client.block(1003);
  await client.until(m => m.type === 'block' && m.data.hash === chain.blocks.at(-1).hash);
  assert.deepEqual(client.ordered(), ['b1004', 'r1002', 'b1003', 'b1004']);
});

test('a cursor resumes after a restart, even from a block a reorg removed', opts, async t => {
  const { chain, start, connect } = await fixture(t);
  for (let i = 0; i < 3; i += 1) await chain.add();
  const first = await start();
  const before = await connect(first);
  before.subscribe({ addresses: [A] });
  await before.type('live');
  await chain.add();
  const last = (await before.block(1003)).cursor;
  first.stop();
  for (let i = 0; i < 100 && !before.closed; i += 1) await sleep(10);
  assert.equal(before.closed, 1012);

  await chain.rollback(2);
  await chain.add([['late', A, '9', '0']]);
  for (let i = 0; i < 3; i += 1) await chain.add();
  const after = await connect(await start());
  after.subscribe({ addresses: [A], cursor: last });
  const live = await after.type('live');
  assert.deepEqual(after.ordered(), ['r1001', 'b1002', 'b1003', 'b1004', 'b1005']);
  assert.equal(after.messages.find(m => m.type === 'block').data.transactions[0].txid, id('late'));
  assert.ok(after.messages.filter(m => m.type === 'block').every(m => m.data.replay));
  assert.equal(live.cursor, cursor(chain.blocks.at(-1)));
});

test('replay beyond the window is complete and confirms at the asked depth', opts, async t => {
  const { chain, start, connect } = await fixture(t, { options: { windowBlocks: 8, replayChunk: 7 } });
  for (let i = 0; i < 60; i += 1) await chain.add([[`t${i}`, A, String(i + 1), '0']]);
  const client = await connect(await start());
  client.subscribe({ addresses: [A], cursor: cursor(chain.blocks[4]), confirmations: 4 });
  await client.type('live');
  await chain.add();
  await client.block(1060);
  const blocks = client.messages.filter(m => m.type === 'block');
  assert.deepEqual(blocks.map(m => m.data.height), Array.from({ length: 56 }, (_, i) => 1005 + i));
  for (const { data } of blocks) {
    // A payment has 4 confirmations once 3 more blocks follow its own.
    assert.deepEqual(data.confirmed.map(tx => [tx.txid, tx.height]), [[id(`t${data.height - 1003}`), data.height - 3]]);
  }
});

test('refused requests say why, never repeat an address, and keep the old subscription', opts, async t => {
  const { chain, start, connect } = await fixture(t);
  await chain.add();
  const client = await connect(await start());
  client.subscribe({ addresses: [A] });
  await client.type('live');
  const bad = [
    [{ addresses: ['zs1secretsecret'] }, 'address-invalid'],
    [{ addresses: [A.slice(0, -1) + '3'] }, 'address-invalid'],
    [{ addresses: ['tmTwLU5Y855hfBZ25ZaWuTvcrqjrCMFAZR9'] }, 'address-invalid'],
    [{ addresses: Array(1001).fill(A) }, 'too-many-addresses'],
    [{ confirmations: 0 }, 'confirmations-invalid'],
    [{ cursor: '5' }, 'cursor-invalid'],
    [{ cursor: `1000:${id('nowhere')}` }, 'cursor-unknown'],
  ];
  for (const [index, [body, code]] of bad.entries()) {
    client.subscribe({ id: `r${index}`, ...body });
    const error = await client.until(m => m.type === 'error' && m.data.id === `r${index}`);
    assert.equal(error.data.code, code);
    for (const address of body.addresses || []) assert.ok(!error.data.detail.includes(address));
  }
  client.ws.send('not json');
  await client.until(m => m.data?.code === 'message-invalid');
  await chain.add([['still', A, '1', '0']]);
  assert.equal((await client.block(1001)).data.transactions[0].txid, id('still'));
});

test('a cursor older than the replay limit is refused', opts, async t => {
  const { chain, pool, start, connect } = await fixture(t);
  await chain.add();
  await pool.query(`INSERT INTO blocks VALUES(20000, $1, 1, $2, 1)`, [id('far'), id('far-1')]);
  const client = await connect(await start());
  client.subscribe({ cursor: cursor(chain.blocks[0]) });
  assert.equal((await client.type('error')).data.code, 'cursor-expired');
});

test('back-to-back subscribes keep the first cursor and answer in order', opts, async t => {
  const { chain, start, connect } = await fixture(t, { options: { windowBlocks: 10, replayChunk: 6 } });
  for (let i = 0; i < 80; i += 1) await chain.add();
  const client = await connect(await start());
  client.subscribe({ id: 1, cursor: cursor(chain.blocks[3]) });
  client.subscribe({ id: 2, addresses: [A] });
  client.subscribe({ id: 3, addresses: ['nope'] });
  client.subscribe({ id: 4, addresses: [A, B] });
  for (let i = 0; i < 5; i += 1) await chain.add();
  await client.block(1084);
  assert.deepEqual(client.messages.filter(m => ['subscribed', 'error'].includes(m.type)).map(m => m.data.id), [1, 2, 3, 4]);
  assert.deepEqual(client.ordered(), Array.from({ length: 81 }, (_, i) => `b${1004 + i}`));
});

test('lowering confirmations still confirms every payment', opts, async t => {
  const { chain, start, connect } = await fixture(t, { options: { windowBlocks: 30 } });
  for (let i = 0; i < 40; i += 1) await chain.add([[`c${i}`, A, '1', '0']]);
  const client = await connect(await start());
  client.subscribe({ addresses: [A], confirmations: 10, cursor: cursor(chain.blocks[20]) });
  await client.type('live');
  client.subscribe({ id: 2, addresses: [A], confirmations: 3 });
  await client.until(m => m.data.id === 2);
  await chain.add();
  await client.block(1040);
  const heights = client.messages.filter(m => m.type === 'block').flatMap(m => m.data.confirmed.map(tx => tx.height));
  assert.deepEqual(heights, Array.from({ length: 27 }, (_, i) => 1012 + i));
});

test('a reorg does not confirm again what stayed on the chain', opts, async t => {
  const { chain, start, connect } = await fixture(t);
  for (let i = 0; i < 5; i += 1) await chain.add([[`k${i}`, A, '1', '0']]);
  const client = await connect(await start());
  client.subscribe({ addresses: [A], confirmations: 3, cursor: cursor(chain.blocks[1]) });
  await client.type('live');
  for (let i = 5; i < 8; i += 1) await chain.add([[`k${i}`, A, '1', '0']]);
  await client.block(1007);
  await chain.rollback(2);
  await client.type('reorg');
  for (let i = 0; i < 4; i += 1) await chain.add([[`n${i}`, A, '1', '0']]);
  await client.block(1009);
  const confirmed = client.messages.filter(m => m.type === 'block').flatMap(m => m.data.confirmed);
  assert.deepEqual(confirmed.map(tx => tx.txid), ['k0', 'k1', 'k2', 'k3', 'k4', 'k5', 'n0', 'n1'].map(id));
});

test('an address added after a reorg still gets its confirmations', opts, async t => {
  const { chain, start, connect } = await fixture(t);
  for (let i = 0; i < 8; i += 1) await chain.add([[`k${i}`, B, '1', '0']]);
  const client = await connect(await start());
  client.subscribe({ addresses: [A], confirmations: 3 });
  await client.type('live');
  await chain.rollback(1);
  await client.type('reorg');
  client.subscribe({ id: 2, addresses: [A, B], confirmations: 3 });
  await client.until(m => m.data.id === 2);
  await chain.add();
  await chain.add();
  await client.block(1008);
  const confirmed = client.messages.filter(m => m.type === 'block').flatMap(m => m.data.confirmed);
  assert.deepEqual(confirmed.map(tx => tx.txid), [id('k5'), id('k6')]);
});

test('losing the database in the middle of a read closes the client, not the process', opts, async t => {
  const { chain, pool, start, connect, errors } = await fixture(t);
  const readers = new Pool({ ...pool.options, max: 2 });
  readers.on('error', () => {});
  t.after(() => readers.end());
  for (let i = 0; i < 3; i += 1) await chain.add();
  const connectReader = readers.connect.bind(readers);
  let kill = false;
  readers.connect = async () => {
    const client = await connectReader();
    if (kill) {
      kill = false;
      const { rows: [{ pid }] } = await client.query('SELECT pg_backend_pid() AS pid');
      await pool.query('SELECT pg_terminate_backend($1)', [pid]);
    }
    return client;
  };
  const api = await start({ pool: readers });
  const client = await connect(api);
  kill = true;
  client.subscribe({ addresses: [A], cursor: cursor(chain.blocks[0]) });
  for (let i = 0; i < 200 && !client.closed; i += 1) await sleep(10);
  assert.equal(client.closed, 1011);
  assert.ok(errors.length);
  const again = await connect(api);
  again.subscribe({ addresses: [A], cursor: cursor(chain.blocks[0]) });
  await again.type('live');
  assert.deepEqual(again.ordered(), ['b1001', 'b1002']);
});

test('a hole in the stored blocks ends a replay instead of hanging it', opts, async t => {
  const { chain, pool, start, connect, errors } = await fixture(t, { options: { windowBlocks: 4, stallMs: 300 } });
  for (let i = 0; i < 20; i += 1) await chain.add();
  await pool.query('DELETE FROM blocks WHERE height = 1010');
  const client = await connect(await start());
  client.subscribe({ cursor: cursor(chain.blocks[5]) });
  for (let i = 0; i < 300 && !client.closed; i += 1) await sleep(10);
  assert.equal(client.closed, 1011);
  assert.deepEqual(client.ordered(), ['b1006', 'b1007', 'b1008', 'b1009']);
  assert.match(errors.join(), /no stored block follows 1009/);
});

test('history larger than the buffer limits arrives whole, from the window and from the database', opts, async t => {
  const { chain, start, connect, errors } = await fixture(t, {
    options: { windowBlocks: 60, replayChunk: 50, pauseBytes: 16 * 1024, maxBufferedBytes: 64 * 1024 },
  });
  const moves = block => Array.from({ length: 60 }, (_, i) => [`d${block}-${i}`, A, '1', '0']);
  for (let i = 0; i < 150; i += 1) await chain.add(moves(i));
  const client = await connect(await start());
  client.subscribe({ addresses: [A], cursor: cursor(chain.blocks[0]), confirmations: 2 });
  await client.type('live');
  const blocks = client.messages.filter(m => m.type === 'block');
  assert.deepEqual(blocks.map(m => m.data.height), Array.from({ length: 149 }, (_, i) => 1001 + i));
  assert.ok(blocks.every(m => m.data.transactions.length === 60 && m.data.confirmed.length === 60));
  assert.deepEqual(errors, []);
});

test('over the shared buffer limit, only clients that read slowly are closed', t => {
  const { createStreamHub } = require('../stream/hub');
  const hub = createStreamHub({ reader: {}, network: 'mainnet', options: { pauseBytes: 100, maxTotalBufferedBytes: 1_000 } });
  t.after(() => hub.stop());
  const socket = unread => ({
    readyState: 1, bufferedAmount: unread, sent: 0, on() {}, send() { this.sent += 1; }, close() { this.readyState = 2; }, terminate() {},
  });
  const [slow, slower, quick] = [socket(400), socket(700), socket(50)];
  hub.connect(slow); // the total is still under the limit
  hub.connect(slower);
  hub.connect(quick);
  assert.deepEqual([slow, slower, quick].map(ws => [ws.readyState, ws.sent]), [[1, 1], [2, 0], [1, 1]]);
});

test('the path check stays fast on a hostile address', t => {
  const server = new (require('node:events').EventEmitter)();
  const seen = [];
  const legacy = { handleUpgrade: () => seen.push('legacy') };
  routeUpgrades(server, { stream: { upgrade: async () => { seen.push('stream'); } }, legacy });
  const began = performance.now();
  for (let i = 0; i < 20; i += 1) server.emit('upgrade', { url: `/${'/'.repeat(16_000)}a` });
  for (let i = 0; i < 20; i += 1) server.emit('upgrade', { url: `/v1/stream${'/'.repeat(16_000)}a` });
  assert.ok(performance.now() - began < 200);
  assert.ok(seen.every(feed => feed === 'legacy'));
  for (const url of ['/v1/stream', '/v1/stream/', '/v1/stream//?x=1', '/v1/stream?x=/a']) server.emit('upgrade', { url });
  for (const url of ['/v1/streams', '/x/v1/stream', '/?/v1/stream', '', undefined]) server.emit('upgrade', { url });
  assert.deepEqual(seen.slice(40), [...Array(4).fill('stream'), ...Array(5).fill('legacy')]);
});

test('a reorg deeper than the window asks live clients to resume, and serves the next one', opts, async t => {
  const { chain, start, connect, errors } = await fixture(t, { options: { windowBlocks: 3, pollMs: 60_000 } });
  for (let i = 0; i < 10; i += 1) await chain.add();
  const api = await start();
  const live = await connect(api);
  live.subscribe();
  await live.type('live');
  const last = cursor(chain.blocks.at(-1));
  await chain.rollback(5);
  for (let i = 0; i < 6; i += 1) await chain.add();
  const next = await connect(api);
  next.subscribe({ cursor: last });
  await next.type('live');
  assert.deepEqual(next.ordered(), ['r1004', 'b1005', 'b1006', 'b1007', 'b1008', 'b1009', 'b1010']);
  for (let i = 0; i < 100 && !live.closed; i += 1) await sleep(10);
  assert.equal(live.closed, 1012);
  assert.deepEqual(errors, []);
});

test('the total of watched addresses is capped, and freed when a client leaves', opts, async t => {
  const { LIMITS } = require('../stream/protocol');
  const before = LIMITS.totalAddresses;
  LIMITS.totalAddresses = 2;
  t.after(() => { LIMITS.totalAddresses = before; });
  const { chain, start, connect } = await fixture(t);
  await chain.add();
  const api = await start();
  const first = await connect(api);
  first.subscribe({ addresses: [A, B] });
  await first.type('live');
  const second = await connect(api);
  second.subscribe({ id: 1, addresses: [C] });
  assert.equal((await second.type('error')).data.code, 'busy');
  first.ws.close();
  await sleep(50);
  second.subscribe({ id: 2, addresses: [C] });
  await second.type('live');
});

test('a client that stops reading does not hold up another replay', opts, async t => {
  const { chain, start, connect } = await fixture(t, { options: { windowBlocks: 5, replayChunk: 5, pauseBytes: -1, drainMs: 3_000 } });
  for (let i = 0; i < 40; i += 1) await chain.add();
  const api = await start();
  for (let i = 0; i < 4; i += 1) (await connect(api)).subscribe({ cursor: cursor(chain.blocks[0]) });
  await sleep(100);
  const began = Date.now();
  const other = await connect(api);
  other.subscribe({ cursor: cursor(chain.blocks[0]) });
  await other.block(1001);
  assert.ok(Date.now() - began < 1_500);
});

test('pending payments: snapshot, live, chained spends, dropped and mined', opts, async t => {
  const mempool = new Map();
  const { chain, pool, start, connect, errors } = await fixture(t, {
    rpc: async (method, [txid] = []) => (method === 'getrawmempool' ? [...mempool.keys()] : mempool.get(txid)),
  });
  await chain.add();
  await pool.query('INSERT INTO transaction_outputs VALUES($1, 3, $2, 500)', [id('funding'), A]);
  const out = (n, address, value) => ({ n, value: value / 1e8, scriptPubKey: { addresses: [address] } });
  mempool.set(id('p1'), { vin: [{ txid: id('funding'), vout: 3 }], vout: [out(0, B, 300), out(1, A, 190)] });
  const api = await start();
  const client = await connect(api);
  await sleep(50);
  client.subscribe({ addresses: [A] });
  const p1 = await client.type('pending');
  assert.equal(p1.data.txid, id('p1'));
  assert.equal(p1.data.inputsResolved, true);
  assert.deepEqual(p1.data.addresses, [{ address: A, receivedZat: '190', sentZat: '500', netZat: '-310' }]);

  // Spends an output that is itself still pending.
  mempool.set(id('p2'), { vin: [{ txid: id('p1'), vout: 1 }], vout: [out(0, B, 180)] });
  api.stream.mempool('ADDED', id('p2'), mempool.get(id('p2')));
  const p2 = await client.until(m => m.type === 'pending' && m.data.txid === id('p2'));
  assert.deepEqual(p2.data.addresses, [{ address: A, receivedZat: '0', sentZat: '190', netZat: '-190' }]);

  mempool.delete(id('p2'));
  api.stream.mempool('INVALIDATED', id('p2'));
  assert.equal((await client.type('dropped')).data.txid, id('p2'));

  // Mined while its details were still loading: never announced as pending.
  let loaded;
  api.stream.mempool('ADDED', id('p3'), new Promise(resolve => { loaded = resolve; }));
  api.stream.mempool('MINED', id('p3'));
  loaded({ vin: [], vout: [out(0, A, 1)] });
  await sleep(50);
  assert.ok(!client.messages.some(m => m.data.txid === id('p3')));

  // The node says it is gone, but only because it was mined.
  await chain.add([['p1', A, '190', '500']]);
  mempool.delete(id('p1'));
  api.stream.mempool('INVALIDATED', id('p1'));
  await client.block(1001);
  await sleep(100);
  assert.equal(client.messages.filter(m => m.type === 'dropped').length, 1);
  assert.equal(api.stream.stats().pendingTransactions, 0);
  assert.deepEqual(errors, []);
});

test('only /v1/stream is taken over, and its limits apply', opts, async t => {
  const { chain, start } = await fixture(t);
  await chain.add();
  const status = (url, options) => new Promise(resolve => {
    const ws = new WebSocket(url, options);
    ws.on('unexpected-response', (_, res) => resolve(res.statusCode));
    ws.on('message', raw => { resolve(String(raw)); });
    ws.on('error', () => {});
    t.after(() => ws.terminate());
  });
  const api = await start();
  assert.equal(await status(api.url), 'legacy');
  assert.equal(await status(`${api.url}/anything`), 'legacy');
  assert.equal(await status(`${api.url}/v1/stream`, { origin: 'https://other.example' }), 403);
  const opened = [];
  for (let i = 0; i < 5; i += 1) opened.push(await status(`${api.url}/v1/stream/`));
  assert.ok(opened.every(text => JSON.parse(text).type === 'hello'));
  assert.equal(await status(`${api.url}/v1/stream`), 429);
  assert.equal(await status(`${(await start({ enabled: false })).url}/v1/stream`), 404);
  assert.equal(await status(`${(await start({ mayOpen: async () => false })).url}/v1/stream`), 429);
});

test('clients that reconnect at random through reorgs end with exactly the chain', opts, async t => {
  const { chain, start, connect, errors } = await fixture(t, { options: { windowBlocks: 12, replayChunk: 5 } });
  let seed = Number(process.env.STREAM_TEST_SEED || 20270101);
  const random = n => { seed = (seed * 1103515245 + 12345) % 2147483648; return Math.floor(seed / 65536) % n; };
  for (let i = 0; i < 30; i += 1) await chain.add([[`s${i}`, A, String(i + 1), '0']]);
  const api = await start();
  const origin = chain.blocks[2];

  let done = false;
  // Applies messages exactly as the docs tell a client to.
  const follow = async addresses => {
    const state = { cursor: cursor(origin), blocks: new Map(), confirmed: new Map() };
    while (!done || state.cursor !== cursor(chain.blocks.at(-1))) {
      const client = await connect(api);
      let failure;
      client.ws.on('message', raw => {
        const { type, cursor: next, data } = JSON.parse(raw);
        if (client.stopped) return;
        if (type === 'error') failure = data;
        if (type === 'reorg') for (const height of state.blocks.keys()) if (height > data.height) state.blocks.delete(height);
        if (type === 'block') {
          if (state.blocks.has(data.height)) failure = `height ${data.height} sent twice`;
          state.blocks.set(data.height, data);
          for (const tx of data.confirmed) state.confirmed.set(tx.txid, tx.height);
        }
        if (type === 'block' || type === 'reorg') state.cursor = next;
      });
      client.subscribe({ addresses, cursor: state.cursor, confirmations: 3 });
      for (let i = 0; i < 1 + random(30) && !failure; i += 1) {
        await sleep(random(6));
        // Subscribing again without a cursor must keep the exact place.
        if (client.ws.readyState === 1 && random(4) === 0 && i < 15) client.subscribe({ addresses, confirmations: 3 });
      }
      if (done) await sleep(100);
      client.stopped = true;
      client.ws.terminate();
      assert.equal(failure, undefined, JSON.stringify(failure));
    }
    return state;
  };
  const followers = Promise.all([follow([A]), follow([A, B]), follow([B])]);
  for (let round = 0; round < 150; round += 1) {
    if (random(5) === 0) await chain.rollback(1 + random(4));
    await chain.add(random(2) ? [[`r${round}`, random(2) ? A : B, String(1 + random(1000)), '0']] : []);
    if (random(3) === 0) await sleep(random(15));
  }
  done = true;
  const states = await followers;
  for (const [index, addresses] of [[A], [A, B], [B]].entries()) {
    const expected = chain.blocks.filter(b => b.height > origin.height).map(b => [b.height, b.hash, b.moves
      .filter(m => addresses.includes(m[1])).map(m => [id(m[0]), m[2]])]);
    const got = [...states[index].blocks.values()].sort((a, b) => a.height - b.height)
      .map(b => [b.height, b.hash, b.transactions.map(tx => [tx.txid, tx.addresses[0].receivedZat])]);
    assert.deepEqual(got, expected);
    const tip = chain.blocks.at(-1).height;
    for (const [height, , moves] of expected) {
      if (height <= tip - 2) for (const [txid] of moves) assert.equal(states[index].confirmed.get(txid), height);
    }
  }
  assert.deepEqual(errors, []);
});
