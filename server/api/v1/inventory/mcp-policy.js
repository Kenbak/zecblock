'use strict';

// Every public read route is either an MCP tool (v1/mcp/catalog.js) or listed
// here with the reason it is not. test/v1/mcp-policy.test.js fails on a route or
// query parameter with no decision, and on an entry that no longer applies.
//
// More tools make each one harder for a model to choose, so leaving a route out
// is a normal outcome. When adding a route: write a tool, or add its path to the
// group that fits. `sql` and `tool` name what answers the question instead; the
// test checks that those datasets and tools exist.

/** @type {Array<{ reason: string, sql?: string[], tool?: string, routes: string[] }>} */
const SKIPPED_ROUTES = [
  { reason: 'sql_query answers it from daily chain activity.', sql: ['activity_daily', 'transactions'], routes: [
    '/v1/privacy/stats', '/v1/stats/shielded-count', '/v1/stats/shielded-daily', '/v1/network/block-activity', '/v1/network/fee-distribution',
  ] },
  { reason: 'sql_query answers it from block headers and first-seen times.', sql: ['blocks', 'block_timing'], routes: [
    '/v1/network/block-time', '/v1/network/block-speed', '/v1/network/blocks/recent-summary', '/v1/mining/observation-lag',
  ] },
  { reason: 'sql_query answers it from daily supply and issuance.', sql: ['supply_daily', 'issuance_daily'], routes: ['/v1/network/emission'] },
  { reason: 'sql_query answers it from daily mining attribution.', sql: ['mining_daily', 'software_daily'], routes: [
    '/v1/mining/pool-distribution', '/v1/mining/pool-ranking', '/v1/mining/hashrate-share', '/v1/mining/software',
  ] },
  { reason: 'sql_query answers it from public pool flows.', sql: ['flows', 'flow_daily'], routes: [
    '/v1/shielded-pools/flows', '/v1/transactions/shielded', '/v1/transactions/shielded-summary',
  ] },
  { reason: 'sql_query answers it from indexed swaps.', sql: ['swaps', 'swap_daily'], routes: [
    '/v1/crosschain/trends', '/v1/crosschain/volume-by-chain', '/v1/crosschain/popular-pairs', '/v1/crosschain/size-distribution',
  ] },
  { reason: 'sql_query answers it from the post-quantum datasets.', sql: ['quantum_exposure_daily', 'post_quantum_blocks', 'post_quantum_transactions'], routes: [
    '/v1/quantum/stats', '/v1/quantum/moves', '/v1/quantum/exposure', '/v1/quantum/daily', '/v1/transparent/exposed/summary',
  ] },
  { reason: 'sql_query answers it from the daily transparent output set.', sql: ['utxo_daily'], routes: ['/v1/valuation/hodl-waves', '/v1/valuation/dormancy'] },
  { reason: 'sql_query answers it from address summaries and labels.', sql: ['addresses', 'labels'], routes: [
    '/v1/addresses/rich-list', '/v1/labels', '/v1/labels/:address',
  ] },
  { reason: 'sql_query answers it from reorg records.', sql: ['reorgs', 'orphaned_blocks'], routes: ['/v1/uncles', '/v1/uncles/forks', '/v1/uncles/:hash'] },

  { reason: 'A tool already covers it.', tool: 'crosschain_analytics', routes: [
    '/v1/crosschain/stats', '/v1/crosschain/db-stats', '/v1/crosschain/inflows', '/v1/crosschain/outflows',
  ] },
  { reason: 'A tool already covers it.', tool: 'crosschain_swaps', routes: ['/v1/crosschain/history', '/v1/crosschain/addresses/:address'] },
  { reason: 'A tool already covers it; this is the plain-number legacy format.', tool: 'network_supply', routes: ['/v1/network/circulating-supply'] },
  { reason: 'A tool already covers current values; this is the block-by-block history behind a chart.', tool: 'network_accounting', routes: ['/v1/network/accounting/history'] },
  { reason: 'A tool already covers it, including orphaned blocks.', tool: 'block', routes: ['/v1/blocks/:hashOrHeight/archive'] },
  { reason: 'A tool already lists pending transactions.', tool: 'mempool', routes: ['/v1/mempool/:txid'] },

  { reason: 'For software that builds, parses or looks up transactions, not for answering questions.', routes: [
    '/v1/transactions/:txid/raw', '/v1/transactions/:txid/verbose', '/v1/addresses/:address/utxos',
    '/v1/network/blockchain-info', '/v1/search/prefix', '/v1/search/anchors/:root', '/v1/hub/queue/:txid',
  ] },
  { reason: 'Heuristic privacy signals. They need the method and limits shown on their page.', routes: [
    '/v1/privacy/risks', '/v1/privacy/linkage-edges', '/v1/privacy/batch-risks', '/v1/privacy/clusters', '/v1/privacy/patterns',
    '/v1/privacy/graph/:txid', '/v1/privacy/shield/:txid/batch', '/v1/privacy/common-amounts', '/v1/privacy/recommended-swap-amounts',
    '/v1/privacy/fee-lanes', '/v1/privacy/wallet-fingerprints', '/v1/privacy/anonymity-set', '/v1/privacy/shielding-distribution',
    '/v1/privacy/blend-check', '/v1/privacy/blend-check/split', '/v1/transactions/:txid/linkability', '/v1/addresses/:address/graph',
  ] },
  { reason: 'Node, server and indexer monitoring for operators.', routes: [
    '/v1/network/stats', '/v1/network/health', '/v1/network/peers', '/v1/network/protocol-stats', '/v1/network/topology',
    '/v1/network/nodes', '/v1/network/nodes/stats', '/v1/network/nodes/history', '/v1/network/nodes/list', '/v1/network/nodes/health-score',
    '/v1/network/nodes/reliability', '/v1/network/nodes/upgrade-readiness', '/v1/network/nodes/concentration',
    '/v1/network/attestations', '/v1/network/attestations/:id', '/v1/network/wallet-servers', '/v1/network/chain-size-history',
    '/v1/uncles/nodes', '/v1/crosschain/status',
  ] },
  { reason: 'Market data and valuation models. The tools cover chain data.', routes: [
    '/v1/network/price', '/v1/network/price/at', '/v1/valuation/search-interest', '/v1/valuation/snapshot', '/v1/valuation/history',
  ] },
  { reason: 'Reads token contracts on other chains. The tools cover Zcash.', routes: ['/v1/crosschain/wrapped-zec/supply'] },
  { reason: 'Built for one page, which explains its method and coverage.', routes: [
    '/v1/migration/overview', '/v1/migration/cohorts', '/v1/migration/denominations', '/v1/migration/activity', '/v1/migration/summary',
    '/v1/migration/scatter', '/v1/migration/scatter/compact', '/v1/migration/tiers', '/v1/shielded-pools/sources', '/v1/shielded-pools/turnstile',
    '/v1/pulse', '/v1/pulse/summary', '/v1/analytics/usage-clock', '/v1/network/supply/transparent-breakdown', '/v1/transparent/exposed',
    '/v1/mining/metrics', '/v1/mining/hashrate-history', '/v1/mining/difficulty-stability', '/v1/mining/orphan-rates', '/v1/mining/orphan-rates/daily',
    '/v1/mining/rewards', '/v1/mining/miner-behavior', '/v1/mining/zodl-leaderboard', '/v1/mining/polls/nu7-1', '/v1/mining/polls/sapling-pause', '/v1/uncles/observed',
  ] },
  { reason: 'Crosslink feature network only.', routes: [
    '/v1/crosslink', '/v1/crosslink/finalizers', '/v1/crosslink/finalizers/:pubkey', '/v1/crosslink/finalizers/:pubkey/participation',
    '/v1/crosslink/participation', '/v1/crosslink/bft-chain', '/v1/crosslink/bft-tip', '/v1/crosslink/bootstrap-info',
    '/v1/crosslink/divergence-history', '/v1/crosslink/fork-monitor', '/v1/crosslink/block-hash/:height',
  ] },
];

// Query parameters a tool leaves out, by tool name.
/** @type {Record<string, Array<{ reason: string, sql?: string[], params: string[] }>>} */
const SKIPPED_PARAMS = {
  blocks: [{ reason: 'sql_query filters and sorts blocks.', sql: ['blocks', 'software_daily'], params: [
    'order', 'software', 'min_height', 'max_height', 'min_txs', 'max_txs', 'min_fees', 'max_fees',
    'min_size', 'max_size', 'min_interval', 'max_interval',
  ] }],
  block: [{ reason: 'The tool always returns the full block.', params: ['summary'] }],
  transactions: [{ reason: 'sql_query filters transactions by type.', sql: ['transactions', 'post_quantum_transactions'], params: ['type', 'pq_flow'] }],
  address: [{ reason: 'The tool pages with cursors.', params: ['page'] }],
  pool_history: [{ reason: 'The tool returns the route’s default unit.', params: ['format'] }],
  crosschain_analytics: [{ reason: 'The default bucket follows the period.', params: ['granularity'] }],
  crosschain_swaps: [{ reason: 'sql_query filters swaps.', sql: ['swaps'], params: [
    'from', 'to', 'chain', 'token', 'sourceAsset', 'destAsset', 'minUsd', 'maxUsd', 'status', 'referral', 'search',
  ] }],
  crosschain_venue_analytics: [{ reason: 'The default bucket follows the period.', params: ['granularity'] }],
  crosschain_venue_swaps: [{ reason: 'sql_query covers daily volume by venue, chain and token.', sql: ['swap_daily'], params: [
    'from', 'to', 'chain', 'token', 'sourceAsset', 'destAsset', 'minUsd', 'maxUsd', 'status', 'referral', 'search',
  ] }],
};

module.exports = { SKIPPED_ROUTES, SKIPPED_PARAMS };
