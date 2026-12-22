#!/usr/bin/env node
/**
 * Incremental Turnstile Refresh
 *
 * Maintains the turnstile_daily summary table with near-real-time data.
 * Uses idempotent DELETE + recompute pattern for affected dates.
 *
 * A row's date is a UTC calendar day. The session timezone is set to UTC because
 * the production database runs in Europe/Berlin, and dates travel as text so
 * node-postgres cannot shift them.
 *
 * Modes:
 *   node refresh-turnstile.js          — incremental (new deshields + recent held re-check)
 *   node refresh-turnstile.js --sweep  — recompute the last 120 days, so outputs spent since then leave "held" (daily)
 *   node refresh-turnstile.js --rebuild [--from=YYYY-MM-DD] — recompute stored history, one month per transaction
 *
 * Cron:
 *   See server/deploy/crontab.production. The two schedules share this job's advisory lock.
 */

const { log, loadEnv, withAdvisoryLock } = require('../lib/job-utils');
loadEnv(__dirname);

const { getPool } = require('../lib/db-pool');

// This job intentionally does NOT use getReadPool(). Every query below
// (the advisory lock, the read scans that build the `ON COMMIT DROP` temp
// tables, and the final DELETE+INSERT into turnstile_daily) runs on a
// single checked-out `client` inside one transaction — the read-built temp
// tables are connection-scoped and only visible to later statements on that
// same connection. Splitting the read phase onto a second connection (primary
// or replica) would silently break that dependency chain, and routing any
// part of a single transaction to the replica would violate the "never mix
// a transaction across primary/replica" rule. Stays on the primary pool.
const pool = getPool({ max: 3 });

const LOCK_ID = 839271; // arbitrary advisory lock ID for this job
const STATE_KEY = 'turnstile_last_processed_time';
const SWEEP_MODE = process.argv.includes('--sweep');
// Explicit history rebuild. Without this flag, the job refuses to recompute
// more than MAX_AUTO_DATES at once — this prevents a missing/zeroed bookmark
// from silently triggering a multi-thousand-date recompute that saturates disk
// IO and takes the site down. A rebuild commits one month at a time, so readers
// always see complete days and a stopped run can resume with --from.
const REBUILD_MODE = process.argv.includes('--rebuild');
// Explicit bounded repair: recompute one UTC date without moving the live
// incremental bookmark. Repeat dates safely under the same advisory lock.
function dateFlag(name) {
  const value = process.argv.find(arg => arg.startsWith(`--${name}=`))?.slice(name.length + 3);
  if (value !== undefined && (!/^\d{4}-\d{2}-\d{2}$/.test(value)
    || !Number.isFinite(Date.parse(value))
    || new Date(value).toISOString().slice(0, 10) !== value)) {
    throw new Error(`--${name} must be a valid YYYY-MM-DD`);
  }
  return value;
}
const REPAIR_DATE = dateFlag('date');
const REBUILD_FROM = dateFlag('from');
const RECENT_HELD_DAYS = 7;
const SWEEP_WINDOW_DAYS = 120; // older outputs rarely move; a --rebuild covers those
const FIRST_DATE = '2018-10-29'; // Sapling activation: the history this table keeps
const MAX_AUTO_DATES = 31; // safety cap for non-rebuild runs


async function getLastProcessedTime(client) {
  const result = await client.query(
    'SELECT value FROM indexer_state WHERE key = $1',
    [STATE_KEY]
  );
  if (result.rows.length === 0) return 0;
  return parseInt(result.rows[0].value) || 0;
}

async function setLastProcessedTime(client, blockTime) {
  await client.query(`
    INSERT INTO indexer_state (key, value, updated_at)
    VALUES ($1, $2, NOW())
    ON CONFLICT (key) DO UPDATE SET value = $2, updated_at = NOW()
  `, [STATE_KEY, String(blockTime)]);
}

/**
 * Recompute turnstile_daily rows for a set of dates.
 * Idempotent: deletes existing rows then inserts fresh aggregates.
 *
 * Uses a step-by-step temp table approach instead of a single massive CTE.
 * This forces PostgreSQL to materialize small intermediate results and use
 * index lookups (nested loops) against the 188M-row transaction_outputs and
 * 161M-row transaction_inputs tables, rather than choosing expensive hash joins.
 *
 * Each step typically processes < 200 rows for a daily update, completing in
 * seconds even under disk IO pressure.
 */
async function recomputeDates(client, dates) {
  if (dates.length === 0) return 0;

  const sorted = [...dates].sort();
  const minDate = sorted[0];
  const maxDate = sorted[sorted.length - 1];

  // Fresh temp tables have no statistics. Without ANALYZE the planner scans all
  // inputs, or every output an exchange ever received, for larger months.
  await client.query('BEGIN');
  try {
    // Step 1: Collect deshield txids within the date range (uses idx_shielded_flows_time)
    await client.query(`
      CREATE TEMP TABLE _deshield_txs ON COMMIT DROP AS
      SELECT sf.txid, sf.pool, sf.block_time,
             DATE(TO_TIMESTAMP(sf.block_time)) AS date
      FROM shielded_flows sf
      WHERE sf.flow_type = 'deshield'
        AND sf.block_time >= EXTRACT(EPOCH FROM $1::date)::bigint
        AND sf.block_time < EXTRACT(EPOCH FROM ($2::date + 1))::bigint
        AND DATE(TO_TIMESTAMP(sf.block_time)) = ANY($3::date[])
    `, [minDate, maxDate, dates]);
    await client.query('ANALYZE _deshield_txs');

    // Step 2: Filter to "pure" deshields (no transparent inputs in the tx)
    // Uses idx_tx_inputs_txid for the NOT EXISTS check
    await client.query(`
      CREATE TEMP TABLE _pure_deshields ON COMMIT DROP AS
      SELECT dt.txid, dt.pool, dt.date
      FROM _deshield_txs dt
      WHERE NOT EXISTS (
        SELECT 1 FROM transaction_inputs ti WHERE ti.txid = dt.txid
      )
    `);
    await client.query('ANALYZE _pure_deshields');

    // Step 3: Get transparent outputs for those txids (uses idx_tx_outputs_txid)
    await client.query(`
      CREATE TEMP TABLE _outputs ON COMMIT DROP AS
      SELECT pd.date, pd.pool, pd.txid, txo.vout_index, txo.value
      FROM _pure_deshields pd
      JOIN transaction_outputs txo ON txo.txid = pd.txid
      WHERE txo.address LIKE 't%' AND txo.script_type IS DISTINCT FROM 'pq_bonsai'
    `);
    await client.query('ANALYZE _outputs');

    // Step 4: Find spends (uses idx_tx_inputs_prev_tx on prev_txid, prev_vout)
    await client.query(`
      CREATE TEMP TABLE _with_spend ON COMMIT DROP AS
      SELECT o.date, o.pool, o.txid, o.vout_index, o.value,
             ti.txid AS spending_txid
      FROM _outputs o
      LEFT JOIN transaction_inputs ti
        ON ti.prev_txid = o.txid AND ti.prev_vout = o.vout_index
    `);
    await client.query('ANALYZE _with_spend');

    // Step 5: Classify spending txids — priority: reshield > exchange > bridge > transferred
    // 5a: Reshields (uses idx_shielded_flows_txid)
    await client.query(`
      CREATE TEMP TABLE _reshield ON COMMIT DROP AS
      SELECT DISTINCT ws.spending_txid
      FROM _with_spend ws
      JOIN shielded_flows sf ON sf.txid = ws.spending_txid AND sf.flow_type = 'shield'
      WHERE ws.spending_txid IS NOT NULL
    `);
    await client.query('ANALYZE _reshield');

    // 5b: Exchange destinations (uses idx_tx_outputs_txid + address_labels PK)
    await client.query(`
      CREATE TEMP TABLE _exchange ON COMMIT DROP AS
      SELECT DISTINCT ws.spending_txid
      FROM _with_spend ws
      JOIN transaction_outputs txo ON txo.txid = ws.spending_txid
      JOIN address_labels al ON al.address = txo.address AND al.category = 'exchange'
      WHERE ws.spending_txid IS NOT NULL
        AND NOT EXISTS (SELECT 1 FROM _reshield r WHERE r.spending_txid = ws.spending_txid)
    `);
    await client.query('ANALYZE _exchange');

    // 5c: Bridge destinations
    await client.query(`
      CREATE TEMP TABLE _bridge ON COMMIT DROP AS
      SELECT DISTINCT ws.spending_txid
      FROM _with_spend ws
      JOIN transaction_outputs txo ON txo.txid = ws.spending_txid
      JOIN address_labels al ON al.address = txo.address AND al.category = 'bridge'
      WHERE ws.spending_txid IS NOT NULL
        AND NOT EXISTS (SELECT 1 FROM _reshield r WHERE r.spending_txid = ws.spending_txid)
        AND NOT EXISTS (SELECT 1 FROM _exchange e WHERE e.spending_txid = ws.spending_txid)
    `);
    await client.query('ANALYZE _bridge');

    // Step 6: Aggregate and insert
    await client.query('DELETE FROM turnstile_daily WHERE date = ANY($1::date[])', [dates]);

    const result = await client.query(`
      INSERT INTO turnstile_daily (date, pool, deshielded_zat, held_zat, reshielded_zat, exchange_zat, bridge_zat, transferred_zat, tx_count)
      SELECT
        ws.date, ws.pool,
        SUM(ws.value),
        SUM(CASE WHEN ws.spending_txid IS NULL THEN ws.value ELSE 0 END),
        SUM(CASE WHEN r.spending_txid IS NOT NULL THEN ws.value ELSE 0 END),
        SUM(CASE WHEN e.spending_txid IS NOT NULL THEN ws.value ELSE 0 END),
        SUM(CASE WHEN b.spending_txid IS NOT NULL THEN ws.value ELSE 0 END),
        SUM(CASE WHEN ws.spending_txid IS NOT NULL
                  AND r.spending_txid IS NULL
                  AND e.spending_txid IS NULL
                  AND b.spending_txid IS NULL THEN ws.value ELSE 0 END),
        COUNT(DISTINCT ws.txid)
      FROM _with_spend ws
      LEFT JOIN _reshield r ON r.spending_txid = ws.spending_txid
      LEFT JOIN _exchange e ON e.spending_txid = ws.spending_txid
      LEFT JOIN _bridge b ON b.spending_txid = ws.spending_txid
      GROUP BY ws.date, ws.pool
    `);

    await client.query('COMMIT');
    return result.rowCount;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  }
}

/**
 * Find dates with new deshields since last processed time.
 */
async function findNewDeshieldDates(client, sinceBlockTime) {
  const result = await client.query(`
    SELECT DISTINCT DATE(TO_TIMESTAMP(block_time))::text AS date
    FROM shielded_flows
    WHERE flow_type = 'deshield' AND block_time > $1
    ORDER BY date
  `, [sinceBlockTime]);
  return result.rows.map(r => r.date);
}

/**
 * Today and yesterday, when they still hold unspent outputs. Most outputs are
 * spent within a day or two; --sweep re-checks the rest once a day.
 */
async function findRecentHeldDates(client) {
  const result = await client.query(`
    SELECT DISTINCT date::text AS date FROM turnstile_daily
    WHERE date >= CURRENT_DATE - 1 AND held_zat > 0
  `);
  return result.rows.map(r => r.date);
}

/**
 * Every stored or computable date from `from` on. Stored dates are included so
 * a day that no longer has any deshield loses its stale row.
 */
async function findRebuildDates(client, from) {
  const result = await client.query(`
    SELECT date::text AS date FROM turnstile_daily WHERE date >= $1::date
    UNION
    SELECT DATE(TO_TIMESTAMP(block_time))::text FROM shielded_flows
    WHERE flow_type = 'deshield' AND block_time >= EXTRACT(EPOCH FROM $1::date)::bigint
    ORDER BY date
  `, [from]);
  return result.rows.map(r => r.date);
}

async function rebuild(client, from) {
  const months = new Map();
  for (const date of await findRebuildDates(client, from)) {
    const month = date.slice(0, 7);
    months.set(month, [...(months.get(month) || []), date]);
  }
  for (const [month, dates] of months) {
    const rows = await recomputeDates(client, dates);
    log(`Rebuilt ${month}: ${dates.length} dates, ${rows} rows`);
  }
  log(`Finished: ${months.size} month(s); incremental bookmark unchanged`);
}

/**
 * Get the max block_time from shielded_flows to update our bookmark.
 */
async function getMaxBlockTime(client) {
  const result = await client.query('SELECT MAX(block_time) AS max_time FROM shielded_flows');
  return parseInt(result.rows[0].max_time) || 0;
}

async function main() {
  const start = Date.now();
  log(`=== Turnstile Refresh${SWEEP_MODE ? ' (SWEEP)' : ''} ===`);

  const client = await pool.connect();
  try {
    await client.query("SET TIME ZONE 'UTC'");
    await withAdvisoryLock(client, LOCK_ID, async (client) => {
      if (REPAIR_DATE) {
        const count = await recomputeDates(client, [REPAIR_DATE]);
        log(`Repaired ${REPAIR_DATE}: ${count} rows; incremental bookmark unchanged`);
        return;
      }
      if (REBUILD_MODE || SWEEP_MODE) {
        const sweepFrom = new Date(Date.now() - SWEEP_WINDOW_DAYS * 86_400_000).toISOString().slice(0, 10);
        await rebuild(client, REBUILD_MODE ? REBUILD_FROM || FIRST_DATE : sweepFrom);
        return;
      }
      const lastProcessed = await getLastProcessedTime(client);
      log(`Last processed block_time: ${lastProcessed} (${lastProcessed > 0 ? new Date(lastProcessed * 1000).toISOString().split('T')[0] : 'never'})`);

      // Step 1: Find dates with new deshields
      let newDates = await findNewDeshieldDates(client, lastProcessed);
      log(`New deshield dates: ${newDates.length}`);

      // Safety guard: an abnormally large set of "new" dates means the bookmark
      // is stale or zeroed (e.g. a manual INSERT bypassed setLastProcessedTime).
      // Recomputing thousands of dates at once is what previously saturated disk
      // IO and took the site down. Cap to
      // the most recent dates and warn; the bookmark update at the end then makes
      // subsequent runs normal again.
      if (newDates.length > MAX_AUTO_DATES) {
        const capped = newDates.slice(-RECENT_HELD_DAYS);
        log(`WARNING: ${newDates.length} new dates exceeds cap of ${MAX_AUTO_DATES} ` +
          `(likely a stale/zeroed bookmark). Processing only the most recent ` +
          `${capped.length} date(s). Run with --rebuild for a full recompute.`);
        newDates = capped;
      }

      // Step 2: Find dates where held outputs got spent
      const reclassDates = await findRecentHeldDates(client);
      log(`Reclassification dates: ${reclassDates.length}`);

      // Combine and deduplicate affected dates
      const allDatesSet = new Set([
        ...newDates,
        ...reclassDates,
      ]);
      const affectedDates = [...allDatesSet].sort();

      if (affectedDates.length === 0) {
        log('No changes detected, nothing to do.');
      } else {
        log(`Recomputing ${affectedDates.length} date(s): ${affectedDates.slice(0, 5).join(', ')}${affectedDates.length > 5 ? '...' : ''}`);
        const rowsInserted = await recomputeDates(client, affectedDates);
        log(`Inserted ${rowsInserted} rows`);
      }

      // Step 3: Update bookmark
      const maxTime = await getMaxBlockTime(client);
      if (maxTime > lastProcessed) {
        await setLastProcessedTime(client, maxTime);
        log(`Updated last_processed_time to ${maxTime}`);
      }

      const elapsed = ((Date.now() - start) / 1000).toFixed(2);
      log(`=== Done in ${elapsed}s ===`);
    });
  } catch (err) {
    log(`ERROR: ${err.message}`);
    console.error(err.stack);
    process.exit(1);
  } finally {
    client.release();
    await pool.end();
  }
}

main();
