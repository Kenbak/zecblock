/**
 * Post-quantum (Bonsai, NU8) statistics for /quantum.
 *
 * GET /api/quantum/stats
 *   flows       Value entering Bonsai coins (from shielded pools, legacy
 *               transparent inputs or mining) and leaving them (to shielded
 *               pools or legacy transparent outputs): totals, per shielded
 *               pool, and per UTC day of the block. See lib/post-quantum-flows.
 *   migration   The legacy transparent -> Bonsai part of `flows`, in the
 *               earlier shape (upgraded amount, transactions, source
 *               addresses, daily series).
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
const { readPostQuantumFlows } = require('../lib/post-quantum-flows');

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

// Flows into and out of Bonsai coins (see lib/post-quantum-flows.js for the
// attribution rule). `migration` keeps its earlier shape for the legacy
// transparent -> Bonsai upgrade figures and is derived from the same flows.
async function flowStats() {
  const flows = await readPostQuantumFlows(pool);
  const migration = {
    upgradedZat: flows.totals.fromLegacy.zat,
    transactions: flows.totals.fromLegacy.transactions,
    sourceAddresses: flows.legacySourceAddresses,
    daily: flows.daily
      .filter((d) => d.fromLegacy !== '0')
      .map((d) => ({ date: d.date, zat: d.fromLegacy })),
  };
  return { flows, migration };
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
      const [{ flows, migration }, blockSpace] = await Promise.all([flowStats(), blockSpaceStats()]);
      return { flows, migration, blockSpace };
    });
    res.set('Cache-Control', `public, max-age=${CACHE_SECONDS}`);
    res.json({ success: true, ...data });
  } catch (err) {
    logSafeError('quantum/stats error:', err);
    res.status(500).json({ success: false, error: 'Post-quantum statistics are unavailable' });
  }
});

module.exports = router;
