/**
 * Zero-indexer hub queue lookup.
 *
 * A wallet that sends a Sapling or Orchard migration through a zero-indexer
 * shim hands it to a hub. The hub holds it and publishes its batch at the next
 * multiple of FLUSH_INTERVAL_BLOCKS. Until then the transaction is in no node's
 * mempool, so the explorer would report it as missing.
 *
 * The hub answers `POST /transaction` with a raw 32-byte body (the display
 * txid's bytes reversed):
 *   - 200, header `x-tx-height: 0`, empty body: queued at the hub.
 *   - 200 with transaction bytes: known to the hub's own indexer.
 *   - 404: unknown to the hub.
 *
 * Privacy limits:
 *   - Only the per-txid answer leaves this module. The hub exposes no queue
 *     size, and this module derives none.
 *   - Txids are never logged.
 *   - Answers are cached per txid and concurrent lookups for one txid share a
 *     single hub request. A global token bucket and an in-flight cap bound the
 *     rate of hub requests whatever the request mix, so the explorer cannot be
 *     used to multiply lookups against the hub. Over budget, the answer is
 *     `unavailable` and no hub request is made.
 */

'use strict';

const FLUSH_INTERVAL_BLOCKS = 60;
const TXID_PATTERN = /^[0-9a-f]{64}$/;

const DEFAULTS = {
  timeoutMs: 5_000,
  queuedTtlMs: 15_000,
  notQueuedTtlMs: 10_000,
  maxCacheEntries: 2_000,
  maxInFlight: 4,
  ratePerSecond: 2,
  burst: 10,
  // A queued answer has an empty body. Anything longer is transaction bytes,
  // which this module never reads past this cap.
  maxBodyBytes: 4 * 1024 * 1024,
};

function nextFlushHeight(tipHeight) {
  if (!Number.isSafeInteger(tipHeight) || tipHeight <= 0) return null;
  return (Math.floor(tipHeight / FLUSH_INTERVAL_BLOCKS) + 1) * FLUSH_INTERVAL_BLOCKS;
}

/**
 * The hub URL for `network` from the attestation registry: the hub most of
 * that network's shims point at, else its only listed hub. Null when the
 * registry lists none.
 */
function registryHubUrl(registry, network) {
  if (!Array.isArray(registry)) return null;
  const hubs = registry.filter((e) => e?.role === 'hub' && e.network === network && typeof e.hostname === 'string');
  if (hubs.length === 0) return null;
  const refs = new Map();
  for (const e of registry) {
    if (e?.role === 'shim' && e.network === network && e.hubId) refs.set(e.hubId, (refs.get(e.hubId) || 0) + 1);
  }
  const ranked = [...hubs].sort((a, b) => (refs.get(b.id) || 0) - (refs.get(a.id) || 0));
  const hostname = ranked[0].hostname.trim().toLowerCase();
  if (!/^[a-z0-9.-]+$/.test(hostname)) return null;
  return `https://${hostname}`;
}

function loadRegistry() {
  try {
    return require('../../data/attestation-endpoints.json');
  } catch {
    return null;
  }
}

/**
 * ZERO_INDEXER_HUB_URL when set (an empty value is unset), else the registry's
 * mainnet hub on a mainnet API. Other networks get no hub.
 */
function resolveHubUrl(env = process.env, registry = loadRegistry()) {
  const configured = typeof env.ZERO_INDEXER_HUB_URL === 'string' ? env.ZERO_INDEXER_HUB_URL.trim() : '';
  if (configured) return configured;
  const network = (env.ZCASH_NETWORK || env.NETWORK || 'mainnet').toLowerCase();
  if (network !== 'mainnet') return null;
  return registryHubUrl(registry, 'mainnet');
}

function txidToHubKey(txid) {
  return Buffer.from(txid, 'hex').reverse();
}

function classifyHubResponse(status, txHeight, bodyLength) {
  if (status === 404) return 'not_queued';
  if (status !== 200) return 'unavailable';
  if (txHeight === '0' && bodyLength === 0) return 'queued';
  return 'not_queued';
}

function createHubQueueLookup(options = {}) {
  const config = { ...DEFAULTS, ...options };
  const hubUrl = typeof config.hubUrl === 'string' && config.hubUrl.trim()
    ? config.hubUrl.trim().replace(/\/+$/, '')
    : null;
  const fetchImpl = config.fetchImpl || globalThis.fetch;
  const now = config.now || Date.now;

  const cache = new Map();
  const pending = new Map();
  let inFlight = 0;
  let tokens = config.burst;
  let refilledAt = now();

  function takeToken() {
    const current = now();
    const elapsed = Math.max(0, current - refilledAt) / 1000;
    tokens = Math.min(config.burst, tokens + elapsed * config.ratePerSecond);
    refilledAt = current;
    if (tokens < 1) return false;
    tokens -= 1;
    return true;
  }

  function readCache(txid) {
    const entry = cache.get(txid);
    if (!entry) return null;
    if (entry.expiresAt <= now()) {
      cache.delete(txid);
      return null;
    }
    return entry.state;
  }

  function writeCache(txid, state) {
    const ttl = state === 'queued' ? config.queuedTtlMs : state === 'not_queued' ? config.notQueuedTtlMs : 0;
    if (ttl <= 0) return;
    cache.delete(txid);
    cache.set(txid, { state, expiresAt: now() + ttl });
    while (cache.size > config.maxCacheEntries) {
      cache.delete(cache.keys().next().value);
    }
  }

  async function readBodyLength(response) {
    if (!response.body) return 0;
    const reader = response.body.getReader();
    let length = 0;
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        length += value.byteLength;
        // One byte is enough to know the answer is not the queued sentinel.
        if (length > 0) break;
      }
    } finally {
      reader.cancel().catch(() => {});
    }
    return length;
  }

  async function askHub(txid) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), config.timeoutMs);
    try {
      const response = await fetchImpl(`${hubUrl}/transaction`, {
        method: 'POST',
        headers: { 'content-type': 'application/octet-stream' },
        body: txidToHubKey(txid),
        signal: controller.signal,
        redirect: 'error',
      });
      const bodyLength = response.status === 200 ? await readBodyLength(response) : 0;
      if (response.status !== 200 && response.body) {
        response.body.cancel().catch(() => {});
      }
      return classifyHubResponse(response.status, response.headers.get('x-tx-height'), bodyLength);
    } catch {
      return 'unavailable';
    } finally {
      clearTimeout(timer);
    }
  }

  async function lookup(rawTxid) {
    if (!hubUrl) return 'disabled';
    const txid = typeof rawTxid === 'string' ? rawTxid.toLowerCase() : '';
    if (!TXID_PATTERN.test(txid)) return 'invalid';

    const cached = readCache(txid);
    if (cached) return cached;

    const shared = pending.get(txid);
    if (shared) return shared;

    if (inFlight >= config.maxInFlight || !takeToken()) return 'unavailable';

    inFlight += 1;
    const request = askHub(txid)
      .then((state) => {
        writeCache(txid, state);
        return state;
      })
      .finally(() => {
        inFlight -= 1;
        pending.delete(txid);
      });
    pending.set(txid, request);
    return request;
  }

  return { lookup, enabled: Boolean(hubUrl) };
}

module.exports = {
  FLUSH_INTERVAL_BLOCKS,
  createHubQueueLookup,
  classifyHubResponse,
  nextFlushHeight,
  registryHubUrl,
  resolveHubUrl,
  txidToHubKey,
};
