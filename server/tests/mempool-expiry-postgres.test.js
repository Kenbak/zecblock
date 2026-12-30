'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const express = require('express');
const { Pool } = require('pg');
const { recordExpiry, readExpiry } = require('../api/lib/mempool-expiry');
const { pruneReceipts } = require('../lib/confirmation-waits-compute');
const { injectDependencies } = require('../api/routes/transactions/_helpers');
const mempoolRouter = require('../api/routes/transactions/tx-mempool');

const migration = (name) => fs.readFileSync(path.join(__dirname, '../deploy/migrations', name), 'utf8');
const txid = (n) => n.toString(16).padStart(64, 'e');

async function withDatabase(fn) {
  const connection = process.env.TEST_ACTIVITY_DATABASE_URL;
  const admin = new Pool(connection ? { connectionString: connection } : { host: '/tmp', database: 'postgres' });
  const name = `mempool_expiry_${process.pid}_${Date.now()}`;
  let db;
  try {
    await admin.query(`CREATE DATABASE ${name}`);
    const url = connection ? new URL(connection) : null; if (url) url.pathname = `/${name}`;
    db = new Pool({ ...(url ? { connectionString: url.toString() } : { host: '/tmp', database: name }), max: 1 });
    await db.query(`CREATE TABLE blocks(height bigint PRIMARY KEY); CREATE TABLE transactions(txid text PRIMARY KEY);
      INSERT INTO blocks VALUES (100)`);
    await fn(db);
  } finally {
    if (db) await db.end();
    await admin.query(`DROP DATABASE IF EXISTS ${name}`).catch(() => {});
    await admin.end();
  }
}

async function lookup(db, id, mempool = [], rpc = null) {
  const app = express();
  app.locals.pool = db;
  app.locals.callZebraRPC = rpc ?? (async (method) => (method === 'getrawmempool' ? mempool
    : { txid: id, hex: '00', vin: [], vout: [], version: 5, locktime: 0, expiryheight: 140 }));
  app.use(injectDependencies, mempoolRouter);
  const server = await new Promise((done) => { const s = app.listen(0, '127.0.0.1', () => done(s)); });
  try {
    const res = await fetch(`http://127.0.0.1:${server.address().port}/api/mempool/tx/${id}`);
    assert.equal(res.status, 200);
    return await res.json();
  } finally {
    await new Promise((done) => server.close(done));
  }
}

test('expiry is saved on arrival and reported once the chain is past it', async () => withDatabase(async (db) => {
  // Before the migration the lookup keeps working.
  assert.deepEqual(await lookup(db, txid(1)), { success: true, inMempool: false, expiry: null });
  await db.query(migration('069_mempool_expiries.sql'));
  await db.query(migration('069_mempool_expiries.sql'));

  assert.equal(await recordExpiry(db, txid(1), 100), true);
  assert.equal(await recordExpiry(db, txid(1), 999), true); // a re-admission keeps the first row
  for (const none of [0, undefined, null, -1, 1.5]) assert.equal(await recordExpiry(db, txid(2), none), false);
  assert.equal(await recordExpiry(db, 'nope', 100), false);

  // Height 100 can still hold a transaction that expires at 100.
  assert.deepEqual(await readExpiry(db, txid(1)), { height: 100, expired: false });
  assert.deepEqual((await lookup(db, txid(1))).expiry, { height: 100, expired: false });

  // The shared list missed it, but the node holds it: pending, not "left".
  let lists = 0;
  const lateArrival = await lookup(db, txid(1), [], async (method) => (method === 'getrawmempool'
    ? (lists++ ? [txid(1)] : []) : { txid: txid(1), hex: '00', vin: [], vout: [], version: 5, expiryheight: 100 }));
  assert.equal(lateArrival.inMempool, true);
  // When the node cannot confirm it left, no expiry is claimed.
  lists = 0;
  const outage = await lookup(db, txid(1), [], async () => { if (lists++) throw new Error('down'); return []; });
  assert.deepEqual(outage, { success: true, inMempool: false, expiry: null });

  // Other networks have no table, so nothing is queried.
  const network = process.env.ZCASH_NETWORK;
  process.env.ZCASH_NETWORK = 'testnet';
  try {
    const unused = { query: () => assert.fail('queried') };
    assert.equal(await readExpiry(unused, txid(1)), null);
    assert.equal(await recordExpiry(unused, txid(1), 100), false);
  } finally {
    if (network === undefined) delete process.env.ZCASH_NETWORK; else process.env.ZCASH_NETWORK = network;
  }

  await db.query('INSERT INTO blocks VALUES (101)');
  assert.deepEqual((await lookup(db, txid(1))).expiry, { height: 100, expired: true });
  assert.equal((await lookup(db, txid(2))).expiry, null);

  // Pending again: its details carry the expiry, and nothing says it expired.
  const pending = await lookup(db, txid(1).toUpperCase(), [txid(1)]);
  assert.equal(pending.inMempool, true);
  assert.equal(pending.transaction.expiryHeight, 140);
  assert.equal(pending.expiry, undefined);

  // Any index record, also a reorganized one, wins over the expiry.
  await db.query('INSERT INTO transactions VALUES ($1)', [txid(1)]);
  assert.equal(await readExpiry(db, txid(1)), null);
}));

test('the API role may add expiries but not change or delete them', async (t) => withDatabase(async (db) => {
  const roles = ['zecblock_api', 'zecblock_capture_ext_test'];
  const { rows } = await db.query('SELECT rolname FROM pg_roles WHERE rolname = ANY($1)', [roles]);
  if (rows.length) return t.skip('this server already has these roles');
  // One client: the pool drops a connection after an error, and SET ROLE with it.
  const client = await db.connect();
  try {
    for (const r of roles) await client.query(`CREATE ROLE ${r}`);
    await client.query(`GRANT SELECT ON blocks, transactions TO ${roles.join(', ')}`);
    await client.query(migration('069_mempool_expiries.sql'));
    await client.query('SET ROLE zecblock_api');
    assert.equal(await recordExpiry(client, txid(3), 50), true);
    assert.equal(await recordExpiry(client, txid(3), 50), true);
    assert.deepEqual(await readExpiry(client, txid(3)), { height: 50, expired: true });
    await assert.rejects(client.query('UPDATE mempool_expiries SET expiry_height = 1'), /permission denied/);
    await assert.rejects(client.query('DELETE FROM mempool_expiries'), /permission denied/);
    await client.query('RESET ROLE');
    await client.query('SET ROLE zecblock_capture_ext_test');
    await assert.rejects(client.query('SELECT * FROM mempool_expiries'), /permission denied/);
  } finally {
    await client.query('RESET ROLE');
    await client.query(`DROP OWNED BY ${roles.join(', ')}`);
    for (const r of roles) await client.query(`DROP ROLE ${r}`);
    client.release();
  }
}));

test('expiries are pruned after 90 days', async () => withDatabase(async (db) => {
  await db.query(migration('063_mempool_waits.sql'));
  await pruneReceipts(db, { network: 'testnet' }); // no table on testnet
  await db.query(migration('069_mempool_expiries.sql'));
  await recordExpiry(db, txid(4), 50);
  await recordExpiry(db, txid(5), 50);
  await db.query("UPDATE mempool_expiries SET received_at = now() - interval '91 days' WHERE txid = $1", [txid(4)]);
  await pruneReceipts(db, { network: 'mainnet' });
  assert.deepEqual((await db.query('SELECT txid FROM mempool_expiries')).rows, [{ txid: txid(5) }]);
}));
