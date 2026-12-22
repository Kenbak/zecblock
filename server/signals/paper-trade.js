'use strict';

const { withAdvisoryLock, loadEnv } = require('../lib/job-utils');
const { fetchQuote } = require('../lib/paper-quote');
const { DAY, utcDate, shiftDate, signal } = require('./engine-v3');
const { markAccounts } = require('./paper-ledger');
const { queueReport, alertOnce, deliverReports } = require('./paper-report');

const LOCK_ID = 839341;
const LAST_RETRY = (23 * 60 + 45) * 60000;
// Decisions start at 00:45 UTC. Hold the report until morning in Europe.
const REPORT_FROM = 7 * 3600000;

async function transaction(db, work) {
  await db.query('BEGIN');
  try {
    await work();
    await db.query('COMMIT');
  } catch (error) {
    await db.query('ROLLBACK');
    throw error;
  }
}

// Autocommit the observation before fetching a quote. Both survive a rollback
// of the three accounts, so retries cannot choose different inputs.
async function getSnapshot(db, key) {
  const prior = await db.query(`SELECT signal_price_usd, sma50, sma200 FROM paper_v3.paper_attempts
    WHERE run_id = $1 AND decision_date = $2 AND status = 'READY'`, key);
  if (prior.rowCount) return prior.rows[0];
  const { rows } = await db.query(`
    SELECT date::text, price_usd FROM public.zec_price_daily
    WHERE date >= $1::date - 200 AND date < $1::date ORDER BY date`, [key[1]]);
  const snapshot = signal(rows, key[1]);
  if (!snapshot) return null;
  await db.query(`INSERT INTO paper_v3.paper_attempts
    (run_id, decision_date, status, signal_price_usd, sma50, sma200)
    VALUES ($1, $2, 'READY', $3, $4, $5)`, [...key, snapshot.signal_price_usd, snapshot.sma50, snapshot.sma200]);
  return snapshot;
}

async function getQuote(db, key, deps) {
  const prior = await db.query(`SELECT price_usd, received_at FROM paper_v3.paper_quotes
    WHERE run_id = $1 AND decision_date = $2`, key);
  if (prior.rowCount) return prior.rows[0];
  let quote;
  try {
    quote = await fetchQuote(deps);
  } catch {
    return null;
  }
  if (utcDate(quote.received) !== key[1]) return null;
  const { rows } = await db.query(`INSERT INTO paper_v3.paper_quotes
    (run_id, decision_date, source, price_usd, source_updated_at, received_at)
    VALUES ($1, $2, $3, $4, $5, $6) RETURNING price_usd, received_at`,
  [...key, quote.source, quote.price, quote.updated, quote.received]);
  return rows[0];
}

async function expire(db, runId, date, day) {
  await transaction(db, async () => {
    await db.query(`INSERT INTO paper_v3.paper_attempts(run_id, decision_date, status)
      VALUES ($1, $2, 'MISSED_EXPIRED')`, [runId, date]);
    if ([90, 180, 365].includes(day)) await queueReport(db, runId, date, day);
  });
}

async function decide(db, runId, date, day, deps) {
  const key = [runId, date];
  let reason = 'The 200 daily prices are incomplete.';
  let failure;
  try {
    const snapshot = await getSnapshot(db, key);
    if (snapshot) {
      reason = 'No fresh CoinGecko price is available.';
      const quote = await getQuote(db, key, deps);
      if (quote && utcDate(deps.now()) === date) {
        await transaction(db, async () => {
          await markAccounts(db, runId, date, snapshot);
          await db.query(`INSERT INTO paper_v3.paper_attempts(run_id, decision_date, status)
            VALUES ($1, $2, 'SETTLED')`, key);
          await queueReport(db, runId, date, day, snapshot, quote);
          if (utcDate(deps.now()) !== date) throw new Error('Decision crossed UTC midnight');
        });
        return 'SETTLED';
      }
    }
  } catch (error) {
    reason = 'The paper job failed. Check the service log.';
    failure = error;
  }

  await db.query(`INSERT INTO paper_v3.paper_attempts(run_id, decision_date, status, reason)
    VALUES ($1, $2, 'INCOMPLETE', $3)`, [...key, reason]);
  const elapsed = deps.now() - Date.parse(date);
  const expired = elapsed >= LAST_RETRY;
  if (expired) await expire(db, runId, date, day);
  if (elapsed >= 8 * 3600000) await alertOnce(db, runId, date, reason, deps.send);
  if (failure) throw failure;
  return expired ? 'MISSED_EXPIRED' : 'INCOMPLETE';
}

async function tick(db, deps) {
  const now = deps.now();
  const today = utcDate(now);
  const time = now - Date.parse(today);
  if (deps.activate) {
    const start = time > LAST_RETRY ? shiftDate(today, 1) : today;
    const result = await db.query(`INSERT INTO paper_v3.paper_runs(activated_at, start_date)
      VALUES ($1, $2) ON CONFLICT (run_id) DO NOTHING`, [new Date(now), start]);
    return result.rowCount ? `Activated for ${start} UTC` : 'Run already exists. No new run created.';
  }
  const { rows: [run] } = await db.query(`
    SELECT run_id, start_date::text, coalesce(
      max(decision_date) FILTER (WHERE status IN ('SETTLED','MISSED_EXPIRED')) - start_date + 1, 0) AS completed
    FROM paper_v3.paper_runs LEFT JOIN paper_v3.paper_attempts USING (run_id)
    GROUP BY run_id, start_date`);
  if (!run) return 'No active paper run.';

  const { run_id: id, start_date: start } = run;
  const day = (Date.parse(today) - Date.parse(start)) / DAY + 1;
  let outcome = 'No decision due.';
  try {
    // A persistent timer may restart after several days down. Only today
    // can ever get a quote. Missing dates do not advance account balances.
    for (let i = run.completed + 1; i < day && i <= 365; i++) {
      await expire(db, id, shiftDate(start, i - 1), i);
    }
    if (day > 365) return 'Run complete.';
    if (day > run.completed && time >= 45 * 60000) {
      if (time >= LAST_RETRY + 60000) {
        await expire(db, id, today, day);
        outcome = 'MISSED_EXPIRED';
      } else {
        outcome = await decide(db, id, today, day, deps);
      }
    }
    return outcome;
  } finally {
    if (time >= deps.reportFrom) await deliverReports(db, id, deps.send);
  }
}

async function runPaper(pool, options = {}) {
  const db = await pool.connect();
  let result = 'Another worker is running.';
  try {
    await withAdvisoryLock(db, LOCK_ID, async () => {
      result = await tick(db, { now: Date.now, reportFrom: REPORT_FROM, ...options });
    });
    return result;
  } finally {
    db.release(true); // never return a session lock to the pool
  }
}

async function main(args) {
  if (args.length && (args.length !== 1 || args[0] !== '--activate')) {
    throw new Error('Usage: node server/signals/paper-trade.js [--activate]');
  }
  loadEnv(__dirname);
  const pool = require('../lib/db-pool').getPool({ max: 1 });
  try {
    console.log(await runPaper(pool, { activate: args.length === 1 }));
  } finally {
    await pool.end();
  }
}

if (require.main === module) main(process.argv.slice(2)).catch(error => {
  console.error('Paper job failed:', error.message);
  process.exitCode = 1;
});

module.exports = { runPaper };
