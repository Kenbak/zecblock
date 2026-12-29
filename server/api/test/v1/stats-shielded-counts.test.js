const { describe, test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { Client } = require('pg');
const {
  getShieldedCountSimple,
  getShieldedCountSince,
  getShieldedCountDaily,
} = require('../../stats-queries');

const connectionString = process.env.TEST_ACTIVITY_DATABASE_URL;
describe('shielded transaction counts', { skip: !connectionString }, () => {
  const client = new Client({ connectionString });
  const since = '2026-07-01';

  before(async () => {
    await client.connect();
    await client.query(`
      BEGIN;
      SET LOCAL TIME ZONE 'Europe/Berlin';
      SET LOCAL search_path = pg_temp;
      CREATE TEMP TABLE blocks (height int, hash text, block_time bigint);
      INSERT INTO blocks VALUES
        (1, 'a', EXTRACT(EPOCH FROM TIMESTAMPTZ '2026-07-01 23:30Z')),
        (2, 'b', EXTRACT(EPOCH FROM TIMESTAMPTZ '2026-07-02 00:00Z')),
        (3, 'c', EXTRACT(EPOCH FROM TIMESTAMPTZ '2026-07-03 00:00Z'));
      CREATE TEMP TABLE transactions AS
      SELECT row_number() OVER () AS txid, b.block_time, tx.*,
        sapling_spend_count > 0 OR sapling_output_count > 0 AS has_sapling,
        orchard_actions > 0 AS has_orchard,
        ironwood_actions > 0 AS has_ironwood
      FROM (VALUES
        -- Sapling spends and outputs can occur independently.
        (1, 'a', 1, 1, 0, 0, 0, 0, false),
        (1, 'a', 1, 0, 0, 0, 0, 0, false),
        (1, 'a', 0, 1, 0, 0, 0, 0, false),
        (1, 'a', 0, 0, 2, 0, 0, 0, false),
        (1, 'a', 0, 0, 2, 0, 1, 0, false),
        (1, 'a', 0, 0, 2, 0, 0, 1, false),
        (1, 'a', 1, 1, 2, 0, 0, 0, false),
        -- Ironwood alone and with every other pool combination.
        (2, 'b', 0, 0, 0, 2, 0, 0, false),
        (2, 'b', 1, 1, 0, 2, 0, 0, false),
        (2, 'b', 0, 0, 2, 2, 0, 0, false),
        (2, 'b', 1, 1, 2, 2, 0, 0, false),
        (2, 'b', 0, 0, 0, 0, 1, 1, false),
        (2, 'orphan', 0, 0, 2, 0, 0, 0, false),
        (3, 'c', 0, 0, 0, 1, 1, 0, true)
      ) AS tx(block_height, block_hash, sapling_spend_count, sapling_output_count,
              orchard_actions, ironwood_actions, vin_count, vout_count, is_coinbase)
      JOIN blocks b ON b.height = tx.block_height;
      -- A coinbase input is included in vin_count but has no transparent input row.
      CREATE TEMP TABLE transaction_inputs AS
        SELECT txid FROM transactions WHERE vin_count > 0 AND NOT is_coinbase;
      CREATE TEMP TABLE transaction_outputs AS
        SELECT txid FROM transactions WHERE vout_count > 0;
      -- Post-quantum entries are stored as rows but not counted in vin_count or vout_count.
      ALTER TABLE transactions ADD COLUMN version int DEFAULT 6;
      INSERT INTO blocks VALUES (4, 'd', EXTRACT(EPOCH FROM TIMESTAMPTZ '2026-07-05 12:00Z'));
      INSERT INTO transactions (txid, block_time, block_height, block_hash, sapling_spend_count,
          sapling_output_count, orchard_actions, ironwood_actions, vin_count, vout_count, is_coinbase,
          has_sapling, has_orchard, has_ironwood, version)
        SELECT v.txid, b.block_time, 4, 'd', 0, 0, v.orchard, v.ironwood, 0, 0, v.coinbase,
          false, v.orchard > 0, v.has_ironwood, 7
        FROM blocks b, (VALUES
          (101, 0, 2, false, true),
          (102, 0, 2, false, true),
          (103, 0, 2, false, true),
          (104, 0, 2, true, true),
          (105, 2, 0, false, NULL)
        ) AS v(txid, orchard, ironwood, coinbase, has_ironwood)
        WHERE b.height = 4;
      INSERT INTO transaction_inputs VALUES (101);
      INSERT INTO transaction_outputs VALUES (102);
    `);
  });

  after(async () => {
    await client.query('ROLLBACK');
    await client.end();
  });

  test('simple count includes Ironwood and counts each canonical transaction once', async () => {
    assert.deepEqual(await getShieldedCountSimple(client, since), { since, totalShielded: 17 });
  });

  test('detailed counts partition every combination of the three pools', async () => {
    const result = await getShieldedCountSince(client, since);
    assert.deepEqual(result.breakdown, {
      saplingOnly: 3, orchardOnly: 4, ironwoodOnly: 6, bothPools: 1, ironwoodMixed: 3,
    });
    assert.equal(Object.values(result.breakdown).reduce((sum, count) => sum + count, 0), result.totalShielded);
    assert.equal(result.fullyShielded, 9);
    assert.equal(result.partiallyShielded, 8);
    assert.deepEqual(result.timeRange, {
      firstTx: '2026-07-01T23:30:00.000Z',
      lastTx: '2026-07-05T12:00:00.000Z',
    });
  });

  test('a shielded mining reward counts toward the total but cannot be fully shielded', async () => {
    const later = await getShieldedCountSince(client, '2026-07-04');
    const all = await getShieldedCountSince(client, '2026-07-03');
    assert.equal(all.totalShielded - later.totalShielded, 1);
    assert.equal(all.fullyShielded - later.fullyShielded, 0);
  });

  test('post-quantum inputs or outputs make a transaction partially shielded', async () => {
    const result = await getShieldedCountSince(client, '2026-07-04');
    // Five version 7 transactions: one post-quantum input, one post-quantum
    // output, one coinbase, and two with no public side.
    assert.equal(result.totalShielded, 5);
    assert.equal(result.fullyShielded, 2);
    assert.equal(Object.values(result.breakdown).reduce((sum, count) => sum + count, 0), 5);
  });

  test('daily counts use UTC dates and exclude the upper bound', async () => {
    const result = await getShieldedCountDaily(client, since, '2026-07-03');
    assert.deepEqual(result.daily, [
      { date: '2026-07-01', count: 7 },
      { date: '2026-07-02', count: 4 },
    ]);
    assert.equal(result.totalShielded, 11);
  });
});
