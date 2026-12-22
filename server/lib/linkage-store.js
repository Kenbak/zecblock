'use strict';
// Writes the precomputed privacy links and withdrawal groups. Used by cron jobs
// only: the public API reads these tables and never loads this file.
const { CURRENT_MODEL } = require('./linkage-model');
const { CURRENT_BURSTS } = require('./withdrawal-bursts');

// Replace the current model's rows for a period in one transaction, so readers
// never see a half-written set. Rows the new run no longer supports (a competing
// match appeared, a reorg, a group that grew) are removed. Unchanged rows are not
// rewritten.
async function publishRows(pool, { table, model, key, columns, rows, since, timeColumn }) {
  const names = columns.map(([name]) => name);
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    for (let i = 0; i < rows.length; i += 500) {
      await client.query(
        `INSERT INTO ${table} (${names.join(', ')}, expires_at)
         SELECT ${names.map((name) => `r.${name}`).join(', ')}, NOW() + INTERVAL '90 days'
         FROM jsonb_to_recordset($1::jsonb) AS r(${columns.map(([name, type]) => `${name} ${type}`).join(', ')})
         ON CONFLICT (${key}) DO UPDATE SET
           confidence_score = EXCLUDED.confidence_score,
           confidence_margin = EXCLUDED.confidence_margin,
           ambiguity_score = EXCLUDED.ambiguity_score,
           warning_level = EXCLUDED.warning_level,
           evidence = EXCLUDED.evidence,
           updated_at = NOW()
         WHERE (${table}.confidence_score, ${table}.ambiguity_score, ${table}.evidence)
           IS DISTINCT FROM (EXCLUDED.confidence_score, EXCLUDED.ambiguity_score, EXCLUDED.evidence)`,
        [JSON.stringify(rows.slice(i, i + 500))]
      );
    }
    const retired = await client.query(
      `DELETE FROM ${table} WHERE ${model} AND ${timeColumn} > $1 AND ${key} <> ALL($2::text[])`,
      [since, rows.map((row) => row[key])]
    );
    await client.query('COMMIT');
    return { published: rows.length, retired: retired.rowCount };
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

const EDGE_COLUMNS = [
  ['edge_hash', 'text'], ['edge_type', 'text'], ['candidate_rank', 'integer'],
  ['src_txid', 'text'], ['src_block_height', 'integer'], ['src_block_time', 'integer'], ['src_amount_zat', 'bigint'], ['src_pool', 'text'],
  ['dst_txid', 'text'], ['dst_block_height', 'integer'], ['dst_block_time', 'integer'], ['dst_amount_zat', 'bigint'], ['dst_pool', 'text'],
  ['amount_diff_zat', 'bigint'], ['time_delta_seconds', 'integer'],
  ['amount_rarity_score', 'numeric'], ['amount_weirdness_score', 'numeric'], ['timing_score', 'numeric'],
  ['confidence_score', 'integer'], ['confidence_margin', 'integer'], ['ambiguity_score', 'integer'],
  ['warning_level', 'text'], ['evidence', 'jsonb'],
];
const CLUSTER_COLUMNS = [
  ['cluster_hash', 'text'], ['cluster_type', 'text'], ['member_txids', 'text[]'], ['member_count', 'integer'],
  ['total_amount_zat', 'bigint'], ['representative_amount_zat', 'bigint'],
  ['first_tx_time', 'integer'], ['last_tx_time', 'integer'], ['time_span_seconds', 'integer'],
  ['confidence_score', 'integer'], ['confidence_margin', 'integer'], ['ambiguity_score', 'integer'],
  ['warning_level', 'text'], ['evidence', 'jsonb'],
];
const camel = (name) => name.replace(/_([a-z])/g, (_, letter) => letter.toUpperCase());
const toRows = (columns, items) => items.map((item) => Object.fromEntries(columns.map(([name]) => [name, item[camel(name)]])));

const publishPrivacyLinkageEdges = (pool, edges, since) => publishRows(pool, {
  table: 'privacy_linkage_edges', model: CURRENT_MODEL, key: 'edge_hash', columns: EDGE_COLUMNS, rows: toRows(EDGE_COLUMNS, edges), since, timeColumn: 'dst_block_time',
});
const publishPrivacyBatchClusters = (pool, clusters, since) => publishRows(pool, {
  table: 'privacy_batch_clusters', model: CURRENT_BURSTS, key: 'cluster_hash', columns: CLUSTER_COLUMNS, since, timeColumn: 'last_tx_time',
  rows: toRows(CLUSTER_COLUMNS, clusters.map((cluster) => ({ confidenceMargin: 0, ambiguityScore: 0, ...cluster }))),
});

module.exports = { publishPrivacyLinkageEdges, publishPrivacyBatchClusters };
