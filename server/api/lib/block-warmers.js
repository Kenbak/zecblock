'use strict';

// Rebuild expensive per-block results right after a new block, so the first
// visitor after the block does not wait for them.
//
// Routes whose cache is keyed by the chain tip (rich list, exposed summary,
// migration panels) call touch(id, rebuild) on every request. When the tip
// changes, onTip(tip) runs rebuild(tip) once for every id touched within the
// last `hotMs`, one after another in the background. Ids nobody asked for
// recently are dropped, so idle pages cost nothing. Data stays per-block live:
// this only moves the rebuild from the visitor's request to the block arrival.

function createBlockWarmers({ hotMs = 10 * 60 * 1000, maxEntries = 64, now = () => Date.now(), logger = console } = {}) {
  const entries = new Map();
  let running = null;
  let pendingTip = null;

  function touch(id, rebuild) {
    if (typeof rebuild !== 'function') return;
    if (!entries.has(id) && entries.size >= maxEntries) entries.delete(entries.keys().next().value);
    entries.set(id, { rebuild, lastUsed: now() });
  }

  async function runFor(tip) {
    for (const [id, entry] of [...entries]) {
      if (now() - entry.lastUsed > hotMs) {
        entries.delete(id);
        continue;
      }
      try {
        await entry.rebuild(tip);
      } catch (error) {
        logger?.warn?.(`[block-warmers] ${id} failed: ${error?.message || error}`);
      }
    }
  }

  // At most one pass runs at a time. A tip that arrives during a pass is
  // remembered and runs next; intermediate tips are skipped.
  function onTip(tip) {
    if (!tip || !Number.isInteger(tip.height)) return running;
    if (running) {
      pendingTip = tip;
      return running;
    }
    running = (async () => {
      let next = tip;
      while (next) {
        pendingTip = null;
        await runFor(next);
        next = pendingTip;
      }
    })().finally(() => { running = null; });
    return running;
  }

  return { touch, onTip, size: () => entries.size };
}

// Register a list-cache read keyed by `params.tipHeight` for rebuilding on the
// next block: same family, page parameters and loader, new tip height.
function warmTipKeyed(warmers, listCache, options) {
  if (!warmers?.touch || !listCache?.getOrLoad || !options?.cacheable) return;
  const params = options.params || {};
  if (!('tipHeight' in params)) return;
  const { tipHeight: _current, ...page } = params;
  warmers.touch(`${options.family}:${JSON.stringify(page)}`, (tip) => listCache.getOrLoad({
    ...options,
    params: { ...page, tipHeight: tip.height },
  }));
}

module.exports = { createBlockWarmers, warmTipKeyed };
