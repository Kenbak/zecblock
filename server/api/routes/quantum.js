/**
 * Post-quantum (Bonsai, NU8) statistics for /quantum.
 *
 * GET /api/quantum/stats
 *   migration   ZEC moved from legacy transparent addresses into Bonsai coins:
 *               the Bonsai outputs of transactions that spend at least one
 *               legacy (non-PQ) transparent input. Totals plus a per-UTC-day
 *               series keyed on the block's time.
 *   blockSpace  For the most recent blocks: bytes, fees and transaction
 *               counts, split into Bonsai transactions and the rest.
 *
 * Every Bonsai row comes from migration 054's partial indexes on
 * `script_type = 'pq_bonsai'`, so before NU8 both sections are computed from
 * empty sets and cost almost nothing. Amounts are integer zatoshis as strings.
 */
const express = require('express');
const { logSafeError } = require('../lib/safe-log');
const { bonsaiTxidsSql } = require('../lib/bonsai-sql');

const router = express.Router();

const BLOCK_SPACE_BLOCKS = 200;
const CACHE_SECONDS = 60;

let pool, redisClient;
router.use((req, res, next) => {
  pool = req.app.locals.pool;
  redisClient = req.app.locals.redisClient;
  next();
});

async function cached(key, ttl, fn) {
  try {
    if (redisClient?.isOpen) {
      const hit = await redisClient.get(key);
      if (hit) return JSON.parse(hit);
    }
  } catch {}
  const data = await fn();
  try {
    if (data && redisClient?.isOpen) await redisClient.setEx(key, ttl, JSON.stringify(data));
  } catch {}
  return data;
}

// Bonsai outputs created by transactions that also spend a legacy transparent
// input (coinbase inputs have no address and do not count).
const UPGRADE_CTE = `
  upgrades AS (
    SELECT o.txid, SUM(o.value)::bigint AS value
    FROM transaction_outputs o
    WHERE o.script_type = 'pq_bonsai'
      AND EXISTS (
        SELECT 1 FROM transaction_inputs i
        WHERE i.txid = o.txid AND i.address IS NOT NULL AND i.address NOT LIKE 'tu%'
      )
    GROUP BY o.txid
  )`;

async function migrationStats() {
  const [totals, daily, sources] = await Promise.all([
    pool.query(`WITH ${UPGRADE_CTE}
      SELECT COUNT(*) AS txs, COALESCE(SUM(value), 0)::text AS zat FROM upgrades`),
    pool.query(`WITH ${UPGRADE_CTE}
      SELECT to_char(to_timestamp(t.block_time) AT TIME ZONE 'UTC', 'YYYY-MM-DD') AS date,
             COUNT(*) AS txs, SUM(u.value)::text AS zat
      FROM upgrades u JOIN transactions t ON t.txid = u.txid
      GROUP BY 1 ORDER BY 1`),
    pool.query(`WITH ${UPGRADE_CTE}
      SELECT COUNT(DISTINCT i.address) AS addresses
      FROM upgrades u JOIN transaction_inputs i ON i.txid = u.txid
      WHERE i.address IS NOT NULL AND i.address NOT LIKE 'tu%'`),
  ]);
  return {
    upgradedZat: totals.rows[0].zat,
    transactions: Number(totals.rows[0].txs),
    sourceAddresses: Number(sources.rows[0].addresses),
    daily: daily.rows.map((r) => ({ date: r.date, zat: r.zat, transactions: Number(r.txs) })),
  };
}

async function blockSpaceStats() {
  const { rows } = await pool.query(`
    WITH tip AS (SELECT MAX(height) AS h FROM blocks),
    bonsai AS (${bonsaiTxidsSql()})
    SELECT t.block_height AS height,
           COUNT(*) AS txs,
           COUNT(b.txid) AS bonsai_txs,
           COALESCE(SUM(t.size), 0)::bigint AS bytes,
           COALESCE(SUM(t.size) FILTER (WHERE b.txid IS NOT NULL), 0)::bigint AS bonsai_bytes,
           COALESCE(SUM(t.fee) FILTER (WHERE NOT t.is_coinbase), 0)::text AS fees,
           COALESCE(SUM(t.fee) FILTER (WHERE b.txid IS NOT NULL AND NOT t.is_coinbase), 0)::text AS bonsai_fees
    FROM transactions t
    JOIN blocks bl ON bl.height = t.block_height AND bl.hash = t.block_hash
    LEFT JOIN bonsai b ON b.txid = t.txid
    WHERE t.block_height > (SELECT h FROM tip) - $1
    GROUP BY t.block_height
    ORDER BY t.block_height`, [BLOCK_SPACE_BLOCKS]);
  const blocks = rows.map((r) => ({
    height: Number(r.height),
    transactions: Number(r.txs),
    bonsaiTransactions: Number(r.bonsai_txs),
    bytes: Number(r.bytes),
    bonsaiBytes: Number(r.bonsai_bytes),
    feesZat: r.fees,
    bonsaiFeesZat: r.bonsai_fees,
  }));
  const sum = (key) => blocks.reduce((acc, b) => acc + b[key], 0);
  const sumZat = (key) => blocks.reduce((acc, b) => acc + BigInt(b[key]), 0n).toString();
  return {
    window: BLOCK_SPACE_BLOCKS,
    totals: {
      blocks: blocks.length,
      transactions: sum('transactions'),
      bonsaiTransactions: sum('bonsaiTransactions'),
      bytes: sum('bytes'),
      bonsaiBytes: sum('bonsaiBytes'),
      feesZat: sumZat('feesZat'),
      bonsaiFeesZat: sumZat('bonsaiFeesZat'),
    },
    blocks,
  };
}

router.get('/api/quantum/stats', async (req, res) => {
  try {
    const data = await cached('zcash:quantum:stats', CACHE_SECONDS, async () => {
      const [migration, blockSpace] = await Promise.all([migrationStats(), blockSpaceStats()]);
      return { migration, blockSpace };
    });
    res.set('Cache-Control', `public, max-age=${CACHE_SECONDS}`);
    res.json({ success: true, ...data });
  } catch (err) {
    logSafeError('quantum/stats error:', err);
    res.status(500).json({ success: false, error: 'Post-quantum statistics are unavailable' });
  }
});

module.exports = router;
