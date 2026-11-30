'use strict';

// Data freshness for /health/deep, from the writer's persisted clocks in
// indexer_state. Mirrors server/deploy/lib/indexer-progress-health.sh so the
// API, the ops monitor and the native health command agree on "stale":
// a quiet chain is fresh while the writer keeps polling; a writer that stops
// polling, or has pending blocks without progress, is stale.

const KEYS = ['last_indexed_height', 'last_seen_rpc_tip', 'last_success_at', 'last_tip_check_at', 'pending_work_since'];
const DEFAULT_MAX_AGE_SECONDS = 600;
const DEFAULT_MAX_LAG_BLOCKS = 3;

function toInt(value) {
  if (value === null || value === undefined) return null;
  const text = String(value).trim();
  if (!/^[0-9]{1,15}$/.test(text)) return NaN;
  return Number(text);
}

/**
 * @param {Record<string, string|null>} state indexer_state values by key
 * @param {number} now Unix seconds
 * @returns {{status: 'fresh'|'stale', reasons: string[], last_block_age_seconds: number|null,
 *   heartbeat_age_seconds: number|null, indexed_height: number|null, observed_tip: number|null}}
 */
function assessIndexerFreshness(state, now, {
  maxAgeSeconds = DEFAULT_MAX_AGE_SECONDS,
  maxLagBlocks = DEFAULT_MAX_LAG_BLOCKS,
} = {}) {
  const indexed = toInt(state.last_indexed_height);
  const tip = toInt(state.last_seen_rpc_tip);
  const success = toInt(state.last_success_at);
  const tipCheck = toInt(state.last_tip_check_at);
  // Only the literal 'none' means "no pending work". A missing value is
  // invalid state and an all-zero clock is pending_clock_invalid, exactly as
  // in indexer-progress-health.sh.
  const rawPending = state.pending_work_since;
  const pendingText = rawPending === null || rawPending === undefined ? null : String(rawPending).trim();
  const pending = pendingText === 'none' ? 0 : toInt(pendingText);
  const reasons = [];
  const valid = v => Number.isInteger(v);

  const result = {
    status: 'fresh',
    reasons,
    indexed_height: valid(indexed) ? indexed : null,
    observed_tip: valid(tip) ? tip : null,
    last_block_age_seconds: valid(success) && success > 0 && success <= now ? now - success : null,
    heartbeat_age_seconds: valid(tipCheck) && tipCheck > 0 && tipCheck <= now ? now - tipCheck : null,
  };

  if (pendingText !== null && /^0+$/.test(pendingText)) {
    // The shell helper stops at this check and reports nothing else.
    reasons.push('pending_clock_invalid');
  } else if (![indexed, tip, success, tipCheck, pending].every(valid)) {
    reasons.push('invalid_state');
  } else {
    const lag = tip - indexed;
    if (lag < 0) reasons.push('checkpoint_ahead');
    else if (lag > maxLagBlocks) reasons.push('lag');
    if (tipCheck === 0 || tipCheck > now) reasons.push('tip_clock_invalid');
    else if (now - tipCheck > maxAgeSeconds) reasons.push('tip_heartbeat_stale');
    if (success === 0 || success > now) reasons.push('success_clock_invalid');
    if (pending > now) reasons.push('pending_clock_invalid');
    if (lag > 0 || pending > 0) {
      if (pending === 0) reasons.push('pending_work_clock_missing');
      else if (now - Math.max(pending, success) > maxAgeSeconds) reasons.push('ingest_stalled');
    }
  }
  if (reasons.length) result.status = 'stale';
  return result;
}

async function readIndexerFreshness(db, now = Math.floor(Date.now() / 1000), options) {
  const { rows } = await db.query(
    'SELECT key, value FROM indexer_state WHERE key = ANY($1::text[])',
    [KEYS],
  );
  const state = Object.fromEntries(rows.map(r => [r.key, r.value]));
  // The writer deletes the pending_work_since row once work is cleared
  // (zecblock-rust src/db/postgres.rs). An absent row therefore means 'none',
  // as in check-ops-health.sh's COALESCE(..., 'none'); a present row that is
  // empty, NULL or all zeros stays invalid.
  if (!Object.prototype.hasOwnProperty.call(state, 'pending_work_since')) {
    state.pending_work_since = 'none';
  }
  return assessIndexerFreshness(state, now, options);
}

module.exports = { assessIndexerFreshness, readIndexerFreshness, KEYS };
