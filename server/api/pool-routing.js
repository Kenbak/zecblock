/**
 * Read/write pool routing with circuit breaker.
 *
 * When REPLICA_DATABASE_URL is set, read queries are routed to the replica
 * as long as it is healthy and within acceptable lag. A circuit breaker
 * ensures that when the replica fails (unreachable, lagging, errors), all
 * reads automatically and instantly fall back to the primary — no stale
 * data, no user-visible errors.
 *
 * Circuit breaker states:
 *   CLOSED  — replica is healthy, reads go to replica
 *   OPEN    — replica is broken, all reads go to primary
 *   HALF_OPEN — probing replica with a single test query
 *
 * Lag is tracked apart from the circuit: a replica can answer every query and
 * still be behind. Once measured as behind it gets no reads until a later lag
 * check finds it caught up; successful queries never clear that.
 *
 * The smart read pool (createSmartReadPool) wraps this logic into a
 * drop-in replacement for pg.Pool, so routes need zero changes.
 */

const { Pool } = require('pg');
const { logSafeError, logSafeWarn } = require('./lib/safe-log');
const { measureRequestTiming } = require('./request-timing-context');

const MAX_ACCEPTABLE_LAG_BLOCKS = 3;
const FAILURE_THRESHOLD = 3;
const OPEN_DURATION_MS = 30_000;
const HEALTH_CHECK_INTERVAL_MS = 15_000;
const LAG_CHECK_INTERVAL_MS = 30_000;

// Client-side statement/query bound for the replica connection pool,
// mirroring the primary pool's own statement_timeout/query_timeout
// (server.js). Without this, a replica that's up but stuck (e.g. a
// recovery conflict, a long-held lock during hot_standby_feedback
// contention, or a half-open network path) can hang a query — and hence a
// route relying on the replica, or the periodic health check itself —
// indefinitely instead of failing fast into the primary fallback.
const REPLICA_QUERY_TIMEOUT_MS = 15_000;

// The client-side bound is a little longer than statement_timeout, so an
// over-long query is cancelled by PostgreSQL and arrives as SQLSTATE 57014: a
// slow query, not a broken replica. With equal bounds the driver often gave up
// first with a code-less "Query read timeout", which tripped the circuit
// breaker and ran the same heavy query again on the primary. A replica that
// has really stopped answering still fails at this bound.
const REPLICA_CLIENT_TIMEOUT_MS = REPLICA_QUERY_TIMEOUT_MS + 2_000;

// Hard upper bound on the periodic health-check probe and the lag check,
// independent of (and tighter than) REPLICA_QUERY_TIMEOUT_MS, so a hung
// replica is detected and marked as a failure well before the health
// check's own interval would otherwise elapse.
const REPLICA_HEALTH_CHECK_TIMEOUT_MS = 5_000;

/**
 * Races `promise` against a timer, rejecting with a clearly-labeled error
 * if `promise` hasn't settled within `timeoutMs`. Used to hard-bound the
 * replica health check and lag check so a hung connection can't stall
 * either past their own timeout, independent of whatever the underlying
 * driver/network stack would otherwise do.
 */
function withTimeout(promise, timeoutMs, label) {
  const wrapped = Promise.resolve(promise);
  // If the timeout wins the race below, `wrapped` may still reject later
  // (e.g. the query eventually errors on a hung connection) — observe that
  // separately so it doesn't surface as an unhandled rejection.
  wrapped.catch(() => {});

  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${label} timed out after ${timeoutMs}ms`)), timeoutMs);
  });
  return Promise.race([wrapped, timeout]).finally(() => clearTimeout(timer));
}

const CircuitState = { CLOSED: 'CLOSED', OPEN: 'OPEN', HALF_OPEN: 'HALF_OPEN' };

let primaryPool = null;
let replicaPool = null;
let _replicaRole = 'not_configured';
let _lastLagCheck = 0;
let _cachedLag = 0;
let _replicaBehind = false;
let _tipMismatches = 0;

let _circuitState = CircuitState.CLOSED;
let _consecutiveFailures = 0;
let _circuitOpenedAt = 0;
let _halfOpenProbeInFlight = false;
let _healthCheckTimer = null;

/**
 * Errors that are deterministic to the query itself rather than signs of a
 * broken replica. Retrying them on the primary only doubles latency/load and
 * must not count toward tripping the replica circuit breaker.
 *
 * Note: PostgreSQL replica recovery conflicts use SQLSTATE 40001
 * (serialization_failure), NOT 57014, so recovery conflicts still fall back
 * to the primary.
 */
function isNonRetryableQueryError(err) {
  if (!err || typeof err.code !== 'string') return false;
  if (err.code === '57014') return true; // query_canceled (e.g. statement_timeout)
  return /^(22|23|42)/.test(err.code);   // data exception, integrity constraint, syntax/access/schema
}

function configure({ primary, replica = null }) {
  primaryPool = primary;
  replicaPool = replica;
  // Explicitly injected pools are used by tests and trusted in-process
  // callers. Environment-created pools are verified separately below.
  _replicaRole = replica ? 'standby' : 'not_configured';
  _circuitState = CircuitState.CLOSED;
  _consecutiveFailures = 0;
  _circuitOpenedAt = 0;
  _halfOpenProbeInFlight = false;
  _lastLagCheck = 0;
  _cachedLag = 0;
  _replicaBehind = false;
  _tipMismatches = 0;
}

function configureFromEnv({ primary }) {
  primaryPool = primary;
  const replicaUrl = process.env.REPLICA_DATABASE_URL;
  if (replicaUrl) {
    replicaPool = new Pool({
      connectionString: replicaUrl,
      max: 10,
      idleTimeoutMillis: 30000,
      connectionTimeoutMillis: 5000,
      // Client-side bounds mirroring the primary pool (server.js) — a
      // route or health probe hitting the replica can never hang past
      // this regardless of what the replica or the network is doing.
      statement_timeout: REPLICA_QUERY_TIMEOUT_MS,
      query_timeout: REPLICA_CLIENT_TIMEOUT_MS,
      application_name: 'cipherscan-api-replica',
    });
    replicaPool.on('error', (err) => {
      logSafeError('[pool:replica] Idle client error:', err);
      _recordFailure();
    });
    _replicaRole = 'checking';
    console.log('[pool-routing] Replica pool configured — awaiting standby verification');
    _startHealthCheck();
  } else {
    replicaPool = null;
    _replicaRole = 'not_configured';
  }
}

async function verifyReplicaRole() {
  if (!replicaPool) return false;
  try {
    const result = await withTimeout(
      replicaPool.query('SELECT pg_is_in_recovery() AS in_recovery'),
      REPLICA_HEALTH_CHECK_TIMEOUT_MS,
      'replica role check',
    );
    if (result.rows[0]?.in_recovery !== true) {
      _replicaRole = 'not_in_recovery';
      _consecutiveFailures = Math.max(_consecutiveFailures, FAILURE_THRESHOLD);
      _circuitState = CircuitState.OPEN;
      _circuitOpenedAt = Date.now();
      _halfOpenProbeInFlight = false;
      logSafeWarn(
        '[pool-routing] Replica role validation failed:',
        new Error('configured replica is not in recovery; reads remain on primary'),
      );
      return false;
    }
    _replicaRole = 'standby';
    return true;
  } catch (err) {
    _replicaRole = 'unavailable';
    _recordFailure();
    logSafeWarn('[pool-routing] Could not verify replica role; reads remain on primary:', err);
    return false;
  }
}

function _recordFailure() {
  _consecutiveFailures++;
  if (_circuitState === CircuitState.HALF_OPEN) {
    _halfOpenProbeInFlight = false;
    _circuitState = CircuitState.OPEN;
    _circuitOpenedAt = Date.now();
    console.warn(`[circuit-breaker] Re-OPENED from HALF_OPEN after failed probe — reads falling back to primary`);
    return;
  }
  if (_consecutiveFailures >= FAILURE_THRESHOLD && _circuitState === CircuitState.CLOSED) {
    _circuitState = CircuitState.OPEN;
    _circuitOpenedAt = Date.now();
    console.warn(`[circuit-breaker] OPENED after ${_consecutiveFailures} failures — reads falling back to primary`);
  }
}

function _recordSuccess() {
  _halfOpenProbeInFlight = false;
  if (_consecutiveFailures > 0 || _circuitState !== CircuitState.CLOSED) {
    console.log(`[circuit-breaker] Replica healthy — circuit CLOSED`);
  }
  _consecutiveFailures = 0;
  _circuitState = CircuitState.CLOSED;
}

// Pure read-only check used by pool metric getters (must never mutate state).
function _isReplicaActive() {
  return Boolean(replicaPool) && _replicaRole === 'standby' && !_replicaBehind && _circuitState === CircuitState.CLOSED;
}

// Acquires permission to send a request to the replica. In HALF_OPEN, admits
// only a single in-flight probe; concurrent callers route to the primary until
// the probe settles.
function _acquireReplicaSlot() {
  if (!replicaPool) return { useReplica: false, isProbe: false };
  if (_replicaRole !== 'standby') return { useReplica: false, isProbe: false };
  if (_replicaBehind) return { useReplica: false, isProbe: false };
  if (_circuitState === CircuitState.CLOSED) return { useReplica: true, isProbe: false };
  if (_circuitState === CircuitState.OPEN) {
    if (Date.now() - _circuitOpenedAt >= OPEN_DURATION_MS) {
      _circuitState = CircuitState.HALF_OPEN;
      _halfOpenProbeInFlight = true;
      console.log('[circuit-breaker] HALF_OPEN — probing replica');
      return { useReplica: true, isProbe: true };
    }
    return { useReplica: false, isProbe: false };
  }
  // HALF_OPEN: admit only one probe at a time.
  if (!_halfOpenProbeInFlight) {
    _halfOpenProbeInFlight = true;
    return { useReplica: true, isProbe: true };
  }
  return { useReplica: false, isProbe: false };
}

function _startHealthCheck() {
  if (_healthCheckTimer) return;
  _healthCheckTimer = setInterval(async () => {
    if (!replicaPool) return;
    try {
      if (await verifyReplicaRole()) {
        // A measured lag updates _replicaBehind. Infinity means the check got
        // no answer, which counts as a failure like any other.
        if (Number.isFinite(await replicaLagBlocks())) _recordSuccess();
        else _recordFailure();
      }
      // verifyReplicaRole() already recorded failure or opened the circuit on
      // role mismatch; avoid double-counting here.
    } catch {
      _recordFailure();
    }
  }, HEALTH_CHECK_INTERVAL_MS);
  _healthCheckTimer.unref();
}

function getWritePool() {
  if (!primaryPool) throw new Error('pool-routing: primary pool not configured');
  return primaryPool;
}

function getReadPool() {
  if (!replicaPool) return getWritePool();
  return replicaPool;
}

/**
 * Create a smart read pool that transparently routes queries through the
 * circuit breaker. Drop-in replacement for pg.Pool — same .query() API.
 *
 * When circuit is CLOSED → try replica, fall back to primary on replica/transport errors.
 * When circuit is OPEN → go straight to primary (zero replica latency).
 * When circuit is HALF_OPEN → probe replica with a single in-flight query; concurrent
 *   callers route to primary until the probe settles.
 * Non-retryable query errors (e.g. statement_timeout 57014, syntax/schema errors) are
 *   re-thrown directly instead of re-executing on the primary or tripping the breaker.
 */
function createSmartReadPool() {
  return {
    async query(text, params) {
      return queryWithReplicaFallback(text, params);
    },
    async connect() {
      const { useReplica, isProbe } = _acquireReplicaSlot();
      if (!useReplica) {
        return primaryPool.connect();
      }
      try {
        const client = await replicaPool.connect();
        _recordSuccess();
        return client;
      } catch (err) {
        if (isProbe) _halfOpenProbeInFlight = false;
        _recordFailure();
        logSafeWarn('[pool-routing] Replica connect failed, falling back to primary:', err);
        return primaryPool.connect();
      }
    },
    get totalCount() { return (_isReplicaActive() ? replicaPool : primaryPool).totalCount; },
    get idleCount() { return (_isReplicaActive() ? replicaPool : primaryPool).idleCount; },
    get waitingCount() { return (_isReplicaActive() ? replicaPool : primaryPool).waitingCount; },
    on(...args) { return primaryPool.on(...args); },
  };
}

async function queryWithReplicaFallback(text, params) {
  return measureRequestTiming('database', async () => {
    const { useReplica, isProbe } = _acquireReplicaSlot();
    if (!useReplica) {
      return primaryPool.query(text, params);
    }
    try {
      const result = await replicaPool.query(text, params);
      _recordSuccess();
      return result;
    } catch (err) {
      if (isProbe) _halfOpenProbeInFlight = false;
      if (isNonRetryableQueryError(err)) {
        // The replica answered with a deterministic query error (such as
        // statement_timeout 57014). Do not amplify load onto the primary or
        // falsely trip the circuit breaker.
        throw err;
      }
      _recordFailure();
      logSafeWarn('[pool-routing] Replica query failed, falling back to primary:', err);
      return primaryPool.query(text, params);
    }
  });
}

async function replicaLagBlocks() {
  if (!replicaPool) return 0;
  const now = Date.now();
  if (now - _lastLagCheck < LAG_CHECK_INTERVAL_MS) return _cachedLag;
  try {
    // Replica first: the primary is then at least as recent as what it is
    // compared with.
    const { primaryHeight, replicaHeight, sameBlock } = await withTimeout((async () => {
      const replicaTip = (await replicaPool.query('SELECT height AS h, hash FROM blocks ORDER BY height DESC LIMIT 1')).rows[0];
      const height = parseInt(replicaTip?.h, 10) || 0;
      const primary = (await primaryPool.query(
        'SELECT (SELECT MAX(height) FROM blocks) AS h, (SELECT hash FROM blocks WHERE height = $1) AS hash', [height],
      )).rows[0];
      return { primaryHeight: parseInt(primary?.h, 10) || 0, replicaHeight: height, sameBlock: (primary?.hash ?? null) === (replicaTip?.hash ?? null) };
    })(), REPLICA_HEALTH_CHECK_TIMEOUT_MS, 'replica lag check');
    _cachedLag = Math.max(0, primaryHeight - replicaHeight);
    _lastLagCheck = now;
    // A reorg can leave the replica on a replaced block at the same height. One
    // mismatch can be a reorg landing between the two reads; two are lag.
    _tipMismatches = sameBlock ? 0 : _tipMismatches + 1;
    const behind = _cachedLag > MAX_ACCEPTABLE_LAG_BLOCKS || _tipMismatches >= 2;
    if (behind !== _replicaBehind) {
      console.warn(behind
        ? `[pool-routing] Replica is behind (${_cachedLag} blocks, tip ${sameBlock ? 'matches' : 'differs'}) — reads use the primary`
        : '[pool-routing] Replica caught up — reads use the replica');
    }
    _replicaBehind = behind;
    return _cachedLag;
  } catch {
    _cachedLag = Infinity;
    _lastLagCheck = now;
    return Infinity;
  }
}

function hasReplica() {
  return replicaPool !== null;
}

function getCircuitState() {
  return {
    state: _circuitState,
    consecutiveFailures: _consecutiveFailures,
    openedAt: _circuitOpenedAt || null,
    replicaConfigured: replicaPool !== null,
    replicaRole: _replicaRole,
    replicaBehind: _replicaBehind,
    cachedLagBlocks: Number.isFinite(_cachedLag) ? _cachedLag : null,
  };
}

module.exports = {
  configure,
  configureFromEnv,
  getWritePool,
  getReadPool,
  createSmartReadPool,
  queryWithReplicaFallback,
  replicaLagBlocks,
  hasReplica,
  getCircuitState,
  verifyReplicaRole,
  isNonRetryableQueryError,
  MAX_ACCEPTABLE_LAG_BLOCKS,
  OPEN_DURATION_MS,
  FAILURE_THRESHOLD,
  REPLICA_QUERY_TIMEOUT_MS,
  REPLICA_CLIENT_TIMEOUT_MS,
  REPLICA_HEALTH_CHECK_TIMEOUT_MS,
  withTimeout,
};
