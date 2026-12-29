/**
 * Documentation only. Fields backed by validation.js inherit their schema in
 * parameter-schemas.js. Supply bounds here for handlers that parse queries directly.
 */
const { FLOW_POOL_IDS } = require('../../../lib/pools');

const choice = (description, values, fallback) => ({
  description, type: 'string', enum: values, ...(fallback === undefined ? {} : { default: fallback }),
});
const count = (description, fallback, maximum, minimum = 1) => ({
  description, type: 'integer', minimum, maximum, default: fallback,
});
const offset = (maximum = 50000) => count('Matching rows to skip.', 0, maximum, 0);
const flag = description => choice(description, ['1']);
const history = (fallback, description) => choice(description, ['7d', '30d', '90d', '1y', 'all'], fallback);
const mining = (fallback, description) => choice(description, ['24h', '3d', '7d', '30d', '90d', '6m', '1y', 'all'], fallback);
const balanceFormat = choice('Amount unit. Use zatoshi for exact decimal strings.', ['zec', 'zatoshi'], 'zec');
const swapPage = {
  limit: count('Swaps per page.', 50, 100),
  page: count('Page number. (page − 1) × limit cannot exceed 50,000.', 1, 50001),
};
const edges = {
  limit: { description: 'Pairs per page.' },
  offset: offset(),
  minScore: { description: 'Inclusive minimum confidence score.' },
  period: { description: 'Look back from now by destination block time.' },
  riskLevel: { description: 'Warning level of the pair.' },
  sort: { description: 'Highest confidence or newest destination first.' },
};
const bursts = {
  limit: { description: 'Withdrawal bursts per page.' },
  minScore: { description: 'Inclusive minimum confidence score.' },
  period: { description: 'Look back from now by first withdrawal time.' },
  riskLevel: { description: 'Warning level of the burst.' },
  sort: { description: 'Highest confidence or newest burst first.' },
  afterScore: { type: 'number', description: 'For score order, pass nextCursor.score with afterAmount. For recent order, pass nextCursor.time in Unix seconds.' },
  afterAmount: { type: 'number', description: 'For score order only, pass nextCursor.amount in ZEC to break score ties.' },
};
const uncles = { limit: count('Orphan blocks per page.', 50, 200), offset: offset() };
const participation = fallback => count('Most recent blocks with BFT signer data.', fallback, 5000);
const privacyPeriod = choice('Trailing time window. One year is 365 days.', ['7d', '30d', '90d', '1y'], '30d');

module.exports = {
  '/v1/signals/history': { days: { type: 'integer', default: 90, maximum: 400, description: 'Signal history in days.' } },
  '/v1/signals/performance': { horizon: { type: 'integer', default: 7, maximum: 30, description: 'Days after each signal to measure its return.' } },
  '/v1/blocks/:heightOrHash': { summary: flag('Return a canonical block summary without transactions. Omit for full detail.') },
  '/v1/network/nodes/history': { period: choice('Trailing node observation window.', ['24h', '7d', '30d', '90d'], '30d') },
  '/v1/network/nodes/list': {
    dir: choice('Sort direction.', ['asc', 'desc'], 'desc'),
    sort: choice('Node field to order by.', ['last_seen', 'client_impl', 'country_code', 'protocol_version', 'ping_ms', 'degree'], 'last_seen'),
    limit: count('Nodes per page.', 100, 500),
    offset: offset(),
  },
  '/v1/mining/metrics': {
    limit: count('Recent block points to display.', 120, 500, 20),
    window: count('Blocks in each trailing estimate.', 20, 100, 5),
  },
  '/v1/shielded-pools/history': { format: balanceFormat, period: history('1y', 'Daily balance history to include.') },
  '/v1/network/emission': { period: history('all', 'Supply history to include.') },
  '/v1/network/chain-size-history': { period: history('90d', 'Trailing chain size observations.') },
  '/v1/network/blocks/recent-summary': { limit: count('Most recent blocks to summarize.', 15, 50) },
  '/v1/crosschain/inflows': swapPage,
  '/v1/crosschain/outflows': swapPage,
  '/v1/crosschain/trends': {
    period: { description: 'Completed UTC days plus today so far (1y = 365 days), or all available history.' },
    granularity: { description: 'Group swaps by UTC day or by week starting Monday at 00:00 UTC.' },
  },
  '/v1/crosschain/history': {
    chain: { description: 'Match the source or destination chain identifier.' },
    direction: { description: 'Successful swaps into ZEC or out of ZEC.' },
    limit: { description: 'Successful swaps per page.' },
    page: swapPage.page,
  },
  '/v1/crosschain/volume-by-chain': { period: { description: 'Trailing window by successful swap creation time.' } },
  '/v1/stats/shielded-count': { detailed: choice('Include Sapling, Orchard and Ironwood counts and totals for fully and partially shielded transactions. bothPools counts Sapling and Orchard without Ironwood. ironwoodMixed counts Ironwood with Sapling, Orchard or both. Shielded mining rewards count as partially shielded.', ['true', 'false'], 'false') },
  '/v1/stats/shielded-daily': { until: { description: 'Exclusive end date at midnight UTC. Defaults to now.', type: 'string', format: 'date' } },
  '/v1/privacy/risks': edges,
  '/v1/privacy/linkage-edges': {
    ...edges,
    txid: { description: 'Transaction ID on either side of the pair.', type: 'string', pattern: '^[a-fA-F0-9]{64}$' },
  },
  '/v1/privacy/batch-risks': bursts,
  '/v1/privacy/clusters': bursts,
  '/v1/privacy/patterns': {
    limit: count('Patterns per page.', 20, 100), offset: offset(),
    riskLevel: choice('Match the warning level. Current withdrawal bursts are MEDIUM.', ['ALL', 'HIGH', 'MEDIUM'], 'ALL'),
    type: choice('Withdrawal burst type. BATCH_DESHIELD_ML is a compatibility alias.', ['BATCH_DESHIELD', 'BATCH_DESHIELD_ML']),
  },
  '/v1/privacy/common-amounts': {
    chain: { type: 'string', description: 'Source chain identifier for a mainnet swap comparison, such as btc. Omit for shielding amounts alone.' },
    limit: count('Most common shielding amounts to return.', 10, 50),
    period: choice('Trailing shielding window.', ['24h', '7d', '30d', '90d'], '7d'),
  },
  '/v1/privacy/recommended-swap-amounts': {
    chain: { description: 'Source chain identifier, matched in lowercase.' },
    token: { description: 'Source token symbol, matched in uppercase.' },
  },
  '/v1/privacy/fee-lanes': { period: privacyPeriod },
  '/v1/privacy/wallet-fingerprints': { period: privacyPeriod },
  '/v1/privacy/anonymity-set': { period: history('30d', 'Lookback for shielding and deshielding flows.') },
  '/v1/privacy/shielding-distribution': { period: history('30d', 'Lookback for shielding and deshielding amounts.') },
  '/v1/network/fee-distribution': { period: history('30d', 'Lookback for daily fee percentiles.') },
  '/v1/analytics/usage-clock': { period: choice('Activity window. Six months is 183 days.', ['30d', '90d', '6m', '1y', 'all'], '1y') },
  '/v1/quantum/moves': { limit: count('Recent Bonsai moves to return.', 20, 50) },
  '/v1/shielded-pools/flows': {
    format: choice('Amount unit. In zatoshi mode an empty side of a bucket can be numeric zero.', ['zec', 'zatoshi'], 'zec'),
    granularity: choice('UTC bucket size.', ['daily', 'hourly'], 'daily'),
    period: choice('Completed UTC days plus today so far. Today begins at midnight UTC. Not combined with from/to.', ['today', '7d', '30d', '90d', '1y', 'all'], '30d'),
    from: { type: 'string', format: 'date', description: 'First UTC day, inclusive. Required with to. At most 4000 days; hourly granularity at most 8.' },
    to: { type: 'string', format: 'date', description: 'Last UTC day, inclusive, no later than today. Default today when from is given.' },
    pool: { type: 'string', default: 'all', description: 'Exact flow pool name, such as sapling, orchard, ironwood or mixed. Use all to combine pools.' },
  },
  '/v1/shielded-pools/turnstile': { since: { type: 'string', format: 'date', default: '2020-01-01', description: 'First deshielding cohort date, inclusive.' } },
  '/v1/mining/pool-distribution': { period: mining('7d', 'Trailing window by block timestamp. Six months is 180 days.') },
  '/v1/mining/pool-ranking': { period: mining('7d', 'Trailing window by block timestamp. Six months is 180 days.') },
  '/v1/mining/rewards': { period: mining('7d', 'Trailing window by block timestamp. Six months is 180 days.') },
  '/v1/mining/miner-behavior': { period: mining('30d', 'Completed UTC reward days. Six months is 180 days.') },
  '/v1/mining/zodl-leaderboard': { period: mining('90d', 'Reward date lookback. Six months is 180 days.') },
  '/v1/migration/activity': { granularity: choice('Hourly buckets cover 14 days and daily buckets cover 180 days.', ['hour', 'day'], 'day') },
  '/v1/migration/scatter/compact': {
    manifest: flag('Return chunk metadata instead of points.'),
    chunkStart: { type: 'integer', minimum: 0, multipleOf: 10000, description: 'First height of a finalized 10,000-block chunk.' },
    afterHeight: { type: 'integer', minimum: 0, description: 'Return points strictly above this height. Overrides range.' },
    afterHash: { type: 'string', pattern: '^[a-fA-F0-9]{64}$', description: 'Block hash at afterHeight to detect a changed chain.' },
    range: choice('Trailing window when no chunk or height is supplied.', ['7d', '30d', 'all'], '7d'),
  },
  '/v1/pulse': {
    days: count('Days back to the earliest included date.', 30, 365),
    limit: count('Events per page.', 50, 200), offset: offset(),
    metric: { type: 'string', description: 'Exact metric name from an event. Omit for all metrics.' },
    severity: choice('Event severity. Omit for all levels.', ['extreme', 'strong', 'mild']),
  },
  '/v1/transparent/exposed': {
    cursor: { description: 'Requires sort=address. Pass next_cursor from the previous page to start strictly after its last address and ignore offset.' },
    limit: { description: 'Exposed addresses per page.' }, offset: offset(100000),
    min_balance: { description: 'Return balances strictly above this many zatoshis.' },
    sort: { description: 'Sort by descending balance (default) or use sort=address for ascending address order from the first page. Continue with cursor.' },
  },
  '/v1/addresses/rich-list': { limit: count('Addresses per page.', 100, 500), offset: offset(100000) },
  '/v1/addresses/:address': {
    cursor: { description: 'History cursor for the requested page. Keep the same address and limit.' },
    limit: { description: 'Transactions per history page.' },
    page: { description: 'History page number, newest first. Use a cursor beyond 100,000 rows from either end.' },
  },
  '/v1/crosslink/finalizers': { active: choice('Set false to include inactive finalizers.', ['true', 'false'], 'true') },
  '/v1/crosslink/finalizers/:pubkey/participation': { window: participation(1000) },
  '/v1/crosslink/participation': { window: participation(500) },
  '/v1/crosslink/bft-chain': { limit: count('Recent BFT blocks to return.', 30, 200) },
  '/v1/crosslink/divergence-history': { limit: count('Recent divergence records to return.', 50, 200) },
  '/v1/uncles': uncles,
  '/v1/uncles/observed': uncles,
  '/v1/uncles/forks': { limit: count('Forks per page.', 20, 100), offset: offset() },
  '/v1/transactions': {
    type: choice('Transaction class. Transparent excludes coinbase and Bonsai.', ['all', 'shielded', 'transparent', 'coinbase', 'bonsai'], 'all'),
    pq_flow: choice('Only with type=bonsai. Filter by Bonsai direction or a nonzero shielded pool balance change.', ['into', 'out', 'within', 'shielded']),
  },
  '/v1/transactions/shielded': {
    flow_type: choice('Choose a public pool flow or fully shielded transactions.', ['all', 'shield', 'deshield', 'fully_shielded'], 'all'),
    min_zec: { type: 'number', minimum: 0, default: 0, description: 'Inclusive minimum in ZEC, rounded to zatoshis. Filters the fee for flow_type=fully_shielded and the amount for shielding or deshielding. A positive minimum in the all view excludes fully shielded rows.' },
    pool: choice('Filter by pool. Mixed applies to public flows only. A specific pool in the all view excludes fully shielded rows.', ['all', ...FLOW_POOL_IDS, 'mixed'], 'all'),
    pq: flag('Require a Bonsai input or output. Fully shielded transactions cannot match.'),
  },
  '/v1/transactions/shielded-summary': {
    limit: { description: 'Transactions per page.' }, offset: offset(100000),
    min_actions: { description: 'Minimum for any one of Orchard actions, Sapling spends or Sapling outputs. Ironwood actions do not count.' },
    pool: { description: 'Require activity in this pool. Omit for any listed pool.' },
    type: { description: 'Fully shielded has no transparent inputs or outputs. Partial has at least one.' },
    skip_count: { description: 'Skip the total count. Also skipped automatically on the first page with limit up to 10.' },
  },
  '/v1/transactions/:txid/linkability': {
    limit: { description: 'Maximum linked transactions.' },
    tolerance: { description: 'Accepted in ZEC. Currently has no effect on matches.' },
  },
};
