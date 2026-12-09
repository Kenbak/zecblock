/**
 * Zero-indexer hub queue status for one transaction.
 *
 * A migration sent through a zero-indexer shim waits at a hub until the next
 * batch flush, outside every mempool. The tx detail page asks this route after
 * the indexed chain and the mempool both miss, so it can say "queued at the
 * hub" instead of "not found". See lib/hub-queue.js for the privacy limits.
 *
 * The hub is the mainnet hub in server/data/attestation-endpoints.json, on a
 * mainnet API only. ZERO_INDEXER_HUB_URL overrides it.
 */

'use strict';

const express = require('express');
const router = express.Router();
const { deps } = require('./_helpers');
const { createHubQueueLookup, nextFlushHeight, resolveHubUrl, FLUSH_INTERVAL_BLOCKS } = require('../../lib/hub-queue');

let defaultLookup = null;

function getLookup(req) {
  if (req.app.locals.hubQueue) return req.app.locals.hubQueue;
  if (!defaultLookup) {
    defaultLookup = createHubQueueLookup({ hubUrl: resolveHubUrl() });
  }
  return defaultLookup;
}

/**
 * GET /api/hub/queue/:txid
 * `{ success, enabled, queued, tipHeight, nextFlushHeight, flushIntervalBlocks }`.
 * 503 when the hub cannot be asked right now (down, slow or over budget).
 */
router.get('/api/hub/queue/:txid', async (req, res) => {
  const { txid } = req.params;
  if (!txid || !/^[a-fA-F0-9]{64}$/.test(txid)) {
    return res.status(400).json({ success: false, error: 'Invalid txid' });
  }

  const state = await getLookup(req).lookup(txid);

  if (state === 'unavailable') {
    res.set('Retry-After', '10');
    return res.status(503).json({ success: false, error: 'Hub queue status unavailable' });
  }

  const queued = state === 'queued';
  const tipHeight = Number.isSafeInteger(deps.chainTip?.height) && deps.chainTip.height > 0
    ? deps.chainTip.height
    : null;

  res.set('Cache-Control', 'public, max-age=10');
  return res.json({
    success: true,
    enabled: state !== 'disabled',
    queued,
    tipHeight: queued ? tipHeight : null,
    nextFlushHeight: queued ? nextFlushHeight(tipHeight) : null,
    flushIntervalBlocks: FLUSH_INTERVAL_BLOCKS,
  });
});

module.exports = router;
