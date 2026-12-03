#!/usr/bin/env node
'use strict';

// Completed UTC-day transparent HODL waves/CDD. Default: repair the last seven
// completed days; --days=N or --from=YYYY-MM-DD --to=YYYY-MM-DD (max 366 days).
// --revived-only fills only the revived-supply columns of existing rows from a
// window-bounded spend query; it never rewrites HODL bands or CDD.
const { log, loadEnv, withAdvisoryLock } = require('../lib/job-utils');
const {
  selectDays, parseDay, computeDays, computeRevivedDays, hasRevivedColumns,
  REVIVED_BANDS, REVIVED_COLUMNS, CURRENT_UNSPENT_SQL, RECENT_SPENDS_SQL, REVIVED_SPENDS_SQL,
} = require('../lib/utxo-age');

function parseArgs(args) {
  const revivedOnly = args.includes('--revived-only');
  return { revivedOnly, dates: selectDays(args.filter(arg => arg !== '--revived-only')) };
}

async function writeSnapshots(client, results, withRevived) {
  const revivedCols = withRevived ? REVIVED_COLUMNS.map(c => `, ${c}`).join('') : '';
  const revivedVals = withRevived ? REVIVED_COLUMNS.map((_, i) => `, $${13 + i}`).join('') : '';
  const revivedSet = withRevived ? REVIVED_COLUMNS.map(c => `, ${c} = EXCLUDED.${c}`).join('') : '';
  for (const result of results) {
    await client.query(`
      INSERT INTO utxo_age_daily (
        date, lt_1m_zat, b_1_3m_zat, b_3_6m_zat, b_6_12m_zat, b_1_2y_zat, gt_2y_zat,
        total_unspent_zat, utxo_count, cdd, avg_dormancy_days, spent_count${revivedCols}
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12${revivedVals})
      ON CONFLICT (date) DO UPDATE SET
        lt_1m_zat = EXCLUDED.lt_1m_zat,
        b_1_3m_zat = EXCLUDED.b_1_3m_zat,
        b_3_6m_zat = EXCLUDED.b_3_6m_zat,
        b_6_12m_zat = EXCLUDED.b_6_12m_zat,
        b_1_2y_zat = EXCLUDED.b_1_2y_zat,
        gt_2y_zat = EXCLUDED.gt_2y_zat,
        total_unspent_zat = EXCLUDED.total_unspent_zat,
        utxo_count = EXCLUDED.utxo_count,
        cdd = EXCLUDED.cdd,
        avg_dormancy_days = EXCLUDED.avg_dormancy_days,
        spent_count = EXCLUDED.spent_count${revivedSet},
        created_at = NOW()
    `, [
      result.date,
      result.lt_1m.toString(), result.b_1_3m.toString(), result.b_3_6m.toString(),
      result.b_6_12m.toString(), result.b_1_2y.toString(), result.gt_2y.toString(),
      result.total.toString(), result.utxo_count,
      result.cdd, result.avg_dormancy, result.spent_count,
      ...(withRevived ? REVIVED_BANDS.map(band => result[band].toString()) : []),
    ]);
  }
}

// Updates existing rows only. A date without a HODL/CDD row is reported, not
// created, so this mode can never publish a partial row.
async function writeRevived(client, results) {
  const missing = [];
  for (const result of results) {
    const update = await client.query(`
      UPDATE utxo_age_daily SET ${REVIVED_COLUMNS.map((c, i) => `${c} = $${i + 2}`).join(', ')}
      WHERE date = $1
    `, [result.date, ...REVIVED_BANDS.map(band => result[band].toString())]);
    if (!update.rowCount) missing.push(result.date);
  }
  return missing;
}

async function run(args = process.argv.slice(2)) {
  const { revivedOnly, dates } = parseArgs(args);
  // Explicit historical rebuilds may span up to 366 days. Keep the routine
  // seven-day job at three minutes per read; bound larger rebuilds at ten.
  const readTimeoutMs = dates.length > 7 ? 600000 : 180000;
  loadEnv(__dirname);
  const { getPool, getReadPool } = require('../lib/db-pool');
  const pool = getPool({ max: 2, statement_timeout: readTimeoutMs, query_timeout: readTimeoutMs + 5000 });
  // This bounded daily analytics scan legitimately exceeds the shared 30s API
  // budget. No global timeouts are changed. Reads use one consistent snapshot.
  const readPool = getReadPool({ max: 1, statement_timeout: readTimeoutMs, query_timeout: readTimeoutMs + 5000 });
  const client = await pool.connect();
  try {
    await withAdvisoryLock(client, 839302, async () => {
      const withRevived = await hasRevivedColumns(client);
      if (revivedOnly && !withRevived) throw new Error('Revived-supply columns are missing; apply the utxo_age_daily revived-supply migration first');
      if (!withRevived) log('Revived-supply columns are not present yet; writing HODL/CDD columns only.');
      const reader = await readPool.connect();
      let results, anchor;
      const started = Date.now();
      try {
        await reader.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
        await reader.query("SELECT set_config('statement_timeout', $1, true)", [String(readTimeoutMs)]);
        await reader.query("SET LOCAL work_mem = '64MB'");
        await reader.query('SET LOCAL max_parallel_workers_per_gather = 2');
        anchor = (await reader.query('SELECT height, hash, timestamp FROM blocks ORDER BY height DESC LIMIT 1')).rows[0];
        const boundary = (parseDay(dates.at(-1)) + 1) * 86400;
        if (!anchor || Number(anchor.timestamp) < boundary) throw new Error('Chain source has not reached the end of the requested UTC day');
        log(`Computing ${revivedOnly ? 'revived supply for ' : ''}${dates[0]} through ${dates.at(-1)} at block ${anchor.height}...`);
        if (revivedOnly) {
          const spent = await reader.query(REVIVED_SPENDS_SQL, [parseDay(dates[0]) * 86400, boundary]);
          results = computeRevivedDays(dates, spent.rows);
        } else {
          const unspent = await reader.query(CURRENT_UNSPENT_SQL);
          const spent = await reader.query(RECENT_SPENDS_SQL, [parseDay(dates[0]) * 86400]);
          results = computeDays(dates, unspent.rows, spent.rows);
        }
        await reader.query('COMMIT');
      } catch (error) {
        await reader.query('ROLLBACK').catch(() => {});
        throw error;
      } finally { reader.release(); }
      await client.query('BEGIN');
      let missing = [];
      try {
        await client.query("SET LOCAL statement_timeout = '30s'");
        const canonical = await client.query('SELECT 1 FROM blocks WHERE height=$1 AND hash=$2', [anchor.height, anchor.hash]);
        if (!canonical.rowCount) throw new Error('Source chain changed or primary is behind; no snapshots written');
        if (revivedOnly) missing = await writeRevived(client, results);
        else await writeSnapshots(client, results, withRevived);
        await client.query('COMMIT');
      } catch (error) {
        await client.query('ROLLBACK').catch(() => {});
        throw error;
      }
      if (missing.length) log(`No utxo_age_daily row for ${missing.length} date(s), left unwritten: ${missing.join(', ')}`);
      log(`Done. Wrote ${results.length - missing.length} completed days in ${((Date.now() - started) / 1000).toFixed(3)}s; latest ${dates.at(-1)}.`);
    });
  } finally {
    client.release();
    await pool.end();
    if (readPool !== pool) await readPool.end();
  }
}
if (require.main === module) run().catch(error => { console.error(error); process.exitCode = 1; });
module.exports = { run, parseArgs };
