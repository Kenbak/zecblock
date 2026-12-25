'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { planMerge, readCospends, applyCospends, readProgress } = require('../lib/address-clusters');
const { clusterFreshness } = require('../jobs/check-analytics-completeness');

test('the largest group keeps its id and known links add nothing', () => {
  const known = new Map([['a', 1], ['b', 1], ['c', 2], ['d', 2], ['e', 2]]);
  const sizes = new Map([[1, 2], [2, 3]]);
  assert.deepEqual(planMerge([['a', 'b']], known, sizes, 3), { inserts: [], moves: [], counts: [] });
  assert.deepEqual(planMerge([['a', 'c', 'x'], ['y', 'z']], known, sizes, 3),
    { inserts: [['x', 2], ['y', 3], ['z', 3]], moves: [[1, 2]], counts: [[2, 6], [3, 2]] });
  // x joins one member of each group in separate transactions.
  assert.deepEqual(planMerge([['b', 'x'], ['x', 'e']], known, sizes, 3).counts, [[2, 6]]);
});

test('a stalled job is unhealthy, a database without one is not', async () => {
  const db = (rows) => ({ query: async () => ({ rows }) });
  assert.equal((await clusterFreshness(db([{ value: '10', age_hours: 0.1 }]))).healthy, true);
  assert.equal((await clusterFreshness(db([{ value: '10', age_hours: 3 }]))).healthy, false);
  assert.equal((await clusterFreshness(db([]))).healthy, true);
});

test('the job finishes without a read replica', () => {
  const { spawnSync } = require('node:child_process');
  const path = require('node:path');
  // A pg Pool that, like the real one, makes callers wait once `max` clients are out.
  const run = `
    const Module = require('node:module');
    const load = Module._load;
    class Pool {
      constructor({ max }) { this.free = max; }
      async query(sql) {
        if (this.free < 1) return new Promise(() => {});
        if (/pg_try_advisory_lock/.test(sql)) return { rows: [{ acquired: true }] };
        if (/MAX\\(block_height\\)/.test(sql)) return { rows: [{ tip: 5 }] };
        return { rows: [] };
      }
      async connect() {
        this.free--;
        return { query: (sql) => new Pool({ max: 1 }).query(sql), release: () => { this.free++; } };
      }
      async end() {}
    }
    Module._load = (id, ...rest) => (id === 'pg' ? { Pool } : id === 'dotenv' ? { config() {} } : load(id, ...rest));
    process.argv = [process.argv[0], 'job', '--from=0'];
    require(${JSON.stringify(path.join(__dirname, '../jobs/compute-address-clusters.js'))});`;
  const env = { ...process.env, REPLICA_DB_HOST: '' };
  const { stdout, stderr } = spawnSync(process.execPath, ['-e', run], { env, encoding: 'utf8', timeout: 20000 });
  assert.match(stdout, /Address groups through block/, stderr);
});

test('adding blocks step by step equals grouping the whole chain at once', { skip: !process.env.ADDRESS_TEST_DATABASE_URL }, async (t) => {
  const { Client } = require('pg');
  const db = new Client({ connectionString: process.env.ADDRESS_TEST_DATABASE_URL });
  await db.connect();
  t.after(() => db.end());
  await db.query(`
    CREATE TEMP TABLE transactions(txid text PRIMARY KEY, block_height integer, vin_count integer);
    CREATE TEMP TABLE transaction_inputs(txid text, vout_index integer, address text);
    CREATE TEMP TABLE address_clusters(address text PRIMARY KEY, cluster_id bigint NOT NULL, updated_at timestamptz DEFAULT now());
    CREATE TEMP TABLE address_cluster_meta(cluster_id bigint PRIMARY KEY, member_count integer NOT NULL DEFAULT 0, updated_at timestamptz DEFAULT now());
    CREATE TEMP TABLE indexer_state(key text PRIMARY KEY, value text NOT NULL, updated_at timestamptz DEFAULT now());`);
  let seed = 7;
  const random = (n) => { seed = (seed * 1103515245 + 12345) % 2147483648; return Math.floor(seed / 65536) % n; };
  const all = [];
  for (let height = 1; height <= 400; height++) {
    const inputs = Array.from({ length: 1 + random(3) }, () => (random(12) === 0 ? null : `t${random(900)}`));
    await db.query('INSERT INTO transactions VALUES ($1, $2, $3)', [`tx${height}`, height, inputs.length]);
    for (const [index, address] of inputs.entries()) await db.query('INSERT INTO transaction_inputs VALUES ($1, $2, $3)', [`tx${height}`, index, address]);
    const distinct = [...new Set(inputs.filter(Boolean))];
    if (distinct.length > 1) all.push(distinct);
  }
  for (let from = 1; from <= 400; from += 37) {
    const to = Math.min(from + 36, 400);
    await applyCospends(db, await readCospends(db, from, to), to);
  }
  assert.equal(await readProgress(db), 400);

  // Reference: grow each group until nothing changes.
  const reference = new Map();
  for (const list of all) {
    const merged = new Set(list.flatMap((address) => [...(reference.get(address) || [address])]));
    for (const address of merged) reference.set(address, merged);
  }
  const groups = async () => (await db.query('SELECT array_agg(address) AS m FROM address_clusters GROUP BY cluster_id')).rows
    .map((row) => row.m.sort().join()).sort();
  const expected = [...new Set(reference.values())].map((set) => [...set].sort().join()).sort();
  assert.ok(expected.length > 20);
  assert.deepEqual(await groups(), expected);
  const { rows: wrong } = await db.query(`SELECT * FROM (SELECT cluster_id, COUNT(*) AS n FROM address_clusters GROUP BY 1) c
    FULL JOIN address_cluster_meta m USING (cluster_id) WHERE n IS DISTINCT FROM member_count`);
  assert.deepEqual(wrong, []);

  // Reading the same blocks again changes nothing; a failed step leaves nothing behind.
  assert.deepEqual(await applyCospends(db, await readCospends(db, 1, 400), 400), { added: 0, merged: 0 });
  await db.query('DELETE FROM address_cluster_meta WHERE cluster_id = (SELECT cluster_id FROM address_clusters LIMIT 1)');
  await assert.rejects(applyCospends(db, [...all, ['n1', 'n2']], 500), /no size/);
  assert.deepEqual([await readProgress(db), await groups()], [400, expected]);
});
