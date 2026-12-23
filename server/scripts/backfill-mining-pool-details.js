#!/usr/bin/env node
'use strict';
// Fills analytics_history_daily.mining_pool_details (migration 067) for days
// that lack it. Reads the replica in bounded ranges, writes only that column,
// and leaves a day alone when its block total or anchor does not match.
// Dry run unless --apply; safe to stop and repeat.
const { setTimeout: delay } = require('node:timers/promises');
const { loadEnv, log } = require('../lib/job-utils');
const { RANGE_SQL, summarizeDay } = require('../api/lib/mining-pool-days');
const DAY = 86400, CHUNK_DAYS = 60;

const DAILY_SQL = RANGE_SQL.replace('SELECT ', 'SELECT timestamp / 86400 AS day, ').replace('GROUP BY ', 'GROUP BY day, ');

async function backfill({ writer, reader, apply = false, pauseMs = 200, chunkDays = CHUNK_DAYS }) {
  const pending = (await writer.query(`SELECT (date - '1970-01-01'::date)::int AS day, date::text, anchor_height, anchor_hash,
      mining_pool_blocks, (fees->>'blockCount')::int AS blocks
    FROM analytics_history_daily WHERE mining_pool_details IS NULL ORDER BY date`)).rows;
  const result = { pending: pending.length, written: 0, blockTotalMismatch: [], poolNameMismatch: [] };
  for (let i = 0; i < pending.length;) {
    const start = pending[i].day, chunk = [];
    while (i < pending.length && pending[i].day < start + chunkDays) chunk.push(pending[i++]);
    const byDay = new Map();
    for (const row of (await reader.query(DAILY_SQL, [start * DAY, (chunk.at(-1).day + 1) * DAY])).rows) {
      const day = Number(row.day);
      byDay.set(day, [...(byDay.get(day) || []), row]);
    }
    const ready = [];
    for (const day of chunk) {
      const { counts, details } = summarizeDay(byDay.get(day.day) || []);
      if (details.reduce((sum, d) => sum + d.blocks, 0) !== day.blocks) { result.blockTotalMismatch.push(day.date); continue; }
      const stored = day.mining_pool_blocks;
      if (Object.keys({ ...counts, ...stored }).some(name => counts[name] !== stored[name])) result.poolNameMismatch.push(day.date);
      ready.push({ date: day.date, hash: day.anchor_hash, details });
    }
    if (apply && ready.length) {
      result.written += (await writer.query(`UPDATE analytics_history_daily a SET mining_pool_details = r.details
        FROM jsonb_to_recordset($1::jsonb) AS r(date date, hash text, details jsonb)
        WHERE a.date = r.date AND a.anchor_hash = r.hash AND a.mining_pool_details IS NULL`, [JSON.stringify(ready)])).rowCount;
    }
    if (i < pending.length) await delay(pauseMs);
  }
  return result;
}

async function run(args = process.argv.slice(2)) {
  if (args.some(arg => arg !== '--apply')) throw new Error('Use --apply, or no argument for a dry run');
  loadEnv(__dirname);
  const { getPool, getReadPool } = require('../lib/db-pool');
  const writer = getPool({ max: 1, statement_timeout: 10000, application_name: 'mining-details-writer' });
  const reader = getReadPool({ max: 1, statement_timeout: 20000, application_name: 'mining-details-reader' });
  try { log(JSON.stringify(await backfill({ writer, reader, apply: args.includes('--apply') }))); }
  finally { await writer.end(); if (reader !== writer) await reader.end(); }
}
if (require.main === module) run().catch(error => { console.error(error.message); process.exitCode = 1; });
module.exports = { backfill };
