'use strict';

// fastz.cash publishes its current wallet-server names in a machine-readable
// status document. Zcash Labs adds, moves and retires regions often, so the
// wallet-servers page and the fork monitor read the list from there instead
// of a hand-kept copy. The bundled registry entry stays as the fallback.
//
// The document is fetched by this server only; no visitor's browser contacts
// fastz.cash. It is untrusted: an entry is kept only when its host is exactly
// `<id>.fastz.cash` on port 443, so the directory can name fastz.cash servers
// but never point our probes at another host.

const DIRECTORY_URL = 'https://status.fastz.cash/data/status.json';
const DIRECTORY_SCHEMA = 'fastz-status/1';
const REFRESH_MS = 15 * 60_000;
const RETRY_MS = 2 * 60_000;
const FETCH_DEADLINE_MS = 8_000;
const MAX_BYTES = 512 * 1024;
const MAX_ENDPOINTS = 64;
const KIND_ORDER = { global: 0, area: 1, region: 2 };

function cleanLabel(value) {
  if (typeof value !== 'string') return null;
  const text = value.normalize('NFC').replace(/[\p{Cc}\p{Cf}]/gu, '').replace(/\s+/g, ' ').trim();
  return text && text.length <= 48 ? text : null;
}

function coordinate(value, limit) {
  return typeof value === 'number' && Number.isFinite(value) && Math.abs(value) <= limit
    ? Math.round(value * 100) / 100 : null;
}

/** Registry-shaped endpoints from a status document, or null when it is unusable. */
function parseDirectory(body) {
  if (!body || typeof body !== 'object' || body.schema !== DIRECTORY_SCHEMA) return null;
  if (body.network?.chain !== undefined && body.network.chain !== 'main') return null;
  if (!Array.isArray(body.endpoints) || body.endpoints.length > MAX_ENDPOINTS) return null;
  const seen = new Set();
  const endpoints = [];
  for (const item of body.endpoints) {
    const id = typeof item?.id === 'string' ? item.id : '';
    if (!/^[a-z][a-z0-9]{1,15}$/.test(id) || seen.has(id)) continue;
    if (!(item.kind in KIND_ORDER) || item.host !== `${id}.fastz.cash` || item.port !== 443) continue;
    const label = cleanLabel(item.label);
    if (!label) continue;
    seen.add(id);
    const endpoint = { id: `fastz-${id}`, host: item.host, port: 443, scope: item.kind, label };
    // Only a single region has a fixed position; global and area names route by caller.
    const lat = coordinate(item.lat, 90);
    const lon = coordinate(item.lon, 180);
    if (item.kind === 'region' && lat !== null && lon !== null) Object.assign(endpoint, { lat, lon });
    endpoints.push(endpoint);
  }
  // A document without the global name or any region is broken or partial;
  // keep the previous list rather than dropping servers from monitoring.
  if (!endpoints.some((e) => e.id === 'fastz-rpc' && e.scope === 'global')) return null;
  if (!endpoints.some((e) => e.scope === 'region')) return null;
  return endpoints
    .map((endpoint, index) => ({ endpoint, index }))
    .sort((a, b) => KIND_ORDER[a.endpoint.scope] - KIND_ORDER[b.endpoint.scope] || a.index - b.index)
    .map(({ endpoint }) => endpoint);
}

async function readBounded(response, maxBytes) {
  const reader = response.body?.getReader();
  if (!reader) throw new Error('Missing response body');
  const chunks = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxBytes) throw new Error('Directory exceeds byte limit');
      chunks.push(value);
    }
  } catch (error) {
    void reader.cancel().catch(() => {});
    throw error;
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

async function fetchDirectory({ fetchImpl = globalThis.fetch, url = DIRECTORY_URL, deadlineMs = FETCH_DEADLINE_MS } = {}) {
  const response = await fetchImpl(url, {
    headers: { Accept: 'application/json' },
    redirect: 'error',
    signal: AbortSignal.timeout(deadlineMs),
  });
  if (!response.ok) throw new Error(`Directory HTTP ${response.status}`);
  const endpoints = parseDirectory(await readBounded(response, MAX_BYTES));
  if (!endpoints) throw new Error('Directory failed validation');
  return endpoints;
}

function createFastzDirectory({ fetchList = () => fetchDirectory(), now = Date.now, refreshMs = REFRESH_MS, retryMs = RETRY_MS } = {}) {
  let live = null;
  let fetchedAtMs = null;
  let nextAttemptMs = 0;
  let inflight = null;
  // Nothing is fetched until the server starts the reader, so tests and
  // scripts that load the registry never reach the network.
  let started = false;

  function refresh() {
    if (inflight) return inflight;
    inflight = Promise.resolve()
      .then(() => fetchList())
      .then((endpoints) => {
        live = endpoints;
        fetchedAtMs = now();
        nextAttemptMs = fetchedAtMs + refreshMs;
      }, () => {
        // Keep the last good list; try again soon rather than every read.
        nextAttemptMs = now() + retryMs;
      })
      .finally(() => { inflight = null; });
    return inflight;
  }

  /** The live list, or null before one has been read. Starts a refresh when due. */
  function endpoints() {
    if (started && now() >= nextAttemptMs) void refresh();
    return live;
  }

  /** As endpoints(), but waits for the first read so callers start on the live list. */
  async function current() {
    if (started && !live && now() >= nextAttemptMs) await refresh();
    return endpoints();
  }

  function start() {
    started = true;
    return refresh();
  }

  return {
    start,
    endpoints,
    current,
    refresh,
    fetchedAt: () => (fetchedAtMs === null ? null : new Date(fetchedAtMs).toISOString()),
  };
}

// One shared reader for the process: the wallet-servers page and the fork
// monitor see the same list.
const shared = createFastzDirectory();

module.exports = {
  DIRECTORY_URL, DIRECTORY_SCHEMA, REFRESH_MS, RETRY_MS, MAX_ENDPOINTS,
  parseDirectory, fetchDirectory, createFastzDirectory, shared,
};
