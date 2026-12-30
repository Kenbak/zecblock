/**
 * Mempool transaction routes.
 */

const express = require('express');
const router = express.Router();
const { deps } = require('./_helpers');
const { applyListCacheHeaders } = require('../../list-cache');
const { logSafeError } = require('../../lib/safe-log');
const { readConfirmationWaits, readFirstReceived, parseDays: parseWaitDays } = require('../../lib/confirmation-waits');

const { readExpiry } = require('../../lib/mempool-expiry');

const WAITS_CACHE_MS = 60_000;
const waitsCache = new Map();

// Runs `fn` over `items` with at most `limit` in flight at once, instead of
// an unbounded Promise.all — caps concurrent Zebra RPC fan-out per request
// (mirrors the pattern used by /api/tx/raw/batch).
async function mapWithConcurrency(items, limit, fn) {
  const results = new Array(items.length);
  let cursor = 0;
  async function worker() {
    while (cursor < items.length) {
      const index = cursor++;
      results[index] = await fn(items[index], index);
    }
  }
  const workers = Array.from({ length: Math.min(limit, items.length) }, () => worker());
  await Promise.all(workers);
  return results;
}

const MEMPOOL_RPC_CONCURRENCY = 8;
// Mempool contents can change block-to-block (75s target before NU7, 25s after) but also
// shift continuously as wallets broadcast/relay. A short fresh window plus a
// slightly longer stale window lets concurrent requests single-flight onto
// one in-flight Zebra RPC call/response instead of each triggering its own
// getrawmempool + N x getrawtransaction fan-out.
const MEMPOOL_FRESH_TTL_SECONDS = 2;
const MEMPOOL_STALE_TTL_SECONDS = 8;

// Shared, single-flighted lookup of the current mempool txid list. Both
// /api/mempool and /api/mempool/tx/:txid need this; caching it once means a
// burst of requests across either endpoint collapses onto one RPC call.
async function getMempoolTxids() {
  const cached = await deps.listCache.getOrLoad({
    family: 'mempool-txids',
    params: {},
    freshTtlSeconds: MEMPOOL_FRESH_TTL_SECONDS,
    staleTtlSeconds: MEMPOOL_STALE_TTL_SECONDS,
    cacheable: true,
    shouldCache: (value) => Array.isArray(value),
    load: async () => deps.callZebraRPC('getrawmempool', []),
  });
  return Array.isArray(cached.value) ? cached.value : [];
}

// Transparent side of a verbose RPC transaction, counting NU8 post-quantum
// (Bonsai) entries. The node lists them apart from vin/vout, as `pqvin` and
// `pqvout`, but they belong to the same transparent bundle and value pool.
// A v7 (ZIP 248) coinbase has an empty `vin` and a top-level `coinbase`.
function transparentSide(tx) {
  const vin = tx.vin || [];
  const vout = tx.vout || [];
  const pqvin = tx.pqvin || [];
  const pqvout = tx.pqvout || [];
  const isCoinbase = Boolean(tx.coinbase) || Boolean(vin[0]?.coinbase);
  const inputCount = vin.length + pqvin.length;
  const outputCount = vout.length + pqvout.length;
  const outputs = [
    ...vout.map((o) => ({ value: o.value || 0, n: o.n, address: o.scriptPubKey?.addresses?.[0] || null, bonsai: false })),
    // The RPC gives a Bonsai output's lock, not its address.
    ...pqvout.map((o) => ({ value: o.value || 0, n: o.n, address: null, bonsai: true })),
  ];
  return {
    isCoinbase,
    hasTransparentInputs: inputCount > 0 && !isCoinbase,
    hasTransparentOutputs: outputCount > 0,
    inputCount,
    outputCount,
    bonsaiInputs: pqvin.length,
    bonsaiOutputs: pqvout.length,
    outputs,
    totalOutput: outputs.reduce((sum, o) => sum + o.value, 0),
  };
}

async function fetchMempoolTxSummary(txid) {
  const tx = await deps.callZebraRPC('getrawtransaction', [txid, 1]);

  const hasShieldedInputs = (tx.vShieldedSpend && tx.vShieldedSpend.length > 0) ||
                           (tx.vJoinSplit && tx.vJoinSplit.length > 0) ||
                           (tx.orchard && tx.orchard.actions && tx.orchard.actions.length > 0) ||
                           (tx.ironwood && tx.ironwood.actions && tx.ironwood.actions.length > 0);
  const hasShieldedOutputs = (tx.vShieldedOutput && tx.vShieldedOutput.length > 0) ||
                             (tx.vJoinSplit && tx.vJoinSplit.length > 0) ||
                             (tx.orchard && tx.orchard.actions && tx.orchard.actions.length > 0) ||
                             (tx.ironwood && tx.ironwood.actions && tx.ironwood.actions.length > 0);
  const transparent = transparentSide(tx);
  const { hasTransparentInputs, hasTransparentOutputs } = transparent;

  // Determine transaction type
  let txType = 'transparent';
  if (hasShieldedInputs || hasShieldedOutputs) {
    if (hasTransparentInputs || hasTransparentOutputs) {
      txType = 'mixed'; // Shielding or deshielding
    } else {
      txType = 'shielded'; // Fully shielded
    }
  }

  // Calculate size
  const size = tx.hex ? tx.hex.length / 2 : 0;

  // Sum transparent output value (shielded values are encrypted)
  const totalOutput = transparent.totalOutput;

  const valueBalanceSapling = tx.valueBalance ?? 0;
  const valueBalanceOrchard = tx.orchard?.valueBalance ?? 0;
  const valueBalanceIronwood = tx.ironwood?.valueBalance ?? 0;

  return {
    txid: tx.txid,
    size,
    type: txType,
    time: tx.time || Math.floor(Date.now() / 1000),
    vin: transparent.inputCount,
    vout: transparent.outputCount,
    bonsaiInputs: transparent.bonsaiInputs,
    bonsaiOutputs: transparent.bonsaiOutputs,
    hasBonsai: transparent.bonsaiInputs + transparent.bonsaiOutputs > 0,
    vShieldedSpend: tx.vShieldedSpend?.length || 0,
    vShieldedOutput: tx.vShieldedOutput?.length || 0,
    orchardActions: tx.orchard?.actions?.length || 0,
    ironwoodActions: tx.ironwood?.actions?.length || 0,
    hasIronwood: (tx.ironwood?.actions?.length || 0) > 0,
    totalOutput,
    valueBalanceSapling,
    valueBalanceOrchard,
    valueBalanceIronwood,
    version: tx.version,
  };
}

async function buildMempoolResponse() {
  const txids = await getMempoolTxids();

  if (txids.length === 0) {
    return {
      success: true,
      count: 0,
      showing: 0,
      transactions: [],
      stats: {
        total: 0,
        shielded: 0,
        transparent: 0,
        shieldedPercentage: 0,
      },
    };
  }

  // Fetch details for each transaction (limit to 50 for performance), with
  // bounded concurrency instead of one unbounded Promise.all fan-out per
  // request (previously up to 50 concurrent RPC calls at once).
  const txidsToFetch = txids.slice(0, 50);
  const transactions = await mapWithConcurrency(txidsToFetch, MEMPOOL_RPC_CONCURRENCY, async (txid) => {
    try {
      return await fetchMempoolTxSummary(txid);
    } catch (error) {
      logSafeError('Error fetching mempool tx:', error);
      return null;
    }
  });

  // Filter out failed fetches
  const validTransactions = transactions.filter((tx) => tx !== null);

  // Calculate stats
  const shieldedCount = validTransactions.filter(
    (tx) => tx.type === 'shielded' || tx.type === 'mixed'
  ).length;
  const transparentCount = validTransactions.filter((tx) => tx.type === 'transparent').length;

  const stats = {
    total: txids.length,
    shielded: shieldedCount,
    transparent: transparentCount,
    shieldedPercentage: validTransactions.length > 0
      ? Math.round((shieldedCount / validTransactions.length) * 100)
      : 0,
  };

  return {
    success: true,
    count: txids.length,
    showing: validTransactions.length,
    transactions: validTransactions,
    stats,
  };
}

// Mempool endpoint - calls Zebra RPC directly
router.get('/api/mempool', async (req, res) => {
  try {
    const cached = await deps.listCache.getOrLoad({
      family: 'mempool-list',
      params: {},
      freshTtlSeconds: MEMPOOL_FRESH_TTL_SECONDS,
      staleTtlSeconds: MEMPOOL_STALE_TTL_SECONDS,
      cacheable: true,
      shouldCache: (value) => value?.success === true,
      load: buildMempoolResponse,
    });

    applyListCacheHeaders(res, cached);
    res.json(cached.value);
  } catch (error) {
    logSafeError('Mempool API error:', error);
    res.status(500).json({
      success: false,
      error: 'Failed to fetch mempool',
    });
  }
});

/**
 * GET /api/mempool/tx/:txid
 * Check if a specific transaction is in the mempool and return its details.
 * Used by the tx detail page to show a "pending" state instead of "not found".
 */
// Historical confirmation waits recorded by our own observers (migration 063).
router.get('/api/mempool/waits', async (req, res) => {
  const days = parseWaitDays(req.query.days);
  if (days === null) return res.status(400).json({ success: false, error: 'days must be an integer from 7 to 90' });
  try {
    const network = (process.env.ZCASH_NETWORK || process.env.NETWORK || 'mainnet').toLowerCase();
    const cached = waitsCache.get(days);
    let data = cached && cached.expires > Date.now() ? cached.data : null;
    if (!data) {
      data = await readConfirmationWaits(deps.pool, { network, days });
      waitsCache.set(days, { data, expires: Date.now() + WAITS_CACHE_MS });
    }
    res.set('Cache-Control', 'public, max-age=60');
    res.json(data);
  } catch (error) {
    logSafeError('Confirmation waits failed:', error);
    res.status(503).set('Cache-Control', 'no-store').json({ success: false, error: 'Confirmation waits unavailable' });
  }
});

router.get('/api/mempool/tx/:txid', async (req, res) => {
  try {
    const txid = req.params.txid?.toLowerCase();
    if (!txid || !/^[a-f0-9]{64}$/.test(txid)) {
      return res.status(400).json({ success: false, error: 'Invalid txid' });
    }

    if (!(await getMempoolTxids()).includes(txid)) {
      // Null before migration 069, for unknown transactions and when the read fails.
      let expiry = await readExpiry(deps.pool, txid).catch(() => null);
      let pending = false;
      if (expiry && !expiry.expired) {
        // The shared list can be seconds old and miss a transaction that just
        // arrived, so ask the node before saying that this one left.
        try {
          pending = (await deps.callZebraRPC('getrawmempool', [])).includes(txid);
        } catch {
          expiry = null;
        }
      }
      if (!pending) return res.json({ success: true, inMempool: false, expiry });
    }

    const tx = await deps.callZebraRPC('getrawtransaction', [txid, 1]);

    const hasShieldedInputs = (tx.vShieldedSpend?.length > 0) ||
                               (tx.vJoinSplit?.length > 0) ||
                               (tx.orchard?.actions?.length > 0) ||
                               (tx.ironwood?.actions?.length > 0);
    const hasShieldedOutputs = (tx.vShieldedOutput?.length > 0) ||
                                (tx.vJoinSplit?.length > 0) ||
                                (tx.orchard?.actions?.length > 0) ||
                                (tx.ironwood?.actions?.length > 0);
    const transparent = transparentSide(tx);
    const { hasTransparentInputs, hasTransparentOutputs } = transparent;

    let txType = 'transparent';
    if (hasShieldedInputs || hasShieldedOutputs) {
      txType = (hasTransparentInputs || hasTransparentOutputs) ? 'mixed' : 'shielded';
    }

    const size = tx.hex ? tx.hex.length / 2 : 0;
    // Earliest live receipt by our observers; null before migration 063 or
    // when no recorder saw it arrive.
    const firstReceivedAt = await readFirstReceived(deps.pool, tx.txid).catch(() => null);

    const totalOutput = transparent.totalOutput;

    res.json({
      success: true,
      inMempool: true,
      transaction: {
        txid: tx.txid,
        size,
        type: txType,
        version: tx.version,
        locktime: tx.locktime,
        expiryHeight: tx.expiryheight > 0 ? tx.expiryheight : null,
        firstSeen: Math.floor(Date.now() / 1000),
        firstReceivedAt,
        vinCount: transparent.inputCount,
        voutCount: transparent.outputCount,
        bonsaiInputs: transparent.bonsaiInputs,
        bonsaiOutputs: transparent.bonsaiOutputs,
        hasBonsai: transparent.bonsaiInputs + transparent.bonsaiOutputs > 0,
        saplingSpendCount: tx.vShieldedSpend?.length || 0,
        saplingOutputCount: tx.vShieldedOutput?.length || 0,
        orchardActions: tx.orchard?.actions?.length || 0,
        ironwoodActions: tx.ironwood?.actions?.length || 0,
        hasIronwood: (tx.ironwood?.actions?.length || 0) > 0,
        valueBalanceIronwood: tx.ironwood?.valueBalance ?? 0,
        totalOutput,
        outputs: transparent.outputs,
      },
    });
  } catch (error) {
    logSafeError('Mempool tx lookup error:', error);
    res.status(500).json({ success: false, error: 'Failed to check mempool' });
  }
});

module.exports = router;
module.exports.transparentSide = transparentSide;
