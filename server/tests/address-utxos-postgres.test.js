'use strict';

// PostgreSQL fixture for GET /api/address/:address/utxos. The fixture writes
// outputs and inputs, then derives spend marks, the movement ledger and the
// address summary the way the Rust indexer does, so the invariant
// "sum of confirmed UTXOs == confirmed balance of /api/address/:address"
// is checked against the real handlers, including after a reorg.

const test = require('node:test');
const assert = require('node:assert/strict');
const { once } = require('node:events');
const express = require('express');

const txid = n => n.toString(16).padStart(64, '0');

// Base58Check of version bytes + a 20-byte hash, written independently of
// the API's decoder so derived scripts are checked against known hashes.
function encodeAddress(version, hashByte) {
  const { createHash } = require('node:crypto');
  const payload = Buffer.concat([Buffer.from(version, 'hex'), Buffer.alloc(20, hashByte)]);
  const checksum = createHash('sha256').update(createHash('sha256').update(payload).digest()).digest().subarray(0, 4);
  const alphabet = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
  let number = BigInt(`0x${Buffer.concat([payload, checksum]).toString('hex')}`);
  let encoded = '';
  while (number > 0n) { encoded = alphabet[Number(number % 58n)] + encoded; number /= 58n; }
  return encoded;
}

// Per network: A is P2PKH (hash 0x11..), B is P2SH (hash 0x22..), and the
// scripts the indexer stores for them.
const NETWORKS = {
  mainnet: { p2pkh: '1cb8', p2sh: '1cbd', prefixes: ['t1', 't3'] },
  testnet: { p2pkh: '1d25', p2sh: '1cba', prefixes: ['tm', 't2'] },
};
function fixtureAddresses(network) {
  const { p2pkh, p2sh } = NETWORKS[network];
  return {
    A: encodeAddress(p2pkh, 0x11),
    B: encodeAddress(p2sh, 0x22),
    unused: encodeAddress(p2pkh, 0x07),
    scriptA: `76a914${'11'.repeat(20)}88ac`,
    scriptB: `a914${'22'.repeat(20)}87`,
  };
}

const SCHEMA = `
  CREATE TEMP TABLE blocks(height bigint PRIMARY KEY, hash text NOT NULL);
  CREATE TEMP TABLE transactions(
    txid text PRIMARY KEY, block_height bigint NOT NULL, block_hash text NOT NULL, tx_index integer,
    block_time bigint NOT NULL, is_coinbase boolean DEFAULT false, size integer DEFAULT 250,
    has_sapling boolean DEFAULT false, has_orchard boolean DEFAULT false, has_ironwood boolean DEFAULT false);
  CREATE TEMP TABLE transaction_outputs(
    txid text NOT NULL, vout_index integer NOT NULL, value bigint, script_pubkey text, address text,
    spent boolean DEFAULT false, spent_txid text, spent_at timestamp, created_at timestamp DEFAULT now(),
    script_type text, PRIMARY KEY (txid, vout_index));
  CREATE INDEX ON transaction_outputs(address) WHERE address IS NOT NULL;
  CREATE INDEX ON transaction_outputs(spent);
  CREATE TEMP TABLE transaction_inputs(
    txid text NOT NULL, vout_index integer NOT NULL, prev_txid text, prev_vout integer, address text,
    value bigint, coinbase boolean DEFAULT false, PRIMARY KEY (txid, vout_index));
  CREATE TEMP TABLE address_transactions(
    address text NOT NULL, txid text NOT NULL, block_height integer NOT NULL, tx_index integer DEFAULT 0 NOT NULL,
    block_time bigint, is_input boolean DEFAULT false, is_output boolean DEFAULT false,
    value_in bigint DEFAULT 0, value_out bigint DEFAULT 0, PRIMARY KEY (address, block_height, tx_index, txid));
  CREATE TEMP TABLE addresses(
    address text PRIMARY KEY, balance bigint NOT NULL, total_received bigint NOT NULL, total_sent bigint NOT NULL,
    tx_count integer NOT NULL, first_seen bigint, last_seen bigint);
  CREATE TEMP TABLE address_labels(address text PRIMARY KEY, label text, category text, description text, verified boolean, logo_url text);
`;

// Spend marks, ledger and summaries are derived from outputs/inputs exactly
// as the indexer's shared paths do (rebuild from the ledger, never deltas).
const DERIVE = `
  UPDATE transaction_outputs o SET spent = false, spent_txid = NULL, spent_at = NULL;
  UPDATE transaction_outputs o SET spent = true, spent_txid = i.txid, spent_at = to_timestamp(t.block_time)
    FROM transaction_inputs i JOIN transactions t ON t.txid = i.txid
    WHERE i.prev_txid = o.txid AND i.prev_vout = o.vout_index;
  DELETE FROM address_transactions;
  INSERT INTO address_transactions(address, txid, block_height, tx_index, block_time, is_input, is_output, value_in, value_out)
    SELECT m.address, m.txid, t.block_height, COALESCE(t.tx_index, 0), t.block_time,
           SUM(m.value_in) > 0, SUM(m.value_out) > 0, SUM(m.value_in), SUM(m.value_out)
    FROM (
      SELECT address, txid, 0::bigint AS value_in, value AS value_out FROM transaction_outputs WHERE address IS NOT NULL
      UNION ALL
      SELECT address, txid, value, 0 FROM transaction_inputs WHERE address IS NOT NULL
    ) m JOIN transactions t ON t.txid = m.txid
    GROUP BY m.address, m.txid, t.block_height, t.tx_index, t.block_time;
  DELETE FROM addresses;
  INSERT INTO addresses(address, balance, total_received, total_sent, tx_count, first_seen, last_seen)
    SELECT address, SUM(value_out) - SUM(value_in), SUM(value_out), SUM(value_in), COUNT(DISTINCT txid), MIN(block_time), MAX(block_time)
    FROM address_transactions GROUP BY address;
`;

// The partial index of Rust migration 064, as production has it. The handler
// must return the same results without it, only by a slower plan.
const UNSPENT_INDEX_DDL = `CREATE INDEX idx_tx_outputs_unspent_by_address ON transaction_outputs (address, txid, vout_index)
  INCLUDE (value) WHERE spent = false AND address IS NOT NULL`;

async function seed(db, { A, B, scriptA, scriptB }, { indexed }) {
  await db.query(SCHEMA);
  if (indexed) await db.query(UNSPENT_INDEX_DDL);
  // 40 blocks; block h has coinbase tx (index 0) paying A, and from h=5 a
  // spend tx (index 1) that spends the coinbase of h-4 back to A (vout 0, 3/4)
  // and to B (vout 1, 1/4). Some values exceed 2^53 to prove string handling.
  // Scripts are stored for odd heights and left NULL for even heights, as
  // older index rows are, so derivation is compared with stored scripts.
  let n = 1;
  for (let h = 1; h <= 40; h++) {
    await db.query('INSERT INTO blocks VALUES ($1, $2)', [h, `hash-${h}`]);
    const cb = txid(n++);
    await db.query('INSERT INTO transactions(txid, block_height, block_hash, tx_index, block_time, is_coinbase) VALUES ($1,$2,$3,0,$4,true)', [cb, h, `hash-${h}`, 1_700_000_000 + h * 25]);
    const value = h % 7 === 0 ? '9007199254740993' : String(100_000_000 + h);
    await db.query('INSERT INTO transaction_outputs(txid, vout_index, value, script_pubkey, address, script_type) VALUES ($1,0,$2,$3,$4,$5)',
      [cb, value, h % 2 ? scriptA : null, A, 'pubkeyhash']);
    await db.query('INSERT INTO transaction_inputs(txid, vout_index, coinbase) VALUES ($1, 0, true)', [cb]);
    if (h >= 5 && h % 3 !== 0) {
      const spend = txid(n++);
      const { rows: [prev] } = await db.query(
        `SELECT o.txid, o.value FROM transaction_outputs o JOIN transactions t ON t.txid = o.txid
         WHERE t.block_height = $1 AND t.tx_index = 0`, [h - 4]);
      await db.query('INSERT INTO transactions(txid, block_height, block_hash, tx_index, block_time) VALUES ($1,$2,$3,1,$4)', [spend, h, `hash-${h}`, 1_700_000_000 + h * 25]);
      await db.query('INSERT INTO transaction_inputs(txid, vout_index, prev_txid, prev_vout, address, value) VALUES ($1,0,$2,0,$3,$4)', [spend, prev.txid, A, prev.value]);
      const total = BigInt(prev.value);
      const toB = total / 4n;
      await db.query('INSERT INTO transaction_outputs(txid, vout_index, value, script_pubkey, address, script_type) VALUES ($1,0,$2,$3,$4,$5), ($1,1,$6,$7,$8,$5)',
        [spend, String(total - toB - 1000n), h % 2 ? scriptA : null, A, 'pubkeyhash', String(toB), h % 2 ? scriptB : null, B]);
      await db.query("UPDATE transaction_outputs SET script_type = 'scripthash' WHERE txid = $1 AND vout_index = 1", [spend]);
    }
  }
  await db.query(DERIVE);
}

async function startApp(db) {
  // The handlers take one client from the pool; the temp tables live on it.
  const pool = { connect: async () => ({ query: (sql, params) => db.query(sql, params), release() {} }), query: (sql, params) => db.query(sql, params) };
  delete require.cache[require.resolve('../api/routes/address')];
  const router = require('../api/routes/address');
  const app = express();
  app.locals.pool = pool;
  app.use(router);
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const base = `http://127.0.0.1:${server.address().port}`;
  return { base, close: () => new Promise(resolve => server.close(resolve)) };
}

async function getJson(url) {
  const response = await fetch(url);
  return { status: response.status, headers: response.headers, body: await response.json() };
}

async function allUtxos(base, address, limit) {
  const pages = [];
  let cursor = null;
  do {
    const query = new URLSearchParams({ limit: String(limit), ...(cursor ? { cursor } : {}) });
    const { status, body } = await getJson(`${base}/api/address/${address}/utxos?${query}`);
    assert.equal(status, 200, JSON.stringify(body));
    pages.push(body);
    cursor = body.pagination.nextCursor;
  } while (cursor);
  return pages;
}

const outpoint = item => `${item.txid}:${item.vout}`;

for (const network of Object.keys(NETWORKS)) for (const indexed of [true, false]) test(`PostgreSQL UTXOs (${network}, ${indexed ? 'with' : 'without'} the unspent index): canonical unspent set, exact sums equal to the address balance, scripts, pagination and reorgs`, {
  skip: !process.env.ADDRESS_TEST_DATABASE_URL,
}, async t => {
  const fixture = fixtureAddresses(network);
  const { A: ADDR_A, B: ADDR_B } = fixture;
  assert.deepEqual([ADDR_A.slice(0, 2), ADDR_B.slice(0, 2)], NETWORKS[network].prefixes);
  const previousNetwork = process.env.NETWORK;
  process.env.NETWORK = network;
  t.after(() => { if (previousNetwork === undefined) delete process.env.NETWORK; else process.env.NETWORK = previousNetwork; });
  const { Client } = require('pg');
  const db = new Client({ connectionString: process.env.ADDRESS_TEST_DATABASE_URL });
  await db.connect();
  t.after(() => db.end());
  await seed(db, fixture, { indexed });
  const app = await startApp(db);
  t.after(() => app.close());

  // Plans, inside a transaction that is rolled back. Filler outputs of other
  // addresses give the planner production-like proportions (the fixture
  // alone is small enough that any plan is cheap). With the index, a page is
  // an ordered range scan of it with the cursor as an index condition, and the
  // totals read only that index. Without it, the address's candidates are
  // collected and sorted; the primary key is never walked.
  const { TIP_SQL, TOTALS_SQL, utxoPageSql } = require('../api/lib/address-utxos');
  assert.equal((await db.query(TIP_SQL)).rows[0].has_unspent_index, indexed);
  await db.query('BEGIN');
  await db.query(`INSERT INTO transaction_outputs(txid, vout_index, value, address, spent, script_type)
    SELECT md5(g::text) || md5((g + 1)::text), 0, g, 'filler' || (g % 997), g % 3 = 0, 'pubkeyhash'
    FROM generate_series(1, 30000) g`);
  await db.query('ANALYZE transaction_outputs');
  const explain = async (sql, params) => (await db.query(`EXPLAIN ${sql}`, params)).rows.map(row => row['QUERY PLAN']).join('\n');
  for (const cursor of [null, { txid: txid(5), vout: 0 }]) {
    const page = utxoPageSql({ address: ADDR_A, cursor, limit: 3, indexed });
    const plan = await explain(page.sql, page.params);
    assert.doesNotMatch(plan, /transaction_outputs_pkey/, plan);
    if (indexed) {
      // LIMIT directly over the index scan: rows come out in order, unsorted.
      assert.match(plan, /Limit[^\n]*\n\s*->\s+Index (Only )?Scan using idx_tx_outputs_unspent_by_address/, plan);
      if (cursor) assert.match(plan, /Index Cond: .*ROW\((o\.)?txid, (o\.)?vout_index\) > ROW/, plan);
    } else {
      assert.match(plan, /CTE candidates/, plan);
    }
  }
  const totalsPlan = await explain(TOTALS_SQL, [ADDR_A]);
  // Index-only on production, where autovacuum keeps the visibility map
  // current; this unvacuumed fixture may read it through a bitmap instead.
  if (indexed) assert.match(totalsPlan, /(Index Only Scan using|Bitmap Index Scan on) idx_tx_outputs_unspent_by_address/, totalsPlan);
  assert.doesNotMatch(totalsPlan, /transactions/, totalsPlan);
  await db.query('ROLLBACK');

  for (const address of [ADDR_A, ADDR_B]) {
    const summary = await getJson(`${app.base}/api/address/${address}`);
    assert.equal(summary.status, 200);
    const pages = await allUtxos(app.base, address, 7);
    const items = pages.flatMap(page => page.utxos);
    const sum = items.reduce((total, item) => total + BigInt(item.valueZat), 0n);

    // The invariant: every page reports the full set, and it equals the balance.
    assert.equal(sum.toString(), summary.body.balanceZat, address);
    for (const page of pages) {
      assert.equal(page.totalValueZat, summary.body.balanceZat);
      assert.equal(page.totalCount, items.length);
      assert.equal(page.basis, 'confirmed');
      assert.equal(page.snapshotHeight, 40);
      assert.equal(page.snapshotHash, 'hash-40');
    }

    // Exactly the outputs that no input spends, each once, in (txid, vout) order.
    const { rows: expected } = await db.query(
      `SELECT o.txid, o.vout_index, o.value::text AS value, t.block_height FROM transaction_outputs o
       JOIN transactions t ON t.txid = o.txid
       WHERE o.address = $1 AND NOT EXISTS (SELECT 1 FROM transaction_inputs i WHERE i.prev_txid = o.txid AND i.prev_vout = o.vout_index)
       ORDER BY o.txid, o.vout_index`, [address]);
    assert.deepEqual(items.map(i => [i.txid, i.vout, i.valueZat, i.height]), expected.map(r => [r.txid, r.vout_index, r.value, Number(r.block_height)]));
    assert.equal(new Set(items.map(i => `${i.txid}:${i.vout}`)).size, items.length);
    for (const item of items) {
      assert.equal(item.confirmations, 40 - item.height + 1);
      assert.match(item.valueZat, /^[0-9]+$/);
    }
  }

  // Values above 2^53 stay exact; a missing stored script is null, never invented.
  const aItems = (await allUtxos(app.base, ADDR_A, 1000)).flatMap(page => page.utxos);
  assert(aItems.some(item => item.valueZat === '9007199254740993'));
  assert.equal(aItems.find(item => item.height === 2).coinbase, true);
  assert.equal(aItems.find(item => !item.coinbase).coinbase, false);

  // Scripts: stored rows return the indexed script; NULL rows return the
  // script derived from the address, which equals what the indexer stores.
  const bItems = (await allUtxos(app.base, ADDR_B, 1000)).flatMap(page => page.utxos);
  for (const [items, script] of [[aItems, fixture.scriptA], [bItems, fixture.scriptB]]) {
    assert(items.some(item => item.height % 2) && items.some(item => item.height % 2 === 0));
    for (const item of items) {
      assert.equal(item.scriptPubKey, script, `${item.height}:${item.vout}`);
      assert.equal(item.scriptPubKeySource, item.height % 2 ? 'stored' : 'derived');
    }
  }

  // Default and maximum page sizes; the last page has no cursor.
  const single = await getJson(`${app.base}/api/address/${ADDR_A}/utxos`);
  assert.equal(single.body.pagination.limit, 100);
  assert.equal(single.body.pagination.hasNext, false);
  assert.equal(single.body.pagination.nextCursor, null);
  assert.equal(single.headers.get('cache-control'), 'public, max-age=10');

  // An address with no history is an empty set with a zero balance.
  const empty = await getJson(`${app.base}/api/address/${fixture.unused}/utxos`);
  assert.equal(empty.status, 200);
  assert.deepEqual([empty.body.totalCount, empty.body.totalValueZat, empty.body.utxos], [0, '0', []]);

  // A cursor from another address is rejected.
  const pagesB = await allUtxos(app.base, ADDR_B, 2);
  const crossed = await getJson(`${app.base}/api/address/${ADDR_A}/utxos?cursor=${pagesB[0].pagination.nextCursor}`);
  assert.equal(crossed.status, 400);
  assert.equal(crossed.body.code, 'UTXO_CURSOR_INVALID');

  // A cursor of the first (newest-first) version is refused, not reinterpreted.
  const v2 = JSON.parse(Buffer.from(pagesB[0].pagination.nextCursor, 'base64url').toString());
  const v1 = Buffer.from(JSON.stringify({ v: 1, a: v2.a, h: 30, i: 1, t: v2.t, o: v2.o })).toString('base64url');
  const stale = await getJson(`${app.base}/api/address/${ADDR_B}/utxos?cursor=${v1}`);
  assert.equal(stale.status, 400);
  assert.equal(stale.body.code, 'UTXO_CURSOR_INVALID');
  assert.match(stale.body.error, /earlier version/);

  // Reorg at height 38, as the indexer rolls back: spends by orphaned
  // transactions are cleared, orphan outputs and transactions are deleted,
  // and summaries are rebuilt from the surviving ledger.
  await db.query(`
    UPDATE transaction_outputs SET spent = false, spent_txid = NULL, spent_at = NULL
      WHERE spent_txid IN (SELECT txid FROM transactions WHERE block_height >= 38);
    DELETE FROM transaction_inputs WHERE txid IN (SELECT txid FROM transactions WHERE block_height >= 38);
    DELETE FROM transaction_outputs WHERE txid IN (SELECT txid FROM transactions WHERE block_height >= 38);
    DELETE FROM transactions WHERE block_height >= 38;
    DELETE FROM blocks WHERE height >= 38;
  `);
  await db.query(DERIVE);
  for (const address of [ADDR_A, ADDR_B]) {
    const summary = await getJson(`${app.base}/api/address/${address}`);
    const pages = await allUtxos(app.base, address, 5);
    const items = pages.flatMap(page => page.utxos);
    assert.equal(items.reduce((total, item) => total + BigInt(item.valueZat), 0n).toString(), summary.body.balanceZat);
    assert(items.every(item => item.height <= 37));
    assert.equal(pages[0].snapshotHeight, 37);
  }
  // The coinbase of block 34 was spent at height 38; that spend was orphaned.
  const revived = (await allUtxos(app.base, ADDR_A, 1000)).flatMap(page => page.utxos).find(item => item.height === 34 && item.coinbase);
  assert(revived, 'output spent only by an orphaned transaction is unspent again');

  // Blocks arriving between pages: the keyset walk never repeats an output
  // and never skips one that stayed unspent for the whole walk. Outputs
  // created behind the cursor are not seen; ones created ahead of it are;
  // ones spent before the walk reaches them are not listed.
  const { rows: before } = await db.query(
    `SELECT txid, vout_index FROM transaction_outputs WHERE address = $1 AND spent = false ORDER BY txid, vout_index`, [ADDR_A]);
  const first = await getJson(`${app.base}/api/address/${ADDR_A}/utxos?limit=4`);
  assert.equal(first.status, 200);
  const seen = first.body.utxos.map(outpoint);
  const ahead = before.at(-1);
  assert(!seen.includes(`${ahead.txid}:${ahead.vout_index}`));
  const behindTxid = '0'.repeat(64);
  const aheadTxid = 'f'.repeat(64);
  const spender = 'e'.repeat(64);
  assert(behindTxid < first.body.utxos.at(-1).txid && aheadTxid > ahead.txid && spender > ahead.txid);
  await db.query("INSERT INTO blocks VALUES (38, 'hash-38b')");
  for (const [id, index] of [[behindTxid, 1], [aheadTxid, 2], [spender, 3]]) {
    await db.query('INSERT INTO transactions(txid, block_height, block_hash, tx_index, block_time) VALUES ($1, 38, $2, $3, $4)', [id, 'hash-38b', index, 1_700_000_000 + 38 * 25]);
  }
  await db.query(`INSERT INTO transaction_outputs(txid, vout_index, value, address, script_type) VALUES
    ($1, 0, 11, $3, 'pubkeyhash'), ($2, 0, 12, $3, 'pubkeyhash')`, [behindTxid, aheadTxid, ADDR_A]);
  // The spender takes one output already listed and the last one not yet listed.
  const [spentSeen] = first.body.utxos;
  const { rows: spentValues } = await db.query(
    'SELECT value FROM transaction_outputs WHERE (txid, vout_index) IN (($1, $2), ($3, $4))', [spentSeen.txid, spentSeen.vout, ahead.txid, ahead.vout_index]);
  await db.query(`INSERT INTO transaction_inputs(txid, vout_index, prev_txid, prev_vout, address, value) VALUES
    ($1, 0, $2, $3, $6, $7), ($1, 1, $4, $5, $6, $8)`, [spender, spentSeen.txid, spentSeen.vout, ahead.txid, ahead.vout_index, ADDR_A, spentValues[0].value, spentValues[1].value]);
  await db.query(`INSERT INTO transaction_outputs(txid, vout_index, value, address, script_type) VALUES ($1, 0, $2, $3, 'scripthash')`,
    [spender, String(BigInt(spentValues[0].value) + BigInt(spentValues[1].value)), ADDR_B]);
  await db.query(DERIVE);

  const walked = [...first.body.utxos];
  let cursor = first.body.pagination.nextCursor;
  while (cursor) {
    const page = await getJson(`${app.base}/api/address/${ADDR_A}/utxos?limit=4&cursor=${cursor}`);
    assert.equal(page.status, 200, JSON.stringify(page.body));
    assert.equal(page.body.snapshotHeight, 38);
    assert.equal(page.body.totalValueZat, (await getJson(`${app.base}/api/address/${ADDR_A}`)).body.balanceZat);
    walked.push(...page.body.utxos);
    cursor = page.body.pagination.nextCursor;
  }
  const keys = walked.map(outpoint);
  assert.equal(new Set(keys).size, keys.length, 'no output is listed twice');
  for (let i = 1; i < walked.length; i++) {
    assert(walked[i - 1].txid < walked[i].txid || (walked[i - 1].txid === walked[i].txid && walked[i - 1].vout < walked[i].vout), 'strictly ascending');
  }
  for (const row of before) {
    const key = `${row.txid}:${row.vout_index}`;
    if (key === `${ahead.txid}:${ahead.vout_index}`) assert(!keys.includes(key), 'spent before the walk reached it');
    else assert(keys.includes(key), `stayed unspent, so listed: ${key}`);
  }
  assert(keys.includes(`${spentSeen.txid}:${spentSeen.vout}`), 'listed before it was spent');
  assert(!keys.includes(`${behindTxid}:0`), 'created behind the cursor');
  assert(keys.includes(`${aheadTxid}:0`), 'created ahead of the cursor');

  // A spend mark that the ledger does not explain fails closed.
  await db.query(`UPDATE transaction_outputs SET spent = true WHERE txid = (SELECT txid FROM transactions WHERE block_height = 37 AND tx_index = 0)`);
  const inconsistent = await getJson(`${app.base}/api/address/${ADDR_A}/utxos`);
  assert.equal(inconsistent.status, 503);
  assert.equal(inconsistent.body.code, 'UTXO_INCONSISTENT');
  assert.equal(inconsistent.headers.get('cache-control'), 'no-store');
});
