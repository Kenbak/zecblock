'use strict';

const { accountingPeriodSql, periodPayload } = require('./accounting-period');
const { networkSchedule } = require('./network-schedule');
const { hasSubsidyAllocations } = require('./subsidy-allocations');
const { zip233Removal } = require('./zip233-removal');
const { logSafeError } = require('./safe-log');

const FRESH_MS = 30_000, MAX_AGE_MS = 120_000, REFRESH_MS = 45_000, IDLE_MS = 600_000;
const RETRY_MS = 15_000;

function createAccountingPeriodCache(pool, rpc, {
  now = Date.now, setTimer = setTimeout, clearTimer = clearTimeout,
} = {}) {
  const periods = new Map();
  let background = Promise.resolve();

  async function canonical({ tip, baseline }, blocks) {
    for (const anchor of [tip, baseline]) {
      if (!anchor) continue;
      const height = Number(anchor.height);
      if (height > blocks || await rpc('getblockhash', [height]) !== anchor.hash) return false;
    }
    return true;
  }

  async function load(entry, info) {
    info ??= await rpc('getblockchaininfo');
    const schedule = networkSchedule(info);
    if (info.chain !== entry.chain || schedule?.nu7Height !== entry.nu7Height || info.blocks < entry.nu7Height) {
      throw new Error('Accounting period schedule changed');
    }
    const at = now();
    const seconds = { '1d': 86400, '7d': 604800, '30d': 2592000 }[entry.period];
    const since = seconds ? Math.floor(at / 1000) - seconds : null;
    const enabled = await hasSubsidyAllocations(pool);
    const { rows: [row] } = await pool.query(accountingPeriodSql(enabled), [info.blocks, entry.nu7Height, info.chain, since]);
    const zip233 = await zip233Removal(pool, info, row?.tip?.height).catch(error => {
      logSafeError('[ACCOUNTING-ZIP233]', error);
      return undefined;
    });
    const payload = periodPayload(row, entry.period, schedule, info, new Date(at).toISOString(), zip233);
    if (!await canonical(row, info.blocks)) return null;
    // A replacement entry owns its own snapshot, even if an earlier load finishes later.
    entry.snapshot = { at, payload, tip: row.tip, baseline: row.baseline };
    return entry.snapshot;
  }

  function scheduleRefresh(entry) {
    entry.pending = null;
    entry.retryAt = now() + RETRY_MS;
    if (periods.get(entry.period) !== entry || !entry.snapshot) return;
    entry.timer = setTimer(() => refresh(entry), REFRESH_MS);
    entry.timer.unref();
  }

  function start(entry, info) {
    // Only running loads are shared. A foreground start supersedes queued work.
    entry.queued = null;
    clearTimer(entry.timer);
    entry.pending = load(entry, info).finally(() => scheduleRefresh(entry));
    return entry.pending;
  }

  function refresh(entry) {
    if (entry.pending || entry.queued || periods.get(entry.period) !== entry) return;
    clearTimer(entry.timer);
    const task = background.then(async () => {
      if (entry.queued !== task || periods.get(entry.period) !== entry) return;
      if (now() - entry.requested >= IDLE_MS) {
        periods.delete(entry.period);
        return;
      }
      const snapshot = await start(entry);
      if (!snapshot) throw new Error('Accounting period anchors changed');
    });
    entry.queued = task;
    background = task.catch(error => logSafeError('[ACCOUNTING-PERIOD-REFRESH]', error));
  }

  return async function read(period, info, nu7Height) {
    for (let attempt = 0; attempt < 2; attempt++) {
      let entry = periods.get(period);
      if (!entry || entry.chain !== info.chain || entry.nu7Height !== nu7Height) {
        if (entry) clearTimer(entry.timer);
        entry = { period, chain: info.chain, nu7Height };
        periods.set(period, entry);
      }
      entry.requested = now();
      let snapshot = entry.snapshot;
      const reused = snapshot && now() - snapshot.at <= MAX_AGE_MS;
      if (!reused) {
        const running = entry.pending;
        snapshot = await (running || start(entry, info));
        if (periods.get(period) !== entry) continue;
        if (!snapshot) return null;
        // The load checked its own anchors. Each additional caller checks again.
        if (!running) return snapshot.payload;
      }
      if (await canonical(snapshot, info.blocks)) {
        const stale = now() - snapshot.at > FRESH_MS || snapshot.payload.zip233 === undefined;
        if (reused && entry.snapshot === snapshot && stale && now() >= entry.retryAt) {
          refresh(entry);
        }
        return snapshot.payload;
      }
      if (periods.get(period) === entry) {
        clearTimer(entry.timer);
        periods.delete(period);
      }
      if (!reused) return null;
    }
    return null;
  };
}

module.exports = { createAccountingPeriodCache };
