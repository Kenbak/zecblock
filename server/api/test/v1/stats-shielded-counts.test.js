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
    `);
  });

  after(async () => {
    await client.query('ROLLBACK');
    await client.end();
  });

  test('simple count includes Ironwood and counts each canonical transaction once', async () => {
    assert.deepEqual(await getShieldedCountSimple(client, since), { since, totalShielded: 12 });
  });

  test('detailed counts partition every combination of the three pools', async () => {
    const result = await getShieldedCountSince(client, since);
    assert.deepEqual(result.breakdown, {
      saplingOnly: 3, orchardOnly: 3, ironwoodOnly: 2, bothPools: 1, ironwoodMixed: 3,
    });
    assert.equal(Object.values(result.breakdown).reduce((sum, count) => sum + count, 0), result.totalShielded);
    assert.equal(result.fullyShielded, 7);
    assert.equal(result.partiallyShielded, 5);
    assert.deepEqual(result.timeRange, {
      firstTx: '2026-07-01T23:30:00.000Z',
      lastTx: '2026-07-03T00:00:00.000Z',
    });
  });

  test('a shielded mining reward counts toward the total but cannot be fully shielded', async () => {
    const result = await getShieldedCountSince(client, '2026-07-03');
    assert.equal(result.totalShielded, 1);
    assert.equal(result.fullyShielded, 0);
    assert.equal(result.partiallyShielded, 1);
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
