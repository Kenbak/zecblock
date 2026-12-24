'use strict';

const { addDays, readActivity, HISTORY_START } = require('../../lib/transaction-activity');
const { completedWeekEnd, makeDraft } = require('../../lib/activity-milestones');
const { loadHashrateHistory } = require('../../api/lib/hashrate');
const policy = require('./editorial-policy');
const { fetchSpotPrice } = require('./spot-price');
const { readPoolActivity } = require('./pool-activity-source');
const { poolMilestoneStories } = require('./pool-activity-milestones');
const { insightCandidates } = require('./editorial-insights');
const nu7Source = require('./nu7-source');
const nu7Stories = require('./nu7-stories');
const nu8Source = require('./nu8-source');
const exchangeFlows = require('./exchange-flows');

// Flows already represent net movement across pools. Never subtract an
// unrelated Orchard withdrawal from an Ironwood deposit as a "migration".
const VALID_FLOWS = `SELECT sf.* FROM shielded_flows sf
  JOIN transactions t ON t.txid=sf.txid AND t.block_height=sf.block_height
  JOIN blocks b ON b.height=sf.block_height AND b.timestamp=sf.block_time
  WHERE NOT t.is_coinbase AND (t.vin_count>0 OR t.vout_count>0)
    AND COALESCE(t.value_balance_sapling,0)+COALESCE(t.value_balance_orchard,0)+COALESCE(t.value_balance_ironwood,0)
        = CASE WHEN sf.flow_type='shield' THEN -sf.amount_zat ELSE sf.amount_zat END
    AND sf.flow_type IN ('shield','deshield') AND sf.amount_zat>0`;
const VALID_SWAPS = `SELECT * FROM cross_chain_swaps WHERE status='SUCCESS'
  AND source_chain IS NOT NULL AND dest_chain IS NOT NULL AND source_chain<>dest_chain
  AND (source_chain='zec' OR dest_chain='zec') AND source_amount_usd>0`;

// Indexed Maya/THORChain actions are separate venue observations (additive
// tables, never merged into NEAR history or summed with it). Rank each venue
// only against its own successful 30-day sample.
const INDEXED_VENUES = ['maya', 'thorchain'];
const VALID_VENUE_SWAPS = `SELECT * FROM crosschain_venue_actions WHERE venue=$2
  AND action_type='swap' AND status='SUCCESS'
  AND source_chain IS NOT NULL AND dest_chain IS NOT NULL AND source_chain<>dest_chain
  AND (source_chain='zec' OR dest_chain='zec') AND payload->>'direction' IN ('inflow','outflow')
  AND source_amount_usd>0`;

async function venueSwapCandidates(db, now) {
  const candidates = [], decisions = [];
  const { rows: [table] } = await db.query(`SELECT to_regclass('crosschain_venue_actions') IS NOT NULL
    AND to_regclass('crosschain_venue_sync') IS NOT NULL AS present`);
  if (!table?.present) return { candidates, decisions: [{ key: 'crosschain-venues', reason: 'venue-index-unavailable' }] };
  for (const venue of INDEXED_VENUES) {
    const { rows: [sync] } = await db.query(`SELECT max(last_checked_at) AS checked,
      coalesce(bool_or(mode='backfill' AND completed_at IS NOT NULL),false) AS baseline
      FROM crosschain_venue_sync WHERE venue=$1`, [venue]);
    const age = now - new Date(sync?.checked || 0);
    if (!(age >= 0 && age <= 20 * 60000)) { decisions.push({ key: `crosschain:${venue}`, reason: 'venue-sync-unavailable-or-stale' }); continue; }
    // A 30-day rank needs the retained provider history; a partial backfill is not a baseline.
    if (!sync.baseline) { decisions.push({ key: `crosschain:${venue}`, reason: 'venue-baseline-incomplete' }); continue; }
    // Streaming swaps settle after creation: select by when SUCCESS was first
    // observed, bounded by creation time so backfilled history never qualifies.
    const { rows } = await db.query(`WITH valid AS MATERIALIZED (
      ${VALID_VENUE_SWAPS} AND swap_created_at >= $1::timestamptz-interval '31 days' AND swap_created_at < $1
    ), candidates AS (
      SELECT * FROM valid WHERE status_observed_at >= $1::timestamptz-interval '1 hour'
        AND swap_created_at >= $1::timestamptz-interval '24 hours'
        AND source_amount_usd>=$3::numeric ORDER BY source_amount_usd DESC,id LIMIT 20
    ) SELECT c.id,c.venue,c.source_chain,c.dest_chain,c.source_asset,c.dest_asset,
      c.source_amount::text AS source_amount,c.dest_amount::text AS dest_amount,
      c.zec_amount_zat::text AS zec_amount_zat,c.source_amount_usd::text AS source_amount_usd,
      c.swap_created_at,c.status_observed_at,c.canonical_identity,c.payload->>'direction' AS direction,
      c.payload->'zecLegs' AS zec_legs,
      EXISTS (SELECT 1 FROM jsonb_array_elements(COALESCE(c.payload->'outputs','[]'::jsonb)) o
        CROSS JOIN LATERAL jsonb_array_elements(COALESCE(o->'coins','[]'::jsonb)) coin
        WHERE COALESCE(o->>'affiliate','false')<>'true' AND coin->>'asset'=c.source_asset) AS partial_return,
      s.* FROM candidates c CROSS JOIN LATERAL (
        SELECT count(*) AS sample_count,
          count(*) FILTER(WHERE h.source_amount_usd>c.source_amount_usd) AS greater_count,
          count(*) FILTER(WHERE h.source_amount_usd=c.source_amount_usd) AS equal_count
        FROM valid h WHERE h.swap_created_at<c.swap_created_at
          AND h.swap_created_at>=c.swap_created_at-interval '30 days'
      ) s`, [now.toISOString(), venue, policy.MIN_SWAP_USD[venue]]);
    for (const row of rows) {
      const story = policy.swapStory(row);
      if (story) candidates.push(story);
      else decisions.push({ key: `cross_chain:${venue}:${row.id}`, reason: 'venue-swap-baseline-identity-or-significance' });
    }
  }
  return { candidates, decisions };
}

async function snapshot(pool, work) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    const result = await work(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally { client.release(); }
}

async function assertMainnetFresh(db, now) {
  const { rows: [row] } = await db.query(`SELECT current_database() AS name,
    (SELECT timestamp FROM blocks ORDER BY height DESC LIMIT 1) AS timestamp`);
  if (row?.name !== 'zcash_explorer_mainnet') throw new Error('Editorial bot is mainnet-only');
  const age = now.getTime() / 1000 - Number(row.timestamp);
  if (row.timestamp == null || !Number.isFinite(age) || age > 1800 || age < -7200) throw new Error('Editorial source tip unavailable or stale');
}

async function liveCandidates(pool, now, { fetchPrice = fetchSpotPrice } = {}) {
  const result = await snapshot(pool, async db => {
    await assertMainnetFresh(db, now);
    const at = Math.floor(now.getTime() / 1000);
    const { rows: flows } = await db.query(`WITH valid AS MATERIALIZED (
      ${VALID_FLOWS} AND sf.block_time >= $1-90*86400-3600 AND sf.block_time < $1-30
    ), candidates AS (
      SELECT * FROM valid WHERE block_time >= $1-3600 AND amount_zat >= $2::bigint
      ORDER BY amount_zat DESC,txid LIMIT 20
    ) SELECT c.*, s.* FROM candidates c CROSS JOIN LATERAL (
      SELECT count(*) AS sample_count,
        count(*) FILTER(WHERE h.amount_zat>c.amount_zat) AS greater_count,
        count(*) FILTER(WHERE h.amount_zat=c.amount_zat) AS equal_count
      FROM valid h WHERE h.flow_type=c.flow_type AND h.block_time<c.block_time
        AND h.block_time>=c.block_time-90*86400
    ) s`, [at, String(policy.MIN_FLOW_ZAT)]);
    const context = await eventContext(db, now);
    const candidates = flows.map(flow => policy.flowStory(withContext(flow, context))).filter(Boolean);
    const decisions = flows.filter(f => !candidates.some(c => c.key === `large_flow:${f.txid}`))
      .map(f => ({ key: `large_flow:${f.txid}`, reason: 'flow-baseline-or-significance' }));
    if (context.unavailable) decisions.push({ key: 'event-context', reason: 'context-unavailable', detail: context.unavailable });

    const { rows: [sync] } = await db.query(`SELECT updated_at FROM sync_state WHERE job_name='crosschain_swaps'`);
    const syncAge = now - new Date(sync?.updated_at || 0);
    if (syncAge >= 0 && syncAge <= 20 * 60000) {
      const { rows: swaps } = await db.query(`WITH valid AS MATERIALIZED (
        ${VALID_SWAPS} AND swap_created_at >= $1::timestamptz-interval '31 days' AND swap_created_at < $1
      ), candidates AS (
        SELECT * FROM valid WHERE swap_created_at >= $1::timestamptz-interval '1 hour'
          AND source_amount_usd>=$2::numeric ORDER BY source_amount_usd DESC,id LIMIT 20
      ) SELECT c.*,s.* FROM candidates c CROSS JOIN LATERAL (
        SELECT count(*) AS sample_count,
          count(*) FILTER(WHERE h.source_amount_usd>c.source_amount_usd) AS greater_count,
          count(*) FILTER(WHERE h.source_amount_usd=c.source_amount_usd) AS equal_count
        FROM valid h WHERE h.swap_created_at<c.swap_created_at
          AND h.swap_created_at>=c.swap_created_at-interval '30 days'
      ) s`, [now.toISOString(), policy.MIN_SWAP_USD.near]);
      candidates.push(...swaps.map(policy.swapStory).filter(Boolean));
      decisions.push(...swaps.filter(s => !candidates.some(c => c.key === `cross_chain:${s.id}`))
        .map(s => ({ key: `cross_chain:${s.id}`, reason: 'swap-baseline-or-significance' })));
    } else decisions.push({ key: 'crosschain', reason: 'sync-unavailable-or-stale' });

    // A venue read failure must not discard this snapshot's other candidates.
    await db.query('SAVEPOINT venue_swaps');
    try {
      const venues = await venueSwapCandidates(db, now);
      candidates.push(...venues.candidates); decisions.push(...venues.decisions);
      await db.query('RELEASE SAVEPOINT venue_swaps');
    } catch (error) {
      await db.query('ROLLBACK TO SAVEPOINT venue_swaps');
      decisions.push({ key: 'crosschain-venues', reason: 'source-check-failed', detail: error.message });
    }

    // Fully shielded moves into Ironwood from Orchard, Sapling or both. Any
    // source pool counts: an Orchard-only filter missed a 61,900.98 ZEC
    // Sapling → Ironwood migration on 2026-11-26.
    const { rows: migrations } = await db.query(`SELECT t.txid,t.block_time,abs(t.value_balance_ironwood)::text AS amount_zat,
        CASE WHEN COALESCE(t.value_balance_orchard,0)>0 AND COALESCE(t.value_balance_sapling,0)>0 THEN 'mixed'
             WHEN COALESCE(t.value_balance_sapling,0)>0 THEN 'sapling' ELSE 'orchard' END AS from_pool
      FROM transactions t JOIN blocks b ON b.height=t.block_height AND b.timestamp=t.block_time
      WHERE t.block_time >= $1-3600 AND t.block_time<$1-30
        AND NOT t.is_coinbase AND t.vin_count=0 AND t.vout_count=0
        AND (COALESCE(t.value_balance_orchard,0)>0 OR COALESCE(t.value_balance_sapling,0)>0)
        AND t.value_balance_ironwood<=-$2::bigint
      ORDER BY abs(t.value_balance_ironwood) DESC,t.txid LIMIT 20`, [at, String(policy.MIN_MIGRATION_ZAT)]);
    for (const row of migrations) {
      const story = policy.migrationStory({ ...row, price_usd: null,
        ironwood_zat: context.pools?.ironwood_pool_size, orchard_zat: context.pools?.orchard_pool_size,
        sapling_zat: context.pools?.sapling_pool_size });
      if (story) candidates.push(story);
    }
    candidates.push(...await reorgCandidates(db,now));
    return { candidates, decisions };
  });
  // Release the DB snapshot before waiting on an external quote. Only events
  // that qualify need pricing, and all events in this scan share one response.
  if (result.candidates.some(c => c.type.startsWith('flow_') || c.type === 'migration')) {
    const { quote, unavailable } = await fetchPrice();
    if (unavailable) result.decisions.push({ key: 'event-price', reason: 'price-unavailable', detail: unavailable });
    result.candidates = result.candidates.map(story => {
      if (!story.type.startsWith('flow_') && story.type !== 'migration') return story;
      const evidence = { ...story.evidence, price_usd: quote?.usd ?? null, price_quote: quote };
      return story.type === 'migration' ? policy.migrationStory(evidence) : policy.flowStory(evidence);
    });
  }
  return result;
}

// A rollback is a reorg only when the canonical chain now holds a different
// block at the rolled-back heights. Rolling back to a lagging or restored node
// re-indexes the same hashes; that is our infrastructure, not the chain, and
// must never be posted. Depth is the count of heights actually replaced.
async function reorgCandidates(db,now) {
  const { rows } = await db.query(`SELECT fe.id,replaced.depth,fe.depth AS recorded_depth,fe.fork_height,fe.detected_at
    FROM fork_events fe
    CROSS JOIN LATERAL (SELECT count(DISTINCT ob.height)::int AS depth FROM orphaned_blocks ob
      JOIN blocks b ON b.height=ob.height AND b.hash<>ob.hash WHERE ob.fork_event_id=fe.id) replaced
    WHERE fe.detected_at >= $1::timestamptz-interval '1 hour' AND fe.detected_at<=$1 AND replaced.depth>=2
    ORDER BY fe.detected_at DESC LIMIT 3`, [now.toISOString()]);
  return rows.map(policy.reorgStory).filter(Boolean);
}

// Balances are context, never qualification: when missing or stale the story
// still posts, just without that sentence. Spot pricing happens after snapshot.
// A failed lookup is reported as a decision and rolled back to a savepoint so
// the surrounding snapshot transaction stays usable.
async function eventContext(db, now) {
  await db.query('SAVEPOINT editorial_context');
  try {
    const { rows: [pools] } = await db.query(`SELECT sapling_pool_size::text, orchard_pool_size::text,
        COALESCE(ironwood_pool_size,0)::text AS ironwood_pool_size, transparent_pool_size::text,
        shielded_pool_size::text, updated_at FROM privacy_stats ORDER BY updated_at DESC LIMIT 1`);
    await db.query('RELEASE SAVEPOINT editorial_context');
    const fresh = pools && now - new Date(pools.updated_at) <= 3 * 3600000 && now - new Date(pools.updated_at) >= -600000;
    return { pools: fresh ? pools : null, unavailable: null };
  } catch (error) {
    await db.query('ROLLBACK TO SAVEPOINT editorial_context');
    return { pools: null, unavailable: error.code || 'query-failed' };
  }
}

function withContext(flow, context) {
  const column = { sapling: 'sapling_pool_size', orchard: 'orchard_pool_size', ironwood: 'ironwood_pool_size', mixed: 'shielded_pool_size' }[flow.pool];
  return { ...flow, price_usd: null,
    pool_zat: column ? context.pools?.[column] : null, transparent_zat: context.pools?.transparent_pool_size };
}

async function activityCandidates(pool, now, includeWeekly) {
  const end = now.toISOString().slice(0, 10), target = addDays(end, -1);
  const activity = await readActivity(pool, addDays(target, -30), end, { now });
  const candidates = [policy.dailyActivity(activity, target)].filter(Boolean);
  if (includeWeekly) {
    const weekEnd = completedWeekEnd(now);
    const all = await readActivity(pool, HISTORY_START, weekEnd, { now, requireGenesis: true });
    const story = policy.weeklyActivity(makeDraft(all, weekEnd));
    if (story) candidates.push(story);
  }
  return candidates;
}

// Last completed UTC week of public shielding, by hour. The week must be
// fully indexed: every block's transactions present, and the tip past its end.
async function heatmapCandidates(pool, now) {
  const endExclusive = completedWeekEnd(now), start = addDays(endExclusive, -7);
  const from = Date.parse(`${start}T00:00:00Z`) / 1000, to = Date.parse(`${endExclusive}T00:00:00Z`) / 1000;
  return snapshot(pool, async db => {
    await assertMainnetFresh(db, now);
    const { rows: [coverage] } = await db.query(`SELECT
      (SELECT max(timestamp) FROM blocks) >= $2 AS past_end,
      (SELECT COALESCE(SUM(transaction_count),-1) FROM blocks WHERE timestamp >= $1 AND timestamp < $2)
        = (SELECT count(*) FROM transactions WHERE block_time >= $1 AND block_time < $2) AS complete`, [from, to]);
    if (!coverage?.past_end || !coverage.complete) return { candidates: [], decisions: [{ key: `analysis:shield_heatmap:${start}`, reason: 'week-incomplete' }] };
    const { rows } = await db.query(`SELECT floor((block_time - $1) / 3600)::int AS slot, SUM(amount_zat)::text AS zat, count(*)::int AS n
      FROM (${VALID_FLOWS} AND sf.flow_type='shield' AND sf.block_time >= $1 AND sf.block_time < $2) h
      GROUP BY 1 ORDER BY 1`, [from, to]);
    const story = policy.heatmapStory({ start, endExclusive, slots: rows });
    return story ? [story] : [];
  });
}

async function hashrateCandidate(pool, now) {
  return snapshot(pool, async db => {
    await assertMainnetFresh(db, now);
    const { rows: [coverage] } = await db.query('SELECT min(height) AS first,max(height) AS last,count(*) AS count FROM blocks');
    const genesisComplete = Number(coverage.first) === 0 && Number(coverage.count) === Number(coverage.last) + 1;
    const history = await loadHashrateHistory(db, 'all', '7d');
    return policy.hashStory(history, { target: addDays(now.toISOString().slice(0,10), -1), genesisComplete });
  });
}

async function signalCandidates(pool, now) {
  return snapshot(pool, async db => {
    await assertMainnetFresh(db, now);
    const end = now.toISOString().slice(0, 10), target = addDays(end, -1), start = addDays(target, -30);
    const candidates = [];
    const queries = {
      mvrv: `SELECT date::text,mvrv AS value FROM mvrv_daily WHERE date >= $1::date AND date < $2::date ORDER BY date`,
      exchange_deposit_zat: `SELECT date::text,sum(exchange_zat)::text AS value FROM turnstile_daily WHERE date >= $1::date AND date < $2::date GROUP BY date ORDER BY date`,
      daily_fees_zat: `SELECT (to_timestamp(timestamp) AT TIME ZONE 'UTC')::date::text AS date,
        CASE WHEN count(total_fees)=count(*) THEN sum(total_fees)::text END AS value FROM blocks
        WHERE timestamp >= extract(epoch FROM $1::date::timestamp AT TIME ZONE 'UTC')
          AND timestamp < extract(epoch FROM $2::date::timestamp AT TIME ZONE 'UTC') GROUP BY 1 ORDER BY 1`,
    };
    for (const [metric, sql] of Object.entries(queries)) {
      const { rows } = await db.query(sql, [start, end]);
      const c = policy.signalStory(metric, rows, target);
      if (c) candidates.push(c);
    }
    const { rows: flows } = await db.query(`WITH valid AS (${VALID_FLOWS}
      AND sf.block_time >= extract(epoch FROM $1::date::timestamp AT TIME ZONE 'UTC')
      AND sf.block_time < extract(epoch FROM $2::date::timestamp AT TIME ZONE 'UTC'))
      SELECT (to_timestamp(block_time) AT TIME ZONE 'UTC')::date::text AS date,
        sum(amount_zat) FILTER(WHERE flow_type='shield')::text AS shield_volume_zat,
        sum(amount_zat) FILTER(WHERE flow_type='deshield')::text AS deshield_volume_zat
      FROM valid GROUP BY 1 ORDER BY 1`, [start, end]);
    for (const metric of ['shield_volume_zat','deshield_volume_zat']) {
      const c = policy.signalStory(metric, flows.map(r => ({ date: r.date, value: r[metric] })), target);
      if (c) candidates.push(c);
    }
    return candidates;
  });
}

async function crosschainDaily(pool, now) {
  return snapshot(pool, async db => {
    const { rows: [sync] } = await db.query(`SELECT updated_at FROM sync_state WHERE job_name='crosschain_swaps'`);
    const age = now - new Date(sync?.updated_at || 0);
    if (age < 0 || age > 20 * 60000) return null;
    const end = now.toISOString().slice(0,10), target = addDays(end,-1);
    const { rows: [row] } = await db.query(`WITH valid AS (${VALID_SWAPS}
      AND swap_created_at >= $1::date::timestamp AT TIME ZONE 'UTC'
      AND swap_created_at < $2::date::timestamp AT TIME ZONE 'UTC')
      SELECT count(*) AS count,
        sum(source_amount_usd) FILTER(WHERE dest_chain='zec')::text AS inflow,
        sum(source_amount_usd) FILTER(WHERE source_chain='zec')::text AS outflow,
        max(source_amount_usd)::text AS largest,
        (SELECT source_chain||' -> '||dest_chain FROM valid GROUP BY source_chain,dest_chain ORDER BY sum(source_amount_usd) DESC,source_chain,dest_chain LIMIT 1) AS top_route
      FROM valid`, [target,end]);
    // Missing direction/value stays unavailable, never converted into a zero.
    if (!row || row.inflow == null || row.outflow == null || Number(row.count) < 10) return null;
    return policy.crosschainStory(row, target);
  });
}

// Completed-day closes from the hourly privacy snapshots, priced on the same
// UTC date. Only days up to the target are read; today's partial row is not.
async function milestoneCandidates(pool, now) {
  return snapshot(pool, async db => {
    await assertMainnetFresh(db, now);
    const target = addDays(now.toISOString().slice(0, 10), -1);
    // Per-pool columns are optional on older schemas; absent ones read as null.
    const { rows: columns } = await db.query(`SELECT column_name FROM information_schema.columns
      WHERE table_name='privacy_trends_daily' AND column_name IN ('sapling_pool_size','orchard_pool_size','sprout_pool_size')`);
    const pools = ['sapling_pool_size', 'orchard_pool_size', 'sprout_pool_size']
      .map(c => columns.some(r => r.column_name === c) ? `t.${c}::text` : `NULL::text AS ${c}`).join(', ');
    const { rows } = await db.query(`SELECT t.date::text AS date, t.pool_size::text, t.chain_supply::text,
        t.ironwood_pool_size::text, ${pools}, p.price_usd::float8 AS price_usd
      FROM privacy_trends_daily t LEFT JOIN zec_price_daily p ON p.date=t.date
      WHERE t.date <= $1::date ORDER BY t.date`, [target]);
    return [...policy.milestoneStories(rows, target), ...policy.poolDrainStories(rows, target)];
  });
}

// NU7 countdown, activation and post-activation milestones. Each builder gates
// on its own freshness, so this runs on every tick like other live events.
// NU8 countdown, activation and post-quantum milestones. Like NU7, each
// builder gates on its own freshness, so this runs on every tick.
async function nu8Candidates(pool, now) {
  return snapshot(pool, async db => {
    await assertMainnetFresh(db, now);
    return nu8Source.nu8Candidates(db, now);
  });
}

async function nu7Candidates(pool, now, { fetchPrice = fetchSpotPrice } = {}) {
  const result = await snapshot(pool, async db => {
    await assertMainnetFresh(db, now);
    return nu7Source.nu7Candidates(db, now);
  });
  const { nsm, ...rest } = result;
  if (!nsm) return rest;
  // ZEC milestones post without USD if the quote fails; USD milestones need it.
  const { quote, unavailable } = await fetchPrice();
  if (unavailable) rest.decisions.push({ key: 'nu7:nsm-price', reason: 'price-unavailable', detail: unavailable });
  rest.candidates.push(...[nu7Stories.nsmMilestoneStory({ ...nsm, quote }), quote && nu7Stories.nsmUsdMilestoneStory({ ...nsm, quote })].filter(Boolean));
  return rest;
}

// Large exchange deposits and withdrawals from the last hour, ranked against
// the stored exchange_flows rows (migration 046, jobs/refresh-exchange-flows.js).
// Nothing is posted while the dataset is unavailable or stale (labels changed,
// rebuild in progress, job behind the tip). A failed or stale price only drops
// the USD figure.
const exchangeStore = require('../../lib/exchange-flow-store');
async function exchangeFlowCandidates(pool, now, { store = exchangeStore, fetchPrice = fetchSpotPrice } = {}) {
  await assertMainnetFresh(pool, now);
  const st = await store.status(pool);
  if (st.status !== 'ok') return { candidates: [], decisions: [{ key: 'exchange-flows', reason: `exchange-flows-${st.status}`, detail: st.reason }] };
  // Settled blocks only, and never past what the job has written.
  const to = Math.min(Math.floor(now.getTime() / 1000) - exchangeFlows.SETTLE_S, Number(st.state.through_time));
  const recent = await store.recentEvents(pool, to - 3600, to, exchangeFlows.MIN_ZAT);
  const decisions = [];
  if (!recent.length) return { candidates: [], decisions };
  const { quote, unavailable } = await fetchPrice();
  if (unavailable) decisions.push({ key: 'exchange-price', reason: 'price-unavailable', detail: unavailable });
  const candidates = [];
  for (const event of recent) {
    const story = exchangeFlows.exchangeFlowStory({ ...event, ...await store.rankStored(pool, event),
      net: await store.netStored(pool, to, event.entity), price_usd: quote?.usd ?? null, price_quote: quote });
    if (story) candidates.push(story);
    else decisions.push({ key: `exchange_flow:${event.direction}:${event.entity}:${event.txid}`, reason: 'exchange-baseline-or-significance' });
  }
  return { candidates, decisions };
}

// Last completed UTC week of exchange net flows from exchange_flow_daily.
// Posts only when the dataset is ok (not stale) and the job has written past
// the week's end, so every day of the week is complete.
async function exchangeWeeklyCandidates(pool, now, { store = exchangeStore } = {}) {
  const endExclusive = completedWeekEnd(now), start = addDays(endExclusive, -7);
  const key = `analysis:exchange_netflow:${start}`;
  await assertMainnetFresh(pool, now);
  const st = await store.status(pool);
  if (st.status !== 'ok') return { candidates: [], decisions: [{ key, reason: `exchange-flows-${st.status}`, detail: st.reason }] };
  const from = Date.parse(`${start}T00:00:00Z`) / 1000, to = Date.parse(`${endExclusive}T00:00:00Z`) / 1000;
  if (!(Number(st.state.coverage_from_time) <= from && Number(st.state.through_time) >= to)) return { candidates: [], decisions: [{ key, reason: 'week-incomplete' }] };
  const { rows } = await pool.query(`SELECT entity, sum(deposits_zat)::text AS "depositsZat", sum(withdrawals_zat)::text AS "withdrawalsZat",
      sum(deposit_count)::int AS "depositCount", sum(withdrawal_count)::int AS "withdrawalCount"
    FROM exchange_flow_daily WHERE day >= $1::date AND day < $2::date AND entity = ANY($3::text[]) GROUP BY entity`,
  [start, endExclusive, exchangeFlows.ENTITY_IDS]);
  const story = exchangeFlows.weeklyNetFlowStory({ start, endExclusive, rows });
  return story ? [story] : { candidates: [], decisions: [{ key, reason: 'no-net-flow' }] };
}

// Last completed UTC week of NEAR Intents swaps between native BTC and ZEC,
// with up to 11 earlier weeks, in exact satoshis. Weeks before the first
// indexed swap are left out (coverage starts there), and a week with any
// successful swap missing its BTC amount refuses the story: an unknown
// amount is not zero.
// One lookup per process, so the in-memory cache lives across ticks.
let btcCoinAgeLookup;
const defaultCoinAge = () => (btcCoinAgeLookup === undefined ? (btcCoinAgeLookup = require('./btc-coin-age').createLookup()) : btcCoinAgeLookup);
// The weekly post waits for coin ages until Monday 09:00 UTC, then goes without them.
const COIN_AGE_WAIT_MS = 9 * 3600000;

async function btcWeeklyCandidates(pool, now, { coinAge = defaultCoinAge() } = {}) {
  const btcWeekly = require('./btc-weekly');
  const ages = require('./btc-coin-age');
  const endExclusive = completedWeekEnd(now), start = addDays(endExclusive, -7);
  const key = `analysis:btc_weekly:${start}`;
  const result = await snapshot(pool, async db => {
    await assertMainnetFresh(db, now);
    const { rows: [sync] } = await db.query(`SELECT updated_at FROM sync_state WHERE job_name='crosschain_swaps'`);
    const age = now - new Date(sync?.updated_at || 0);
    if (!(age >= 0 && age <= 20 * 60000)) return { candidates: [], decisions: [{ key, reason: 'sync-unavailable-or-stale' }] };
    const { rows: [cov] } = await db.query(`SELECT (min(swap_created_at) AT TIME ZONE 'UTC')::date::text AS first FROM cross_chain_swaps`);
    const first = addDays(start, -7 * (btcWeekly.WEEKS - 1));
    const { rows } = await db.query(`SELECT ((swap_created_at AT TIME ZONE 'UTC')::date - $1::date) / 7 AS w,
        round(COALESCE(sum(source_amount) FILTER (WHERE dest_chain='zec'),0) * 100000000)::bigint::text AS in_sats,
        round(COALESCE(sum(dest_amount) FILTER (WHERE source_chain='zec'),0) * 100000000)::bigint::text AS out_sats,
        count(*) FILTER (WHERE dest_chain='zec')::int AS in_n, count(*) FILTER (WHERE source_chain='zec')::int AS out_n,
        count(*) FILTER (WHERE (dest_chain='zec' AND source_amount IS NULL) OR (source_chain='zec' AND dest_amount IS NULL))::int AS missing
      FROM cross_chain_swaps WHERE status='SUCCESS'
        AND ((source_chain='btc' AND dest_chain='zec') OR (source_chain='zec' AND dest_chain='btc'))
        AND swap_created_at >= $1::date::timestamp AT TIME ZONE 'UTC' AND swap_created_at < $2::date::timestamp AT TIME ZONE 'UTC'
      GROUP BY 1`, [first, endExclusive]);
    const byWeek = new Map(rows.map(r => [Number(r.w), r]));
    const weeks = [];
    for (let i = 0; i < btcWeekly.WEEKS; i++) {
      const weekStart = addDays(first, 7 * i);
      if (!cov?.first || weekStart < cov.first) continue;
      const r = byWeek.get(i);
      if (r?.missing > 0) return { candidates: [], decisions: [{ key, reason: 'btc-amount-missing', detail: weekStart }] };
      weeks.push({ start: weekStart, inSats: r?.in_sats ?? '0', outSats: r?.out_sats ?? '0', inCount: r?.in_n ?? 0, outCount: r?.out_n ?? 0 });
    }
    // Deposits of the reported week's larger BTC → ZEC swaps, for coin ages.
    const { rows: deposits } = await db.query(`SELECT round(s.source_amount * 100000000)::bigint::text AS sats, s.source_tx_hashes AS txids
      FROM cross_chain_swaps s WHERE s.status='SUCCESS' AND s.source_chain='btc' AND s.dest_chain='zec'
        AND s.source_amount_usd >= $3::numeric AND s.source_amount > 0
        AND s.swap_created_at >= $1::date::timestamp AT TIME ZONE 'UTC' AND s.swap_created_at < $2::date::timestamp AT TIME ZONE 'UTC'
      ORDER BY s.source_amount DESC, s.id`, [start, endExclusive, ages.MIN_USD]);
    return { weeks, deposits };
  });
  if (!result.weeks) return result;
  const { weeks, deposits } = result;
  let coin = null;
  if (coinAge && weeks.at(-1)?.start === start) {
    const inSats = weeks.at(-1).inSats;
    try {
      const r = await coinAge.weekAges(deposits.map(d => ({ sats: d.sats, txids: d.txids || [] })));
      if (!r.complete && now - Date.parse(`${endExclusive}T00:00:00Z`) < COIN_AGE_WAIT_MS) {
        return { candidates: [], decisions: [{ key, reason: 'coin-age-pending', detail: `${r.resolved}/${r.total}` }] };
      }
      const text = ages.coinAge({ inSats, oldSats: r.oldSats, oldest: r.oldest });
      coin = { ...r, inSats, line: text?.line ?? null, cardLine: text?.card ?? null };
    } catch (error) {
      if (now - Date.parse(`${endExclusive}T00:00:00Z`) < COIN_AGE_WAIT_MS) {
        return { candidates: [], decisions: [{ key, reason: 'coin-age-pending', detail: error.message }] };
      }
    }
  }
  const story = btcWeekly.btcWeeklyStory({ start, endExclusive, weeks, coinAge: coin });
  return story ? [story] : { candidates: [], decisions: [{ key, reason: 'no-btc-flow' }] };
}

// Last completed UTC week of ZEC held at labelled exchange wallets
// (exchange_balance_daily, migration 051), the page's exchange set. Posts only
// from an ok (not stale) dataset written past the week's end.
async function exchangeBalanceWeeklyCandidates(pool, now, { balances = require('../../lib/exchange-balances') } = {}) {
  const endExclusive = completedWeekEnd(now), start = addDays(endExclusive, -7), last = addDays(endExclusive, -1);
  const key = `analysis:exchange_balance:${start}`;
  await assertMainnetFresh(pool, now);
  const read = q => balances.exchangeBalances(pool, { entity: 'exchanges', ...q }, { now: now.getTime() });
  let series;
  try { series = await read({ from: addDays(last, -(exchangeFlows.BALANCE_DAYS - 1)), to: last }); }
  catch (error) { if (error.status === 503) return { candidates: [], decisions: [{ key, reason: 'exchange-balances-unavailable', detail: error.reason }] }; throw error; }
  if (series.status !== 'ok') return { candidates: [], decisions: [{ key, reason: 'exchange-balances-stale', detail: series.staleReason }] };
  if (!series.days.every(d => d.coverage === 'complete')) return { candidates: [], decisions: [{ key, reason: 'week-incomplete' }] };
  const open = await read({ from: addDays(start, -1), to: addDays(start, -1) });
  const close = new Map(series.byEntity.map(e => [e.id, e.balanceZat]));
  const entities = open.byEntity.map(e => ({ entity: e.id, openZat: e.balanceZat, closeZat: close.get(e.id) }));
  const story = exchangeFlows.weeklyBalanceStory({ start, endExclusive, days: series.days.map(d => ({ date: d.date, balanceZat: d.balanceZat })), entities });
  return story ? [story] : { candidates: [], decisions: [{ key, reason: 'no-balance-change' }] };
}

async function poolActivityCandidates(pool, now, options) {
  const target = addDays(now.toISOString().slice(0, 10), -1);
  return poolMilestoneStories(await readPoolActivity(pool, now), target, options);
}

module.exports = { exchangeFlowCandidates, exchangeWeeklyCandidates, btcWeeklyCandidates, exchangeBalanceWeeklyCandidates, heatmapCandidates, venueSwapCandidates, VALID_FLOWS, VALID_SWAPS, VALID_VENUE_SWAPS, snapshot, assertMainnetFresh, liveCandidates, activityCandidates, hashrateCandidate, signalCandidates, crosschainDaily, reorgCandidates, milestoneCandidates, poolActivityCandidates, insightCandidates, nu7Candidates, nu8Candidates, eventContext };
