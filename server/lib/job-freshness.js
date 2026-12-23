'use strict';

// How old each scheduled job's data may get. check-analytics-completeness.js
// runs these every thirty minutes. `at` is the newest moment the data covers
// where the table records one (a job can run on time and still write nothing),
// otherwise the last write. server/tests/server-jobs.test.js requires a rule
// here, or a reason in UNCHECKED, for every job in crontab.production.
const RULES = [
  { job: 'sync-crosschain-swaps.js', maxHours: 3, sql: "SELECT updated_at AS at FROM sync_state WHERE job_name = 'crosschain_swaps'" },
  { job: 'refresh-crosschain-shielding.js', maxHours: 3, sql: "SELECT updated_at AS at FROM sync_state WHERE job_name = 'crosschain_shielding'" },
  { job: 'ingest-crawl.js', maxHours: 6, sql: "SELECT max(snapshot_time) AS at FROM node_snapshots WHERE snapshot_time > now() - interval '7 days'" },
  { job: 'update-chain-snapshots.js', maxHours: 26, sql: 'SELECT max(snapshot_time) AS at FROM chain_snapshots' },
  // Written as a local timestamp without a zone by the job's own session.
  { job: 'update-privacy-stats.js', maxHours: 3, sql: 'SELECT max(updated_at)::timestamptz AS at FROM privacy_stats' },
  { job: 'refresh-turnstile.js', maxHours: 3, sql: "SELECT to_timestamp(value::bigint) AS at FROM indexer_state WHERE key = 'turnstile_last_processed_time'" },
  { job: 'refresh-exchange-flows.js', maxHours: 3, sql: 'SELECT to_timestamp(through_time) AS at FROM exchange_flow_state' },
  { job: 'refresh-pool-sources.js', maxHours: 3, sql: 'SELECT to_timestamp(through_time) AS at FROM shielded_pool_source_state' },
  { job: 'refresh-post-quantum-flows.js', maxHours: 3, sql: 'SELECT to_timestamp(b.timestamp) AS at FROM post_quantum_flow_state s JOIN blocks b ON b.height = s.through_height' },
  { job: 'snapshot-quantum-exposure.js', maxHours: 6, sql: 'SELECT max(captured_at) AS at FROM quantum_exposure_daily' },
  { job: 'compute-address-clusters.js', maxHours: 3, sql: "SELECT updated_at AS at FROM indexer_state WHERE key = 'address_clusters_through_height'" },
  { job: 'snapshot-mining-behavior.js', maxHours: 50, sql: 'SELECT max(updated_at) AS at FROM mining_behavior_daily' },
  { job: 'snapshot-miner-destinations.js', maxHours: 56, sql: "SELECT max(date)::timestamp AT TIME ZONE 'UTC' AS at FROM miner_destination_daily" },
  { job: 'compute-utxo-age.js', maxHours: 56, sql: "SELECT max(date)::timestamp AT TIME ZONE 'UTC' AS at FROM utxo_age_daily" },
  { job: 'run-pattern-scanners.sh', maxHours: 6, sql: 'SELECT max(updated_at) AS at FROM privacy_linkage_edges' },
  { job: 'compute.js', maxHours: 6, sql: 'SELECT max(computed_at) AS at FROM trading_signals' },
];

const UNCHECKED = {
  'sync-nodes.js': 'ingest-crawl.js writes the snapshots readers use; this job only fills node details',
  'detect-anomalies.js': 'writes a row only when it finds an anomaly',
  'notify.js': 'sends a message and stores nothing',
  'pgbackrest': 'check-ops-health.sh checks the backup age',
};

async function jobFreshness(db, { now = Date.now(), rules = RULES } = {}) {
  const jobs = {};
  for (const { job, maxHours, sql } of rules) {
    try {
      const { rows: [row] } = await db.query(sql);
      const at = row?.at ? new Date(row.at).getTime() : NaN;
      const ageHours = Number.isFinite(at) ? Math.round((now - at) / 36e3) / 100 : null;
      jobs[job] = { ageHours, maxHours, healthy: ageHours !== null && ageHours <= maxHours };
    } catch (error) {
      jobs[job] = { ageHours: null, maxHours, healthy: false, error: error.message };
    }
  }
  const stale = Object.keys(jobs).filter(job => !jobs[job].healthy);
  return { healthy: stale.length === 0, stale, jobs };
}

module.exports = { RULES, UNCHECKED, jobFreshness };
