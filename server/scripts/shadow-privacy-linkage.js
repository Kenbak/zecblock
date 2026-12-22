#!/usr/bin/env node
"use strict";
// Read-only comparison of linkage v2 with the published v1 pairs. Writes nothing.
// Usage: node shadow-privacy-linkage.js [--days=90] [--json]
const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '../api/.env'), quiet: true });
const { Pool } = require('pg');
const { DEFAULTS, scoreLinks, reverseTime, calibrate } = require('../lib/privacy-linkage-v2');

const DAY = 86400;
const args = Object.fromEntries(process.argv.slice(2).map((arg) => { const [k, v] = arg.replace(/^--/, '').split('='); return [k, v ?? true]; }));

/** Fit thresholds on the older half, report on the newer half. */
function evaluate(flows, { now, days }) {
  const start = now - days * DAY + DEFAULTS.rateWindowSeconds;
  // Reversed flows need a full rate window on the far side as well.
  const end = now - DEFAULTS.rateWindowSeconds;
  if (end - start < 14 * DAY) throw new Error('Use --days=74 or more: both sides of each period need 30 days of history');
  const middle = (start + end) / 2;
  const within = (links, from, to) => links.filter((l) => { const t = Math.abs(l.exit.time); return t >= from && t < to; });
  const links = scoreLinks(flows); const impossible = scoreLinks(reverseTime(flows));
  const tiers = [['strong', 0.01], ['likely', 0.05]].map(([name, maxChance]) => {
    const threshold = calibrate(within(links, start, middle), within(impossible, start, middle), maxChance);
    const count = (list) => (threshold === null ? 0 : within(list, middle, end).filter((l) => l.score >= threshold).length);
    const real = count(links); const chance = count(impossible);
    return { name, maxChance, threshold, heldOutLinks: real, heldOutImpossible: chance, chanceShare: real ? chance / real : null };
  });
  return { links, tiers };
}

async function main() {
  const days = Number(args.days) || 90;
  const connection = process.env.DATABASE_URL ? { connectionString: process.env.DATABASE_URL } : {
    host: process.env.DB_HOST, port: process.env.DB_PORT, database: process.env.DB_NAME, user: process.env.DB_USER, password: process.env.DB_PASSWORD };
  const pool = new Pool({ ...connection, max: 1, options: '-c default_transaction_read_only=on -c statement_timeout=60000' });
  try {
    const now = Math.floor(Date.now() / 1000);
    const { rows } = await pool.query(
      `SELECT txid, block_time AS time, flow_type AS type, amount_zat AS amount, pool FROM shielded_flows
       WHERE block_time > $1 AND amount_zat >= $2 ORDER BY block_time`, [now - days * DAY, DEFAULTS.minAmountZat]);
    const flows = rows.map((r) => ({ txid: r.txid, time: Number(r.time), type: r.type, amountZat: Number(r.amount), pool: r.pool }));
    const { links, tiers } = evaluate(flows, { now, days });
    const since = now - 7 * DAY;
    const { rows: published } = await pool.query(
      `SELECT src_txid, dst_txid, warning_level FROM privacy_linkage_edges
       WHERE edge_type='PAIR_LINK' AND candidate_rank=1 AND expires_at > now() AND dst_block_time > $1`, [since]);
    const likely = tiers[1].threshold ?? Infinity;
    const recent = new Map(links.filter((l) => l.score >= likely && l.exit.time > since).map((l) => [l.exit.txid, l.source.txid]));
    const byLevel = {};
    for (const row of published) {
      const level = (byLevel[row.warning_level] ||= { published: 0, sameLinkInV2: 0 });
      level.published++;
      if (recent.get(row.dst_txid) === row.src_txid) level.sameLinkInV2++;
    }
    const report = { flows: flows.length, days, tiers, last7Days: { v2Links: recent.size, v1: byLevel } };
    console.log(args.json ? JSON.stringify(report) : JSON.stringify(report, null, 2));
  } finally { await pool.end(); }
}

if (require.main === module) main().catch((error) => { console.error('Shadow comparison failed:', error.message); process.exit(1); });
module.exports = { evaluate };
