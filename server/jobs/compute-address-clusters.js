#!/usr/bin/env node
'use strict';
/**
 * Keeps address groups (common-input ownership) up to date with new blocks.
 *
 *   node compute-address-clusters.js              add blocks since the last run
 *   node compute-address-clusters.js --from=0     re-read from a height (safe to repeat)
 *   node compute-address-clusters.js --dry-run    read and count only
 *
 * Each step commits with its progress, so a stopped run continues where it was.
 */
const { log, loadEnv, withAdvisoryLock } = require('../lib/job-utils');
loadEnv(__dirname);
const { getPool, getReadPool } = require('../lib/db-pool');
const { readCospends, applyCospends, readProgress } = require('../lib/address-clusters');

const LOCK_ID = 839310;
const STEP = 5000;
// Stay behind the tip so short reorgs are settled before a block is read.
const TIP_MARGIN = 10;

const args = process.argv.slice(2);
const fromArg = args.find((arg) => arg.startsWith('--from='))?.slice(7);
const dryRun = args.includes('--dry-run');
if (fromArg !== undefined && !/^\d+$/.test(fromArg)) throw new Error('--from needs a block height');

const limits = { max: 1, statement_timeout: 180_000, query_timeout: 185_000 };
// run() keeps one connection for writes. Without a read replica the reads share
// this pool, so it needs a second one or the job waits for itself.
const pool = getPool({ ...limits, max: 2 });
const readPool = getReadPool(limits);

async function run(client) {
  const progress = await readProgress(client);
  if (fromArg === undefined && progress === null) {
    throw new Error('No saved progress. Start once with --from=<height>.');
  }
  // The tip comes from the database that is read, so a lagging replica is never skipped over.
  const { rows: [{ tip }] } = await readPool.query('SELECT MAX(block_height) AS tip FROM transactions');
  const end = Number(tip) - TIP_MARGIN;
  const start = fromArg === undefined ? progress + 1 : Number(fromArg);
  const started = Date.now();
  let added = 0; let merged = 0; let transactions = 0;
  for (let from = start; from <= end; from += STEP) {
    const to = Math.min(from + STEP - 1, end);
    const cospends = await readCospends(readPool, from, to);
    transactions += cospends.length;
    if (!dryRun) {
      const result = await applyCospends(client, cospends, Math.max(to, progress ?? 0));
      added += result.added; merged += result.merged;
    }
    if (((from - start) / STEP) % 50 === 49) log(`  through ${to}: ${added} addresses added, ${merged} groups merged`);
  }
  log(`Address groups through block ${Math.max(end, progress ?? 0)}: ${transactions} transactions, ${added} addresses added, ${merged} groups merged, ${((Date.now() - started) / 1000).toFixed(1)}s`);
}

(async () => {
  const client = await pool.connect();
  try {
    await withAdvisoryLock(client, LOCK_ID, run);
  } finally {
    client.release();
    await pool.end();
    if (readPool !== pool) await readPool.end();
  }
})().catch((error) => { console.error('Address groups failed:', error.message); process.exitCode = 1; });
