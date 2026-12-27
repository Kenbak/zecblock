'use strict';

const { parseFilters, readAnalytics } = require('../../lib/crosschain/analytics');
const { logSafeError } = require('./safe-log');

// Both routes share one background slot. Foreground reads never chain onto it.
let background = Promise.resolve();

function createAnalyticsCache({ maxEntries, now = Date.now, read = readAnalytics }) {
  const pools = new WeakMap();
  return async function analytics(pool, query, { v2 = false, venue = 'near' } = {}) {
    const { period, granularity } = parseFilters(query);
    const key = JSON.stringify([venue, v2, period, granularity]);
    if (!pools.has(pool)) pools.set(pool, { entries: new Map(), pending: new Map() });
    const { entries, pending } = pools.get(pool);
    const entry = entries.get(key);

    function load() {
      if (pending.has(key)) return pending.get(key);
      // A queued refresh may have expired while another key was running.
      // Promote it to a foreground read and skip its turn in the queue.
      if (entry) entry.queued = false;
      const at = now();
      const work = Promise.resolve()
        .then(() => read(pool, query, { v2, venue, now: new Date(at) }))
        .then(value => {
          entries.delete(key);
          if (entries.size >= maxEntries) entries.delete(entries.keys().next().value);
          entries.set(key, { at, value });
          return value;
        })
        .finally(() => pending.delete(key));
      pending.set(key, work);
      return work;
    }

    const age = entry ? now() - entry.at : Infinity;
    let result;
    if (age >= 10 * 60_000) {
      result = await load();
    } else {
      result = entry.value;
      if (age >= 60_000 && !entry.queued && !pending.has(key)) {
        entry.queued = true;
        background = background.then(() => {
          if (entry.queued && entries.get(key) === entry) return load();
        }).catch(error => logSafeError('Cross-chain analytics refresh failed', error));
      }
    }

    const { coverage } = result;
    const watermark = venue === 'near' ? coverage.syncedThrough : coverage.providerObservedAt;
    if (!coverage.stale && (!watermark || now() - Date.parse(watermark) > 20 * 60_000)) {
      return { ...result, coverage: { ...coverage, stale: true } };
    }
    return result;
  };
}

module.exports = { createAnalyticsCache };
