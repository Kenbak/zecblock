/**
 * Transaction write routes — broadcast and submit.
 */

const express = require('express');
const router = express.Router();
const { validate } = require('../../validation');
const { deps } = require('./_helpers');
const { logSafeError } = require('../../lib/safe-log');

/**
 * POST /api/tx/broadcast
 * Broadcast a raw signed transaction to the Zcash network
 * Body: { "rawTx": "hex-encoded-raw-transaction" }
 *
 * Note: This only accepts a raw transaction hex (already signed).
 * No private keys or viewing keys are involved - the TX is fully
 * constructed and signed client-side before being sent here.
 */
router.post('/api/tx/broadcast', validate('txBroadcast'), async (req, res) => {
  try {
    const { rawTx } = req.body;

    if (!rawTx || typeof rawTx !== 'string') {
      return res.status(400).json({
        success: false,
        error: 'Missing or invalid rawTx parameter. Provide a hex-encoded signed transaction.',
      });
    }

    // Basic hex validation
    if (!/^(?:[0-9a-fA-F]{2})+$/.test(rawTx)) {
      return res.status(400).json({
        success: false,
        error: 'rawTx must be a valid hex string.',
      });
    }

    console.log(`📡 [BROADCAST] Broadcasting transaction (${rawTx.length / 2} bytes)...`);

    const txid = await deps.callZebraRPC('sendrawtransaction', [rawTx]);

    console.log('✅ [BROADCAST] Transaction broadcast successfully');

    res.json({
      success: true,
      txid,
    });
  } catch (error) {
    logSafeError('❌ [BROADCAST] Error:', error);
    // Only the node's own answer is a rejection. After a timeout or a lost
    // connection the transaction may already be on the network.
    if (error?.nodeResponded) return res.status(400).json({ success: false, error: 'Failed to broadcast transaction' });
    res.status(502).json({ success: false, error: 'Broadcast could not be confirmed' });
  }
});

module.exports = router;
