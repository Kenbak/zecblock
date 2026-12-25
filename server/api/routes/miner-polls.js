/**
 * Miner sentiment poll routes
 *
 * GET /api/mining/polls/nu7-1 — tally of NU7.1 miner ballots in coinbase Miner Data
 * GET /api/mining/polls/sapling-pause — the same for the Sapling pause poll
 */

const express = require('express');
const { logSafeError } = require('../lib/safe-log');
const { getAddressPoolName } = require('../mining-pools');
const { NU7_1, SAPLING_PAUSE, TALLY_SQL, tallyRows } = require('../lib/miner-poll');

const router = express.Router();
let pool, redisClient;

router.use((req, res, next) => {
  pool = req.app.locals.pool;
  redisClient = req.app.locals.redisClient;
  next();
});

/** One poll's tally: cached briefly, because reorgs can change it until it is final. */
function tallyHandler(poll) {
  const cacheKey = `zcash:mining:polls:${poll.electionId}:v1`;
  return async (req, res) => {
    try {
      try {
        if (redisClient?.isOpen) {
          const hit = await redisClient.get(cacheKey);
          if (hit) return res.json({ success: true, ...JSON.parse(hit) });
        }
      } catch {}

      const tip = await pool.query('SELECT MAX(height) AS height FROM blocks');
      const tipHeight = tip.rows[0]?.height == null ? null : Number(tip.rows[0].height);
      if (tipHeight == null) return res.status(503).json({ error: 'Miner poll tally is not available' });

      const rows = tipHeight >= poll.startHeight
        ? (await pool.query(TALLY_SQL, [poll.startHeight, Math.min(tipHeight, poll.endHeight)])).rows
        : [];
      const data = { ...tallyRows(rows, { poll, tipHeight, getPoolName: getAddressPoolName }), generatedAt: new Date().toISOString() };

      // Short TTL while blocks still arrive or the end is unconfirmed.
      const ttl = data.state === 'final' ? 600 : 20;
      try { if (redisClient?.isOpen) await redisClient.setEx(cacheKey, ttl, JSON.stringify(data)); } catch {}
      return res.json({ success: true, ...data });
    } catch (err) {
      logSafeError(`mining/polls/${poll.electionId} error:`, err);
      return res.status(500).json({ error: 'Internal server error' });
    }
  };
}

router.get('/api/mining/polls/nu7-1', tallyHandler(NU7_1));
router.get('/api/mining/polls/sapling-pause', tallyHandler(SAPLING_PAUSE));

module.exports = router;
