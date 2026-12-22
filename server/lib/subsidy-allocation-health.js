'use strict';

const { networkSchedule } = require('../api/lib/network-schedule');
const { findUncovered } = require('./subsidy-allocation-coverage');

const MAX_AGE_MS = 5 * 60_000;
const GAP_GRACE_BLOCKS = 24;
// Testnet minimum-difficulty bursts can index 100+ blocks a minute, far past
// the block grace, while the once-a-minute writer is still on time. A block is
// only a gap once it is both GAP_GRACE_BLOCKS deep and was indexed long enough
// ago for at least two writer cycles to have seen it.
const GAP_GRACE_SECONDS = 180;
const ANCHOR_RETRY_MS = 5000;
const AGED_BOUND_SQL = `SELECT height FROM public.blocks
  WHERE height <= $1 AND (created_at IS NULL OR created_at <= LOCALTIMESTAMP - make_interval(secs => $2))
  ORDER BY height DESC LIMIT 1`;

async function checkAllocationHealth({ pool, rpc, network, state, systemd, store = null, now = Date.now(),
  sleep = ms => new Promise(resolve => setTimeout(resolve, ms)) }) {
  const health = { version: 1, network, checkedAt: new Date(now).toISOString(), status: 'unhealthy', reason: '' };
  const fail = reason => ({ ...health, reason });
  const chain = { mainnet: 'main', testnet: 'test' }[network];
  if (!chain) return fail('network_unconfigured');
  if (systemd?.timerActive !== 'active' || systemd?.timerEnabled !== 'enabled') return fail('timer_inactive');
  if (systemd.serviceResult !== 'success') return fail('job_failed');
  if (!state || state.network !== network || state.version !== 1
    || !['running', 'complete', 'budget', 'inactive', 'busy', 'degraded', 'error'].includes(state.status)) return fail('state_unavailable');
  for (const [field, label] of [['lastFinished', 'completion'], ['lastSuccess', 'success']]) {
    const timestamp = Date.parse(state[field]);
    if (!Number.isFinite(timestamp) || timestamp > now + 30_000 || now - timestamp > MAX_AGE_MS) {
      return fail(`job_${label}_stale`);
    }
  }
  if (['error', 'degraded'].includes(state.status)) return fail('job_failed');
  if (state.status === 'running' && (!Number.isFinite(Date.parse(state.lastAttempt)) || now - Date.parse(state.lastAttempt) > 75_000)) {
    return fail('job_hung');
  }
  try {
    const recovery = await pool.query('SELECT pg_is_in_recovery() AS recovery');
    if (recovery.rows[0]?.recovery !== false) return fail('database_passive');
    const info = await rpc('getblockchaininfo', [], { timeout: 8000 });
    if (info?.chain !== chain) return fail('network_mismatch');
    const schedule = networkSchedule(info);
    if (!schedule || !Number.isSafeInteger(info.blocks) || info.blocks < 0 || info.blocks > 499999999) {
      return fail('schedule_unavailable');
    }
    const genesis = await pool.query('SELECT hash FROM public.blocks WHERE height=0');
    const hash = genesis.rows[0]?.hash;
    if (!/^[0-9a-f]{64}$/.test(hash ?? '') || await rpc('getblockhash', [0], { timeout: 8000 }) !== hash) {
      return fail('genesis_mismatch');
    }
    const readAnchor = async () => {
      const anchor = (await pool.query('SELECT height, hash FROM public.blocks WHERE height <= $1 ORDER BY height DESC LIMIT 1', [info.blocks])).rows[0];
      const height = Number(anchor?.height);
      if (!Number.isSafeInteger(height) || height < 0 || height > info.blocks
        || (info.blocks > 0 && height === 0) || !/^[0-9a-f]{64}$/.test(anchor?.hash ?? '')) return null;
      return { height, hash: anchor.hash };
    };
    const anchor = await readAnchor();
    if (!anchor) return fail('anchor_unavailable');
    if (schedule.nu7Height !== null && info.blocks - GAP_GRACE_BLOCKS >= schedule.nu7Height) {
      const aged = (await pool.query(AGED_BOUND_SQL, [info.blocks - GAP_GRACE_BLOCKS, GAP_GRACE_SECONDS])).rows[0];
      const bound = aged ? Number(aged.height) : null;
      if (bound !== null && (!Number.isSafeInteger(bound) || bound < 0)) return fail('coverage_unavailable');
      if (bound !== null && bound >= schedule.nu7Height) {
        const missing = await findUncovered(pool, { from: schedule.nu7Height, to: bound, chain, limit: 1, store, now });
        if (missing.length) {
          const height = Number(missing[0].height);
          return { ...fail('allocation_gap'), ...(Number.isSafeInteger(height) && height >= 0 ? { missingHeight: height } : {}) };
        }
      }
    }
    // A tip reorg can land between the database read and the node call. Give
    // the indexer one short window to follow it before reporting divergence.
    const compareAnchor = async ({ height, hash }) => {
      const currentAnchor = (await pool.query('SELECT hash FROM public.blocks WHERE height=$1', [height])).rows[0]?.hash;
      if (currentAnchor !== hash) return 'anchor_changed';
      try {
        if (await rpc('getblockhash', [height], { timeout: 8000 }) !== hash) return 'anchor_mismatch';
      } catch { return 'anchor_unavailable'; }
      return null;
    };
    let anchorFailure = await compareAnchor(anchor);
    if (anchorFailure === 'anchor_changed' || anchorFailure === 'anchor_mismatch') {
      await sleep(ANCHOR_RETRY_MS);
      const retried = await readAnchor();
      anchorFailure = retried ? await compareAnchor(retried) : 'anchor_unavailable';
    }
    if (anchorFailure) return fail(anchorFailure);
    return { ...health, status: 'healthy', reason: 'ok' };
  } catch {
    return fail('coverage_unavailable');
  }
}

module.exports = { MAX_AGE_MS, GAP_GRACE_BLOCKS, GAP_GRACE_SECONDS, AGED_BOUND_SQL, checkAllocationHealth };
