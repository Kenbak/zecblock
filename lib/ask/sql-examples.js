'use strict';
// Starter queries for the SQL workbench. Each one must pass the research SQL
// policy (tested) and illustrate a data rule: zatoshi units, bounded scans,
// missing values kept as NULL, or stocks that are never summed.
const sqlExamples=Object.freeze([
 {id:'monthly-fees',title:'Fees and transactions per month',extended:false,description:'Block-level totals for the last 12 months. Fees are zatoshis; divide by 100000000 for ZEC.',
  sql:`SELECT date_trunc('month', to_timestamp(timestamp)) AS month,
  sum(transactions) AS transactions,
  round(sum(fees)::numeric / 100000000, 4) AS fees_zec
FROM blocks
WHERE timestamp >= EXTRACT(EPOCH FROM date_trunc('month', current_date) - INTERVAL '12 months')::bigint
GROUP BY 1
ORDER BY 1`},
 {id:'payout-share',title:'Payout-address share of the last 1,000 blocks',extended:false,description:'Payout addresses are public coinbase recipients, not verified pool identities.',
  sql:`WITH recent AS (
  SELECT miner FROM blocks ORDER BY height DESC LIMIT 1000
)
SELECT miner,
  count(*) AS blocks,
  round(100.0 * count(*) / 1000, 2) AS share_pct
FROM recent
GROUP BY miner
ORDER BY blocks DESC
LIMIT 10`},
 {id:'pool-components',title:'Shielded components used per month',extended:false,description:'Counts transactions carrying each pool component. One transaction can use several.',
  sql:`SELECT date_trunc('month', to_timestamp(timestamp)) AS month,
  count(*) FILTER (WHERE orchard) AS orchard_txs,
  count(*) FILTER (WHERE ironwood) AS ironwood_txs,
  count(*) FILTER (WHERE sapling) AS sapling_txs,
  count(*) AS all_txs
FROM transactions
WHERE timestamp >= EXTRACT(EPOCH FROM date_trunc('month', current_date) - INTERVAL '6 months')::bigint
GROUP BY 1
ORDER BY 1`},
 {id:'largest-deshields',title:'Largest public deshields this week',extended:false,description:'Public boundary amounts only. Flow-history completeness is unverified.',
  sql:`SELECT txid, height,
  to_timestamp(timestamp) AS time,
  pool,
  amount::numeric / 100000000 AS zec
FROM flows
WHERE direction = 'deshield'
  AND timestamp >= EXTRACT(EPOCH FROM current_date - 7)::bigint
ORDER BY amount DESC NULLS LAST
LIMIT 20`},
 {id:'shielded-share',title:'Shielded share of daily activity',extended:true,description:'Weekly share from completed UTC days. Unclassified transactions stay in the total.',
  sql:`SELECT date_trunc('week', date::timestamp) AS week,
  sum(shielded_transactions) AS shielded,
  sum(transactions) AS total,
  round(100.0 * sum(shielded_transactions) / nullif(sum(transactions), 0), 2) AS shielded_pct
FROM activity_daily
WHERE date >= current_date - 90
GROUP BY 1
ORDER BY 1`},
 {id:'weekly-flows',title:'Weekly shielding vs deshielding',extended:true,description:'Amount is NULL for any week with a missing amount instead of an undercount.',
  sql:`SELECT date_trunc('week', date::timestamp) AS week,
  direction,
  sum(records) AS records,
  CASE WHEN sum(missing_amounts) > 0 THEN NULL
       ELSE round(sum(amount) / 100000000, 2) END AS zec
FROM flow_daily
WHERE date >= current_date - 84
GROUP BY 1, 2
ORDER BY 1, 2`},
 {id:'pool-close',title:'Month-end pool balances',extended:true,description:'Balances are stocks: take the last observed day per month, never a sum.',
  sql:`WITH ranked AS (
  SELECT date, orchard, ironwood, sapling,
    row_number() OVER (PARTITION BY date_trunc('month', date::timestamp) ORDER BY date DESC) AS position
  FROM daily
  WHERE date >= current_date - 365
)
SELECT date AS observed,
  round(orchard::numeric / 100000000, 2) AS orchard_zec,
  round(ironwood::numeric / 100000000, 2) AS ironwood_zec,
  round(sapling::numeric / 100000000, 2) AS sapling_zec
FROM ranked
WHERE position = 1
ORDER BY observed`},
 {id:'swap-chains',title:'Swap inflows by source chain, last 30 days',extended:true,description:'Tracked external swaps only. USD is NULL when any swap lacks a valuation.',
  sql:`SELECT chain,
  count(*) AS swaps,
  count(*) FILTER (WHERE usd IS NULL) AS unvalued,
  CASE WHEN count(*) FILTER (WHERE usd IS NULL) > 0 THEN NULL
       ELSE round(sum(usd), 2) END AS usd
FROM swaps
WHERE direction = 'inflow'
  AND timestamp >= current_date - 30
GROUP BY chain
ORDER BY swaps DESC
LIMIT 15`},
 {id:'largest-transparent-outputs',title:'Largest transparent outputs yesterday',extended:true,datasets:['transparent_outputs'],description:'Last completed UTC day. Bound by date, never by a subquery. An output can be change, so this is not payment volume.',
  sql:`SELECT o.txid, o.output_index, o.height, o.address,
  round(o.value::numeric / 100000000, 2) AS zec
FROM transparent_outputs o
WHERE o.timestamp >= EXTRACT(EPOCH FROM current_date - 1)::bigint
  AND o.timestamp < EXTRACT(EPOCH FROM current_date)::bigint
ORDER BY o.value DESC
LIMIT 20`},
 {id:'spent-by',title:'Where a transaction’s outputs were spent',extended:true,datasets:['transparent_inputs','transparent_outputs'],description:'Replace the transaction ID. An empty spent_in means unspent at the covered height.',
  sql:`SELECT o.output_index,
  o.address,
  round(o.value::numeric / 100000000, 8) AS zec,
  i.txid AS spent_in,
  i.height AS spent_height
FROM transparent_outputs o
LEFT JOIN transparent_inputs i
  ON i.prev_txid = o.txid AND i.prev_output_index = o.output_index
WHERE o.txid = '1dc545abc0b59204afb2ffaffcfdea9cdc62c38562f15b31496a0a67c26d35e4'
ORDER BY o.output_index
LIMIT 100`},
 {id:'supply-now',title:'Total supply and lockboxes',extended:true,datasets:['value_pools_daily'],description:'Latest completed UTC date. Balances are stocks: take a date, never a sum.',
  sql:`SELECT date,
  round(chain_supply::numeric / 100000000, 2) AS total_supply_zec,
  round((sprout + sapling + orchard + ironwood)::numeric / 100000000, 2) AS shielded_zec,
  round(lockbox::numeric / 100000000, 2) AS dev_fund_lockbox_zec,
  round(fdldf::numeric / 100000000, 2) AS fdldf_lockbox_zec
FROM value_pools_daily
ORDER BY date DESC
LIMIT 1`},
 {id:'issuance-split',title:'Yearly issuance split',extended:true,datasets:['issuance'],description:'Consensus block subsidy by recipient, current and previous three years. Bound issuance by timestamp: full history exceeds the interactive time limit. Years from NU7 (November 2026) are NULL: issuance then depends on chain state.',
  sql:`SELECT date_trunc('year', to_timestamp(timestamp)) AS year,
  CASE WHEN count(*) = count(subsidy) THEN round(sum(subsidy)::numeric / 100000000, 2) END AS issued_zec,
  CASE WHEN count(*) = count(subsidy) THEN round(sum(miner_subsidy)::numeric / 100000000, 2) END AS miner_zec,
  CASE WHEN count(*) = count(subsidy) THEN round(sum(founders + funding_streams)::numeric / 100000000, 2) END AS dev_fund_zec,
  CASE WHEN count(*) = count(subsidy) THEN round(sum(lockbox)::numeric / 100000000, 2) END AS lockbox_zec
FROM issuance
WHERE timestamp >= EXTRACT(EPOCH FROM date_trunc('year', current_date) - INTERVAL '3 years')::bigint
GROUP BY 1
ORDER BY 1`},
 {id:'pool-share-30d',title:'Mining pool shares, last 30 days',extended:true,datasets:['mining_daily'],description:'Blocks per attributed pool over completed UTC days. Unknown stays in the denominator; pool names are registry labels, not verified ownership.',
  sql:`WITH day_totals AS (
  SELECT date, max(day_blocks) AS day_blocks
  FROM mining_daily
  WHERE date >= current_date - 30
  GROUP BY date
), pool_totals AS (
  SELECT pool, sum(blocks) AS blocks
  FROM mining_daily
  WHERE date >= current_date - 30
  GROUP BY pool
)
SELECT pool, blocks,
  round(100.0 * blocks / (SELECT sum(day_blocks) FROM day_totals), 2) AS share_pct
FROM pool_totals
ORDER BY blocks DESC
LIMIT 15`},
 {id:'software-share-monthly',title:'Node software markers per month',extended:true,datasets:['software_daily'],description:'Share of blocks carrying each self-reported marker. unknown is no marker, not proof of zcashd.',
  sql:`SELECT date_trunc('month', date::timestamp) AS month,
  software,
  sum(blocks) AS blocks,
  round(100.0 * sum(blocks) / sum(sum(blocks)) OVER (PARTITION BY date_trunc('month', date::timestamp)), 2) AS share_pct
FROM software_daily
WHERE date >= current_date - 180
GROUP BY 1, 2
ORDER BY 1, blocks DESC`},
 {id:'timestamp-vs-first-seen',title:'Header time vs first seen, by payout address',extended:true,datasets:['block_timing'],description:'Last 7 completed UTC days. Lag mixes miner clock offset with propagation to ZecBlock; negative means the header time is ahead of the receipt.',
  sql:`SELECT miner,
  count(*) AS blocks,
  round(avg(lag_seconds), 1) AS avg_lag_s,
  min(lag_seconds) AS min_lag_s,
  max(lag_seconds) AS max_lag_s,
  count(*) FILTER (WHERE lag_seconds < 0) AS header_ahead
FROM block_timing
WHERE timestamp >= EXTRACT(EPOCH FROM current_date - 7)::bigint
  AND timestamp < EXTRACT(EPOCH FROM current_date)::bigint
GROUP BY miner
HAVING count(*) >= 10
ORDER BY abs(avg(lag_seconds)) DESC
LIMIT 15`},
 {id:'issuance-history',title:'Issuance split since launch',extended:true,datasets:['issuance_daily'],description:'Full-history yearly subsidy by recipient from one row per date. Years from NU7 (November 2026) are NULL: issuance then depends on chain state.',
  sql:`SELECT date_trunc('year', date::timestamp) AS year,
  CASE WHEN count(*) = count(subsidy) THEN round(sum(subsidy)::numeric / 100000000, 2) END AS issued_zec,
  CASE WHEN count(*) = count(subsidy) THEN round(sum(miner_subsidy)::numeric / 100000000, 2) END AS miner_zec,
  CASE WHEN count(*) = count(subsidy) THEN round(sum(founders + funding_streams)::numeric / 100000000, 2) END AS dev_fund_zec,
  CASE WHEN count(*) = count(subsidy) THEN round(sum(lockbox)::numeric / 100000000, 2) END AS lockbox_zec
FROM issuance_daily
GROUP BY 1
ORDER BY 1`},
 {id:'reorgs-weekly',title:'Reorgs per week',extended:true,datasets:['reorgs'],description:'Detected reorganisations and replaced blocks per week since logging began on 2026-07-17.',
  sql:`SELECT date_trunc('week', to_timestamp(detected_at)) AS week,
  count(*) AS reorgs,
  max(depth) AS max_depth,
  sum(orphans) AS orphaned_blocks
FROM reorgs
GROUP BY 1
ORDER BY 1`},
 {id:'orphan-rate-by-miner',title:'Orphan rate by payout address, last 30 days',extended:true,datasets:['blocks','orphaned_blocks'],description:'Orphaned over canonical plus orphaned blocks per payout address. Payout addresses are not verified pools.',
  sql:`WITH orphans AS (
  SELECT miner, count(*) AS orphaned
  FROM orphaned_blocks
  WHERE timestamp >= EXTRACT(EPOCH FROM current_date - 30)::bigint AND NOT canonical_now
  GROUP BY miner
), canonical AS (
  SELECT miner, count(*) AS canonical
  FROM blocks
  WHERE timestamp >= EXTRACT(EPOCH FROM current_date - 30)::bigint
  GROUP BY miner
)
SELECT o.miner, o.orphaned, coalesce(c.canonical, 0) AS canonical,
  round(100.0 * o.orphaned / (o.orphaned + coalesce(c.canonical, 0)), 2) AS orphan_rate_pct
FROM orphans o LEFT JOIN canonical c ON c.miner = o.miner
ORDER BY o.orphaned DESC
LIMIT 15`},
 {id:'swap-volume-by-venue',title:'Monthly swap volume by venue',extended:true,datasets:['swap_daily'],description:'Successful ZEC swaps per month, venue and direction, in whole ZEC and provider-reported USD.',
  sql:`SELECT date_trunc('month', date)::date AS month,
  venue,
  direction,
  sum(swaps) AS swaps,
  sum(zec) AS zec,
  sum(usd) AS usd,
  sum(missing_zec) AS missing_zec
FROM swap_daily
WHERE date >= DATE '2026-01-01'
GROUP BY 1, 2, 3
ORDER BY 1, 2, 3`},
 {id:'swap-top-chains-30d',title:'Top counterparty chains, last 30 days',extended:true,datasets:['swap_daily'],description:'Net ZEC flow (inflow minus outflow) per counterparty chain across tracked venues. Small groups appear as other.',
  sql:`SELECT chain,
  sum(swaps) AS swaps,
  sum(zec) FILTER (WHERE direction = 'inflow') AS zec_in,
  sum(zec) FILTER (WHERE direction = 'outflow') AS zec_out,
  sum(CASE direction WHEN 'inflow' THEN zec WHEN 'outflow' THEN -zec END) AS net_zec_in
FROM swap_daily
WHERE date >= current_date - 30
GROUP BY chain
ORDER BY swaps DESC
LIMIT 15`},
 {id:'value-pools-weekly',title:'Value-pool balances at each week end',extended:true,datasets:['value_pools_daily'],description:'Node-reported pool balances in ZEC at the last observed date of each week, with the NSM balance and total supply.',
  sql:`WITH weekly AS (
  SELECT DISTINCT ON (date_trunc('week', date)) date_trunc('week', date)::date AS week, date, transparent, sapling, orchard, ironwood, lockbox, fdldf, nsm, chain_supply
  FROM value_pools_daily
  ORDER BY date_trunc('week', date), date DESC
)
SELECT week,
  date AS as_of,
  round(transparent / 1e8, 2) AS transparent_zec,
  round(sapling / 1e8, 2) AS sapling_zec,
  round(orchard / 1e8, 2) AS orchard_zec,
  round(ironwood / 1e8, 2) AS ironwood_zec,
  round(lockbox / 1e8, 2) AS lockbox_zec,
  round(fdldf / 1e8, 2) AS fdldf_zec,
  round(nsm / 1e8, 8) AS nsm_zec,
  round(chain_supply / 1e8, 2) AS supply_zec
FROM weekly
ORDER BY week`},
 {id:'utxo-age-monthly',title:'Transparent coin age at each month end',extended:true,datasets:['utxo_daily'],description:'Share of unspent transparent ZEC by age band at the last date of each month, with coin-days destroyed during the month.',
  sql:`WITH month_end AS (
  SELECT DISTINCT ON (date_trunc('month', date)) date_trunc('month', date)::date AS month, date, unspent, age_lt_1m, age_1_2y, age_gt_2y
  FROM utxo_daily
  WHERE date >= DATE '2025-01-01'
  ORDER BY date_trunc('month', date), date DESC
), destroyed AS (
  SELECT date_trunc('month', date)::date AS month, sum(cdd) AS cdd
  FROM utxo_daily
  WHERE date >= DATE '2025-01-01'
  GROUP BY 1
)
SELECT m.month,
  round(m.unspent / 1e8, 2) AS unspent_zec,
  round(100.0 * m.age_lt_1m / m.unspent, 2) AS under_1m_pct,
  round(100.0 * (m.age_1_2y + m.age_gt_2y) / m.unspent, 2) AS over_1y_pct,
  round(100.0 * m.age_gt_2y / m.unspent, 2) AS over_2y_pct,
  round(d.cdd) AS coin_days_destroyed
FROM month_end m JOIN destroyed d USING (month)
ORDER BY m.month`},
 {id:'post-quantum-daily',title:'ZEC moved into post-quantum coins per day',extended:true,datasets:['post_quantum_blocks'],description:'Bonsai transactions and legacy transparent ZEC moved into Bonsai coins per UTC day since NU8, with the part from keys that were already exposed.',
  sql:`SELECT date_trunc('day', to_timestamp(timestamp))::date AS date,
  sum(bonsai_transactions) AS bonsai_transactions,
  round(sum(from_legacy) / 1e8, 8) AS from_legacy_zec,
  round(sum(from_exposed) / 1e8, 8) AS from_exposed_zec,
  round(sum(from_shielded) / 1e8, 8) AS from_shielded_zec,
  round((sum(from_shielded) + sum(from_legacy) + sum(from_mining) - sum(to_shielded) - sum(to_legacy) - sum(to_fee)) / 1e8, 8) AS net_into_bonsai_zec
FROM post_quantum_blocks
WHERE height >= 3685000
GROUP BY 1
ORDER BY 1`},
 {id:'quantum-exposure-latest',title:'Who holds quantum-exposed ZEC',extended:true,datasets:['quantum_exposure_daily'],description:'The latest snapshot of transparent ZEC with an on-chain public key, by holder label and idle time.',
  sql:`SELECT date, height,
  round(exposed / 1e8, 2) AS exposed_zec,
  round(100.0 * exchange / exposed, 2) AS exchange_pct,
  round(100.0 * unlabelled / exposed, 2) AS unlabelled_pct,
  round(100.0 * idle_5y_plus / exposed, 2) AS idle_5y_plus_pct
FROM quantum_exposure_daily
ORDER BY date DESC
LIMIT 1`},
].map(Object.freeze));
// Examples for unpublished datasets wait with their dataset (research-catalogue).
// eslint-disable-next-line @typescript-eslint/no-require-imports
const {isPublished}=require('./research-catalogue');
const examplesFor=(extended,options)=>sqlExamples.filter(example=>(extended||!example.extended)&&(example.datasets||[]).every(id=>isPublished(id,options)));
module.exports={sqlExamples,examplesFor};
