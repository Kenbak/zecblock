'use strict';

/**
 * Post-quantum (Bonsai, NU8) network figures for /quantum, the /txs
 * post-quantum tab and the home page stats widget. Read-only; each part is
 * computed on its own so one failure leaves the others available.
 *
 *   activity       Bonsai transactions per UTC day (last 30 days, from the
 *                  flow summary), today's count and share of non-coinbase txs.
 *   addresses      Bonsai addresses (distinct addresses that ever held a
 *                  Bonsai coin) and how many first appeared per UTC day.
 *   exposedMoved   Value moved from legacy transparent addresses into Bonsai
 *                  coins, and the part from addresses whose public key was
 *                  already on-chain before the move (migration 059).
 *   signingBudget  Addresses by share of the Bonsai signing budget used
 *                  (one signature per spent Bonsai output, as on address pages).
 *   cost           Matched spend cohorts (spendCohorts): post-quantum spends
 *                  (a Bonsai coin spent) vs legacy transparent spends, both
 *                  with 1 input and 1–2 outputs, transparent only, since NU8
 *                  and within the last 30 completed UTC days plus today;
 *                  nearest-rank p10/median/p90 of size and fee, sample
 *                  counts and unknown fees. Also the older 7-day averages
 *                  over every transaction that touches Bonsai (bonsai,
 *                  legacyTransparent), which include plain transfers into
 *                  Bonsai addresses.
 *
 * Amounts are integer zatoshis as decimal strings; days are UTC days of the
 * block. Only canonical blocks count.
 */

const DAY = 86_400;
// NU8 (Bonsai) activation; cohorts never include blocks before it.
const NU8_HEIGHT = { mainnet: 3_685_000, testnet: 4_726_000 };
const COHORT_DAYS = 30;
const COHORT_MIN_SAMPLE = 20;
const BONSAI_REGULAR_KEY_LIMIT = 2 ** 21; // keep in sync with routes/address.js

const utcDayStart = (nowSeconds) => nowSeconds - (nowSeconds % DAY);
const iso = (seconds) => new Date(seconds * 1000).toISOString().slice(0, 10);

async function activity(db, now) {
  const today = utcDayStart(now);
  const from = today - 29 * DAY;
  const [daily, todayRow] = await Promise.all([
    db.query(`
      SELECT (s.block_time - s.block_time % 86400) AS day, SUM(s.bonsai_txs)::bigint AS txs
      FROM post_quantum_flow_blocks s
      JOIN blocks b ON b.height = s.height AND b.hash = s.block_hash
      WHERE s.block_time >= $1
      GROUP BY 1 ORDER BY 1`, [from]),
    db.query(`
      SELECT COUNT(*) FILTER (WHERE NOT t.is_coinbase)::bigint AS txs,
             COUNT(*) FILTER (WHERE t.has_bonsai AND NOT t.is_coinbase)::bigint AS bonsai
      FROM transactions t
      JOIN blocks b ON b.height = t.block_height AND b.hash = t.block_hash
      WHERE t.block_time >= $1`, [today]),
  ]);
  const days = daily.rows.map((r) => ({ date: iso(Number(r.day)), transactions: Number(r.txs) }));
  const total30d = days.reduce((s, d) => s + d.transactions, 0);
  const todayTxs = Number(todayRow.rows[0]?.txs || 0);
  const todayBonsai = Number(todayRow.rows[0]?.bonsai || 0);
  // Average over the days the window actually covers (a young network has
  // fewer than 30), counting today as a day.
  const firstDay = daily.rows.length ? Number(daily.rows[0].day) : today;
  const daysCovered = Math.min(30, Math.round((today - firstDay) / DAY) + 1);
  return {
    today: { transactions: todayBonsai, share: todayTxs > 0 ? todayBonsai / todayTxs : null },
    avgPerDay30d: total30d / daysCovered,
    daysCovered,
    daily: days,
  };
}

async function addresses(db, now) {
  const today = utcDayStart(now);
  const { rows } = await db.query(`
    WITH pq AS (
      SELECT DISTINCT o.address FROM transaction_outputs o
      WHERE o.script_type = 'pq_bonsai' AND o.address IS NOT NULL
    )
    SELECT (a.first_seen - a.first_seen % 86400) AS day, COUNT(*)::bigint AS n
    FROM pq JOIN addresses a ON a.address = pq.address
    GROUP BY 1 ORDER BY 1`);
  const all = rows.map((r) => ({ day: Number(r.day), n: Number(r.n) }));
  const total = all.reduce((s, r) => s + r.n, 0);
  const recent = all.filter((r) => r.day >= today - 29 * DAY).map((r) => ({ date: iso(r.day), newAddresses: r.n }));
  return { total, newToday: all.find((r) => r.day === today)?.n ?? 0, daily: recent };
}

async function exposedMoved(db) {
  const { rows } = await db.query(`
    SELECT COALESCE(SUM(l.amount_zat), 0)::text AS moved,
           COALESCE(SUM(l.amount_zat) FILTER (WHERE l.key_was_exposed), 0)::text AS exposed,
           COUNT(DISTINCT l.address)::bigint AS addresses,
           COUNT(DISTINCT l.address) FILTER (WHERE l.key_was_exposed)::bigint AS exposed_addresses,
           COUNT(*) FILTER (WHERE l.amount_zat IS NULL)::bigint AS pending
    FROM post_quantum_legacy_sources l
    JOIN blocks b ON b.height = l.height AND b.hash = l.block_hash`);
  const r = rows[0];
  // Rows from before migration 059 carry no amount until the job rebuilds.
  if (Number(r.pending) > 0) return null;
  return {
    movedZat: r.moved,
    fromExposedKeysZat: r.exposed,
    sourceAddresses: Number(r.addresses),
    exposedSourceAddresses: Number(r.exposed_addresses),
  };
}

async function signingBudget(db) {
  const { rows } = await db.query(`
    WITH used AS (
      SELECT o.address, COUNT(*) FILTER (WHERE o.spent)::bigint AS used
      FROM transaction_outputs o
      WHERE o.script_type = 'pq_bonsai' AND o.address IS NOT NULL
      GROUP BY o.address
    )
    SELECT COUNT(*)::bigint AS addresses,
           COALESCE(MAX(used), 0)::bigint AS max_used,
           COUNT(*) FILTER (WHERE used >= $1 * 0.9)::bigint AS over_90,
           COUNT(*) FILTER (WHERE used >= $1 * 0.5 AND used < $1 * 0.9)::bigint AS over_50,
           COUNT(*) FILTER (WHERE used >= $1 * 0.01 AND used < $1 * 0.5)::bigint AS over_1,
           COUNT(*) FILTER (WHERE used < $1 * 0.01)::bigint AS under_1
    FROM used`, [BONSAI_REGULAR_KEY_LIMIT]);
  const r = rows[0];
  return {
    keyLimit: BONSAI_REGULAR_KEY_LIMIT,
    addresses: Number(r.addresses),
    maxSignaturesUsed: Number(r.max_used),
    buckets: { under1pct: Number(r.under_1), from1to50pct: Number(r.over_1), from50to90pct: Number(r.over_50), over90pct: Number(r.over_90) },
  };
}

async function cost(db, now) {
  const { rows } = await db.query(`
    SELECT t.has_bonsai AS bonsai, COUNT(*)::bigint AS txs,
           COALESCE(AVG(t.size), 0)::float8 AS avg_size,
           COALESCE(AVG(t.fee), 0)::float8 AS avg_fee
    FROM transactions t
    JOIN blocks b ON b.height = t.block_height AND b.hash = t.block_hash
    WHERE t.block_time >= $1 AND NOT t.is_coinbase
      AND t.has_sapling = false AND t.has_orchard = false AND t.has_ironwood = false
    GROUP BY 1`, [utcDayStart(now) - 6 * DAY]);
  const pick = (b) => {
    const r = rows.find((x) => x.bonsai === b);
    return r ? { transactions: Number(r.txs), avgSizeBytes: Math.round(r.avg_size), avgFeeZat: String(Math.round(r.avg_fee)) } : null;
  };
  return { windowDays: 7, bonsai: pick(true), legacyTransparent: pick(false), spendCohorts: await cachedSpendCohorts(db, now) };
}

function networkName() {
  return String(process.env.ZCASH_NETWORK || process.env.NETWORK || 'mainnet').toLowerCase();
}

/**
 * Like-for-like spends: exactly one input and one or two outputs, no shielded
 * parts. A post-quantum spend spends a Bonsai coin (post_quantum_tx_flows
 * 'within' or 'out'); every other such transaction is a legacy spend. Inputs
 * and outputs are counted from transaction_inputs/outputs because vin_count
 * does not count Bonsai inputs. Unknown fees are counted, never treated as 0,
 * and left out of the fee figures.
 */
async function spendCohorts(db, now, { network = networkName() } = {}) {
  const fromHeight = NU8_HEIGHT[network] ?? null;
  const fromTime = utcDayStart(now) - COHORT_DAYS * DAY;
  const { rows } = await longQuery(db, `
    WITH cand AS (
      SELECT t.txid, t.block_height, t.block_hash, t.size, t.fee
        FROM transactions t
        JOIN blocks b ON b.height = t.block_height AND b.hash = t.block_hash
       WHERE t.block_time >= $1 AND ($2::bigint IS NULL OR t.block_height >= $2)
         AND NOT t.is_coinbase AND NOT t.has_sapling AND NOT t.has_orchard AND NOT t.has_ironwood
         AND NOT COALESCE(t.has_sprout, false)),
    cohort AS (
      -- Per-transaction primary-key lookup: a flow row in the same (canonical)
      -- block. A join against every flow row was rescanned per transaction
      -- whenever the planner underestimated recent rows (minutes on testnet).
      SELECT c.size, c.fee,
             EXISTS (SELECT 1 FROM post_quantum_tx_flows f
                      WHERE f.height = c.block_height AND f.block_hash = c.block_hash AND f.txid = c.txid
                        AND f.flow IN ('within', 'out')) AS pq
        FROM cand c
        CROSS JOIN LATERAL (SELECT count(*) AS n FROM transaction_inputs i WHERE i.txid = c.txid) ins
        CROSS JOIN LATERAL (SELECT count(*) AS n FROM transaction_outputs o WHERE o.txid = c.txid) outs
       WHERE ins.n = 1 AND outs.n BETWEEN 1 AND 2)
    SELECT pq, count(*)::int AS n, count(fee)::int AS known,
           percentile_disc(ARRAY[0.1, 0.5, 0.9]) WITHIN GROUP (ORDER BY size) AS size_p,
           percentile_disc(ARRAY[0.1, 0.5, 0.9]) WITHIN GROUP (ORDER BY fee) AS fee_p,
           percentile_disc(0.5) WITHIN GROUP (ORDER BY fee::numeric / NULLIF(size, 0)) AS fee_per_byte
      FROM cohort GROUP BY pq`, [fromTime, fromHeight], COHORT_QUERY_TIMEOUT_MS);
  const side = (pq) => cohortSide(rows.find((r) => r.pq === pq));
  return {
    windowDays: COHORT_DAYS,
    from: iso(fromTime),
    fromHeight,
    definition: { inputs: 1, outputs: [1, 2], transparentOnly: true },
    minSample: COHORT_MIN_SAMPLE,
    postQuantum: side(true),
    legacy: side(false),
  };
}

// The cohorts read every transparent spend of the window (about 100,000 index
// lookups on a busy network) and a 30-day median barely moves, so they are kept
// for an hour per pool and refreshed in the background, one query at a time.
// The last good value is served while a refresh runs or after it fails; with
// none yet, a caller waits at most COHORT_FIRST_WAIT_MS and otherwise gets null.
const COHORT_TTL_MS = 3_600_000;
// The API pool cancels queries after 15 s; on a busy network (testnet) the
// cohorts take longer. They run only in the background, once an hour per pool,
// so they get their own read-only transaction with a longer limit.
const COHORT_QUERY_TIMEOUT_MS = 120_000;

async function longQuery(db, text, values, timeoutMs) {
  if (typeof db.connect !== 'function') return db.query(text, values);
  const client = await db.connect();
  try {
    await client.query('BEGIN READ ONLY');
    await client.query(`SET LOCAL statement_timeout = ${Number(timeoutMs)}`);
    const result = await client.query({ text, values, query_timeout: timeoutMs + 5_000 });
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}
const COHORT_FIRST_WAIT_MS = 2_000;
const cohortCache = new WeakMap();

async function cachedSpendCohorts(db, now, { ttlMs = COHORT_TTL_MS, firstWaitMs = COHORT_FIRST_WAIT_MS, load = spendCohorts } = {}) {
  let entry = cohortCache.get(db);
  if (!entry) { entry = { value: null, at: 0, refresh: null }; cohortCache.set(db, entry); }
  if (!entry.refresh && (!entry.value || Date.now() - entry.at >= ttlMs)) {
    entry.refresh = load(db, now)
      .then((value) => { entry.value = value; entry.at = Date.now(); })
      .catch((err) => { console.error('[quantum] spend cohorts failed:', err.message); })
      .finally(() => { entry.refresh = null; });
  }
  if (entry.value) return entry.value;
  let timer;
  await Promise.race([entry.refresh, new Promise((resolve) => { timer = setTimeout(resolve, firstWaitMs); })]);
  clearTimeout(timer);
  return entry.value;
}

function cohortSide(row) {
  const transactions = Number(row?.n || 0);
  const known = Number(row?.known || 0);
  const trio = (p, map) => (p ? { p10: map(p[0]), median: map(p[1]), p90: map(p[2]) } : null);
  return {
    transactions,
    unknownFee: transactions - known,
    sizeBytes: transactions >= COHORT_MIN_SAMPLE ? trio(row.size_p, Number) : null,
    feeZat: known >= COHORT_MIN_SAMPLE ? trio(row.fee_p, String) : null,
    feePerByteZat: known >= COHORT_MIN_SAMPLE && row.fee_per_byte != null
      ? Math.round(Number(row.fee_per_byte) * 100) / 100 : null,
  };
}

async function readPostQuantumNetwork(db, { now = Math.floor(Date.now() / 1000) } = {}) {
  const parts = { activity, addresses, exposedMoved, signingBudget, cost };
  const names = Object.keys(parts);
  const settled = await Promise.allSettled(names.map((n) => parts[n](db, now)));
  const out = {};
  settled.forEach((s, i) => { out[names[i]] = s.status === 'fulfilled' ? s.value : null; });
  return out;
}

module.exports = { readPostQuantumNetwork, spendCohorts, cachedSpendCohorts, cohortSide, BONSAI_REGULAR_KEY_LIMIT, NU8_HEIGHT, COHORT_MIN_SAMPLE };
