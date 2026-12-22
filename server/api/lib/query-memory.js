'use strict';

/**
 * Runs one parameterless read with more work_mem than the API login's 32 MB.
 *
 * For the few queries whose hash join over the block table does not fit in
 * 32 MB: they wrote up to 3.5 GB of temporary files per call there, and none
 * at 64 MB. Everything else should stay on the login's own limit.
 *
 * Both statements go in one simple-protocol message, which PostgreSQL runs as
 * one implicit transaction. SET LOCAL therefore ends with the query, also when
 * it fails, and the pooled connection keeps its normal limit. That protocol
 * takes no parameters, so `sql` must never contain request input.
 */
const LARGE_JOIN_MEMORY = '64MB';

async function queryWithLargeJoinMemory(pool, sql) {
  const results = await pool.query(`SET LOCAL work_mem = '${LARGE_JOIN_MEMORY}'; ${sql}`);
  return Array.isArray(results) ? results[results.length - 1] : results;
}

module.exports = { queryWithLargeJoinMemory, LARGE_JOIN_MEMORY };
