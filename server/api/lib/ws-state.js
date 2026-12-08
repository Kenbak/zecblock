'use strict';

/**
 * In-memory WebSocket state helpers extracted from server.js so they can be
 * unit-tested directly without spinning up PostgreSQL/Redis/gRPC.
 *
 * 1. `createChainTipState`: caches the latest canonical chain tip in memory,
 *    seeds once on startup (with single-flight coalescing if WS clients connect
 *    before boot finishes), and serves initial `chain_tip` snapshots with zero
 *    per-connection database queries.
 *
 * 2. `createRawMempoolTracker`: tracks active `raw_mempool` service subscribers
 *    idempotently so sockets emitting both `'error'` and `'close'` decrement
 *    the subscriber counter at most once.
 */

function createChainTipState({
  queryLatestBlock,
  onChange = () => {},
  nowSeconds = () => Math.floor(Date.now() / 1000),
} = {}) {
  if (typeof queryLatestBlock !== 'function') {
    throw new TypeError('queryLatestBlock is required');
  }

  let tip = { height: 0, hash: '', timestamp: 0 };
  let seedInFlight = null;

  function setTip(nextTip) {
    tip = nextTip;
    onChange(tip);
    return tip;
  }

  function updateFromBlock(block) {
    if (!block || typeof block !== 'object') return tip;
    const height = parseInt(block.height, 10);
    if (!Number.isSafeInteger(height) || height <= 0) return tip;
    if (height < tip.height) return tip;

    const hash = typeof block.hash === 'string' ? block.hash : '';
    const parsedTs = block.timestamp != null ? parseInt(block.timestamp, 10) : NaN;
    let timestamp;
    if (Number.isSafeInteger(parsedTs) && parsedTs > 0) {
      timestamp = parsedTs;
    } else if (height === tip.height && tip.timestamp > 0) {
      timestamp = tip.timestamp;
    } else {
      timestamp = nowSeconds();
    }

    return setTip({ height, hash, timestamp });
  }

  async function seed() {
    if (tip.height > 0) return tip;
    if (seedInFlight) return seedInFlight;

    seedInFlight = (async () => {
      try {
        const row = await queryLatestBlock();
        if (row) {
          updateFromBlock(row);
        }
        return tip.height > 0 ? tip : null;
      } finally {
        seedInFlight = null;
      }
    })();

    return seedInFlight;
  }

  async function getInitialTip() {
    if (tip.height > 0) return tip;
    return seed();
  }

  return {
    get: () => tip,
    updateFromBlock,
    seed,
    getInitialTip,
  };
}

function createRawMempoolTracker() {
  let count = 0;

  function ensureSubscriptions(ws) {
    if (!ws.subscriptions) {
      ws.subscriptions = new Set();
    }
    return ws.subscriptions;
  }

  return {
    subscribe(ws) {
      const subs = ensureSubscriptions(ws);
      if (subs.has('raw_mempool')) return false;
      subs.add('raw_mempool');
      count += 1;
      return true;
    },
    unsubscribe(ws) {
      const subs = ws?.subscriptions;
      if (!subs || !subs.has('raw_mempool')) return false;
      subs.delete('raw_mempool');
      count = Math.max(0, count - 1);
      return true;
    },
    cleanup(ws) {
      return this.unsubscribe(ws);
    },
    getCount() {
      return count;
    },
  };
}

module.exports = {
  createChainTipState,
  createRawMempoolTracker,
};
