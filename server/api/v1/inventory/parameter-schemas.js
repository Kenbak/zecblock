/** Query constraints shared with the middleware that actually validates each source route. */
const queryDescriptions = require('./query-descriptions');
const { z } = require('zod');
const { schemas } = require('../../validation');
const { POOL_IDS } = require('../../../lib/pools');
const routeSchemas = {
  '/v1/addresses/:address': 'addressById',
  '/v1/transactions/shielded-summary': 'shieldedTxs',
  '/v1/crosschain/trends': 'crosschainTrends',
  '/v1/crosschain/history': 'crosschainHistory',
  '/v1/crosschain/volume-by-chain': 'volumeByChain',
  '/v1/privacy/recommended-swap-amounts': 'recommendedAmounts',
  '/v1/privacy/risks': 'privacyRisks',
  '/v1/privacy/linkage-edges': 'privacyLinkageEdges',
  '/v1/privacy/batch-risks': 'privacyBatchRisks',
  '/v1/privacy/clusters': 'privacyBatchRisks',
  '/v1/transactions/:txid/linkability': 'txLinkability',
  '/v1/transparent/exposed': 'exposedAddresses',
};
const softwareFilters = {
  software: {type:'string',enum:['all','zebra','zakura','other','unknown','conflicting','missing'],default:'all',description:'Self-reported coinbase marker; unknown means unmarked, other means zcashd, missing means unavailable coinbase data.'},
  pool: {type:'string',enum:['all',...require('../../lib/mining-software').pools,'unattributed'],default:'all',description:'Mining pool that found the block, by exact pool name (for example F2Pool, Foundry USA or ViaBTC), attributed from coinbase tags and known payout addresses; unattributed lists blocks with no known pool. Independent of software markers. Each block includes miner_pool.'},
  order: {type:'string',enum:['newest','oldest','interval_asc','interval_desc','size_asc','size_desc','fees_asc','fees_desc','txs_asc','txs_desc'],default:'newest',description:'Sort the complete filtered dataset by height, parent interval, indexed size, fees or transaction count. Metric ties use height; unavailable values sort last. Cursor remains bound to every filter and order.'},
  from: {type:'string',format:'date',description:'Inclusive UTC date, YYYY-MM-DD. Mining software history requires period=custom.'},
  to: {type:'string',format:'date',description:'Inclusive UTC end date, YYYY-MM-DD. Mining software history requires period=custom.'},
  min_height: {type:'integer',minimum:0,maximum:2147483647,description:'Inclusive minimum canonical block height.'},
  max_height: {type:'integer',minimum:0,maximum:2147483647,description:'Inclusive maximum canonical block height.'},
  min_interval: {type:'integer',minimum:0,maximum:2147483647,description:'Inclusive minimum difference from the canonical parent timestamp in seconds.'},
  max_interval: {type:'integer',minimum:0,maximum:2147483647,description:'Inclusive maximum difference from the canonical parent timestamp in seconds.'},
  min_size: {type:'integer',minimum:0,maximum:2147483647,description:'Inclusive minimum indexed block size in bytes.'},
  max_size: {type:'integer',minimum:0,maximum:2147483647,description:'Inclusive maximum indexed block size in bytes.'},
  min_txs: {type:'integer',minimum:0,maximum:2147483647,description:'Inclusive minimum transaction count including coinbase.'},
  max_txs: {type:'integer',minimum:0,maximum:2147483647,description:'Inclusive maximum transaction count including coinbase.'},
  min_fees: {type:'number',minimum:0,maximum:21000000,description:'Inclusive minimum total transaction fees in ZEC (up to 8 decimal places).'},
  max_fees: {type:'number',minimum:0,maximum:21000000,description:'Inclusive maximum total transaction fees in ZEC (up to 8 decimal places).'},
  period: {type:'string',enum:['7d','30d','90d','1y','all','custom','since-zebra','since-zakura'],default:'30d',description:'UTC calendar-day range. Since presets begin on the first observed marker day, not the software launch.'},
  bucket: {type:'string',enum:['auto','day','week'],default:'auto',description:'Auto selects weekly for ranges longer than 121 days. Weekly buckets start Monday; boundary weeks contain only requested days.'},
};
function getQueryConstraint(route, name) {
  if (name === 'amount' && route.startsWith('/v1/privacy/blend-check')) {
    return { required: true, schema: { type: 'number', exclusiveMinimum: 0, maximum: 21000000 }, description: 'Amount in ZEC, greater than zero and at most 21 million.' };
  }
  if (name === 'date' && route === '/v1/network/price/at') {
    return { required: true, schema: { type: 'string', format: 'date' }, description: 'UTC calendar date (YYYY-MM-DD). The response indicates when an earlier available price is used.' };
  }
  if (name === 'since' && ['/v1/stats/shielded-count', '/v1/stats/shielded-daily'].includes(route)) {
    return { required: true, schema: { type: 'string', format: 'date' }, description: 'Inclusive start date at midnight UTC (YYYY-MM-DD).' };
  }
  if (name === 'format' && route === '/v1/network/circulating-supply') {
    return { required: false, schema: { type: 'string' }, description: 'Compatibility parameter. v1 always returns JSON.' };
  }
  if (route === '/v1/sitemaps/blocks' && ['start', 'end'].includes(name)) {
    return { required: true, schema: { type: 'integer', minimum: 0 }, description: 'Inclusive ' + name + ' height of a range of up to 50,000 blocks.' };
  }
  if (['/v1/crosschain/venues/analytics','/v1/crosschain/venues/swaps'].includes(route)) {
    if (name === 'venue') return { required: true, schema: { type: 'string', enum: ['maya','thorchain'] }, description: 'Independent indexed venue dataset.' };
    return getQueryConstraint(route.replace('/venues',''), name);
  }
  if (route === '/v1/crosschain/venues') {
    const fields = {
      venue: { type: 'string', enum: ['maya', 'thorchain'], description: 'One native-ZEC venue. Required; providers have independent observation and availability states.' },
      limit: { type: 'integer', minimum: 1, maximum: 25, default: 10, description: 'Venue actions per page.' },
      cursor: { type: 'string', maxLength: 2048, pattern: '^[A-Za-z0-9_-]+$', description: 'Opaque data.nextCursor from this venue; do not construct or edit.' },
    };
    return fields[name] ? { required: name === 'venue', schema: fields[name], description: fields[name].description } : null;
  }
  if (route === '/v1/search/prefix' && name === 'q') {
    return { required: true, schema: { type: 'string', minLength: 8, maxLength: 140, examples: ['5b34c8b44d', '5b34c8b44d...ec9e77'] }, description: 'Hex prefix of 8–63 characters, or a shortened id: a prefix of at least 6 and a suffix of at least 4 hex characters joined by ... or …. Case-insensitive.' };
  }
  if (route === '/v1/shielded-pools/activity' && name === 'period') {
    return { required: false, schema: { type: 'string', enum: ['7d', '30d', '90d', '1y'], default: '30d' }, description: 'Trailing complete UTC calendar days, excluding today. One year means 365 days. Not combined with from/to.' };
  }
  if (route === '/v1/shielded-pools/activity' && (name === 'from' || name === 'to')) {
    return { required: false, schema: { type: 'string', format: 'date' }, description: name === 'to' ? 'Last UTC day, inclusive, no later than yesterday. Default yesterday when from is given.' : 'First UTC day, inclusive. Required with to. At most 366 days.' };
  }
  if (route === '/v1/crosschain/shielding' && name === 'period') {
    return { required: false, schema: { type: 'string', enum: ['30d', '90d', '1y', 'all'], default: '90d' }, description: 'Trailing UTC days by swap creation time, starting at the start of the UTC day; all covers every classified swap. Recent held ZEC may still be shielded later.' };
  }
  if (['/v1/crosschain/analytics','/v1/crosschain/swaps'].includes(route)) {
    const schemas = {
      period: {type:'string',enum:['24h','7d','30d','90d','1y','all'],default:'30d',description:'Trailing UTC window; all starts at the earliest indexed record. Coverage can be incomplete.'},
      granularity: {type:'string',enum:['hour','day'],description:'Defaults to hour for 24h/7d, day otherwise. Hour is only accepted for 24h/7d.'},
      direction: {type:'string',enum:['inflow','outflow','internal'],description:'Native ZEC asset acquired, exchanged or ZEC-to-ZEC. Asset direction does not prove an on-chain transfer.'},
      status: {type:'string',description:'Match the reported swap status.',enum:['SUCCESS','FAILED','REFUNDED','PROCESSING','PENDING_DEPOSIT','INCOMPLETE_DEPOSIT']},
      chain: {type:'string',description:'Match either chain identifier.',pattern:'^[a-z0-9_-]{1,32}$'}, token: {type:'string',maxLength:64,description:'Match the source or destination token symbol.'},
      sourceAsset: {type:'string',maxLength:256,description:'Exact upstream originAsset identifier.'},
      destAsset: {type:'string',maxLength:256,description:'Exact upstream destinationAsset identifier.'},
      referral: {type:'string',maxLength:256,description:'Exact upstream referral value.'},
      search: {type:'string',maxLength:200,description:'Exact deposit, recipient or sender address, or source/destination transaction hash. Values starting with 0x or 0X ignore letter case.'},
      minUsd: {type:'number',minimum:0,maximum:1e12,description:'Inclusive source-side USD minimum (up to 8 decimal places).'},
      maxUsd: {type:'number',minimum:0,maximum:1e12,description:'Inclusive source-side USD maximum (up to 8 decimal places).'},
      from: {type:'string',format:'date-time',description:'Inclusive UTC ISO timestamp, overrides the period start.'},
      to: {type:'string',format:'date-time',description:'Exclusive UTC ISO timestamp, fixes the end of the window.'},
      cursor: {type:'string',maxLength:8192,description:'Opaque data.nextCursor. Bound to filters and the original time window; do not construct or edit.'},
      limit: {type:'integer',minimum:1,maximum:100,default:25,description:'Swaps per page.'},
    };
    return schemas[name] ? {required:false,schema:schemas[name],description:schemas[name].description} : null;
  }
  if (route === '/v1/privacy/stats' && name === 'days') return { required: false, schema: { anyOf: [{type:'integer',minimum:7,maximum:1000},{type:'string',enum:['all']}], default:30 }, description:'All returns every retained daily observation without a row cap.' };
  if (route.startsWith('/v1/valuation/') && name === 'period') return { required:false, schema:{type:'string',enum:['30d','90d','180d','1y','2y','all'],default:'1y'}, description:'All returns the complete available daily history.' };

  if (route === '/v1/network/accounting/history') {
    if (name === 'period') return { required: false, schema: { type: 'string', enum: ['1d', '7d', '30d', 'all'] }, description: 'NU7-only UTC block-header periods; all means since activation. Cannot combine with limit/before. Returns aggregated buckets and exact period/since-activation totals; missing data is null.' };
    if (name === 'limit') return { required: false, schema: { type: 'integer', minimum: 1, maximum: 1000, default: 120 }, description: 'Most recent blocks per page. Omit with period.' };
    if (name === 'before') return { required: false, schema: { type: 'integer', minimum: 0, maximum: 499999999 }, description: 'Exclusive canonical block-height cursor. Omit with period.' };
  }
  if (route === '/v1/network/block-time' && name === 'period') {
    const schema = { type: 'string', enum: ['blocks', '6h', '24h', '7d'], default: '24h', description: 'Trailing block-header observation window; `blocks` returns the latest 250 canonical blocks without downsampling.' };
    return { required: false, schema, description: schema.description };
  }
  if (route === '/v1/mining/hashrate-history') {
    const schema = name === 'window'
      ? { type: 'string', enum: ['24h', '7d'], default: '24h', description: 'Full trailing work-estimation window. Independent of chart range.' }
      : name === 'period' ? { type: 'string', enum: ['7d', '30d', '90d', '1y', 'all'], default: '90d', description: 'Range of historical samples ending at UTC midnight.' } : null;
    if (schema) return { required: false, schema, description: schema.description };
  }

  if (route === '/v1/mempool/waits' && name === 'days') {
    return { required: false, schema: { type: 'integer', minimum: 7, maximum: 90, default: 7 }, description: 'Completed UTC days of block receipt, plus today so far.' };
  }
  if (route === '/v1/mining/orphan-rates/daily') {
    if (name === 'days') return { required: false, schema: { type: 'integer', minimum: 7, maximum: 90, default: 60 }, description: 'UTC days charted, ending with today so far.' };
    if (name === 'byPool') return { required: false, schema: { type: 'string', enum: ['true', 'false'], default: 'false' }, description: 'true adds pools: the same daily series per attributed pool (same attribution as /v1/mining/orphan-rates).' };
  }
  if (route === '/v1/mining/hashrate-share' && name === 'period') {
    return { required: false, schema: { type: 'string', enum: ['24h', 'today', '3d', '7d', '30d', '90d', '6m', '1y', 'all'], default: '30d' }, description: 'Most recent completed UTC days plus today so far; 24h and today mean since 00:00 UTC only; 6m is 180 days; all reads the daily history rollups.' };
  }
  if (route === '/v1/shielded-pools/sources') {
    if (name === 'pool') return { required: true, schema: { type: 'string', enum: [...POOL_IDS] }, description: 'Shielded pool.' };
    if (name === 'period') return { required: false, schema: { type: 'string', enum: ['today', '7d', '30d', '90d', '1y', 'all'], default: '30d' }, description: 'Most recent completed UTC days plus today so far; today is since 00:00 UTC. Not combined with from/to.' };
    if (name === 'from' || name === 'to') return { required: false, schema: { type: 'string', format: 'date' }, description: name === 'to' ? 'Last UTC day, inclusive. Default today when from is given.' : 'First UTC day, inclusive. Required with to. At most 4000 days.' };
    if (name === 'granularity') return { required: false, schema: { type: 'string', enum: ['day', 'week', 'month'] }, description: 'Bucket size. Default day up to 120 days, week up to 800, else month.' };
  }
  if (route === '/v1/exchange-flows/daily') {
    if (name === 'entity') return { required: false, schema: { type: 'string', enum: ['all','binance','kraken','coinbase','coinbase_prime','gemini','grayscale','kucoin','okx','bitget','gate','hyperunit'], default: 'all' }, description: 'Named entity id, or all for the sum across named entities.' };
    if (name === 'from' || name === 'to') return { required: false, schema: { type: 'string', format: 'date' }, description: name === 'to' ? 'Last UTC day, inclusive. Default today.' : 'First UTC day, inclusive. Default 89 days before to. At most 4000 days.' };
  }
  if (route === '/v1/exchange-flows/counterparties' || route === '/v1/exchange-flows/traces' || route === '/v1/exchange-flows/balances') {
    if (name === 'entity') return { required: false, schema: { type: 'string', enum: ['all','exchanges','binance','kraken','coinbase','coinbase_prime','gemini','grayscale','kucoin','okx','bitget','gate','hyperunit'], default: 'all' }, description: 'Named entity id, all for every named entity, or exchanges for every named entity except Hyperunit bridge custody.' };
    if (name === 'from' || name === 'to') return { required: false, schema: { type: 'string', format: 'date' }, description: name === 'to' ? 'Last UTC day by block time, inclusive. Default today.' : 'First UTC day by block time, inclusive. Default 29 days before to. At most 4000 days.' };
  }
  if (route === '/v1/addresses/:address/utxos') {
    if (name === 'limit') return { required: false, schema: { type: 'integer', minimum: 1, maximum: 1000, default: 100 }, description: 'Unspent outputs per page.' };
    if (name === 'cursor') return { required: false, schema: { type: 'string', maxLength: 512, pattern: '^[A-Za-z0-9_-]+$' }, description: 'Opaque pagination.nextCursor from the previous page of the same address; do not construct or edit.' };
  }
  if (route === '/v1/addresses/:address/activity') {
    if (name === 'from' || name === 'to') return { required: false, schema: { type: 'string', format: 'date' }, description: name === 'to' ? 'Last UTC day by block time, inclusive. Default: through the latest block.' : 'First UTC day by block time, inclusive. Default: from the first block.' };
  }
  if (route === '/v1/exchange-flows/events') {
    if (name === 'entity') return { required: false, schema: { type: 'string', enum: ['all','exchanges','binance','kraken','coinbase','coinbase_prime','gemini','grayscale','kucoin','okx','bitget','gate','hyperunit'], default: 'all' }, description: 'Named entity id, all for every named entity, or exchanges for every named entity except Hyperunit bridge custody.' };
    if (name === 'direction') return { required: false, schema: { type: 'string', enum: ['all', 'deposit', 'withdrawal'], default: 'all' }, description: 'Deposits into the entity, withdrawals out of it, or both.' };
    if (name === 'from' || name === 'to') return { required: false, schema: { type: 'string', format: 'date' }, description: name === 'to' ? 'Last UTC day by block time, inclusive. Default today.' : 'First UTC day by block time, inclusive. Default 29 days before to. At most 4000 days.' };
    if (name === 'minZat') return { required: false, schema: { type: 'string', pattern: '^(0|[1-9][0-9]{0,18})$', default: '1' }, description: 'Smallest amount returned, in integer zatoshis (1 ZEC = 100000000).' };
    if (name === 'sort') return { required: false, schema: { type: 'string', enum: ['time', 'amount'], default: 'time' }, description: 'time: newest block first. amount: largest first, ties newest first.' };
    if (name === 'limit') return { required: false, schema: { type: 'integer', minimum: 1, maximum: 100, default: 25 }, description: 'Events per page.' };
    if (name === 'cursor') return { required: false, schema: { type: 'string', maxLength: 512 }, description: 'Opaque nextCursor from the previous page; valid only with the same filters.' };
  }
  if(['/v1/blocks','/v1/mining/software'].includes(route) && softwareFilters[name]) return {required:false,schema:softwareFilters[name],description:softwareFilters[name].description};
  const field = schemas[routeSchemas[route]]?.query?.shape?.[name];
  const metadata = queryDescriptions[route]?.[name];
  if (!field && !metadata) return null;
  const { description, ...constraints } = metadata || {};
  const schema = field ? z.toJSONSchema(field, { io: 'output', unrepresentable: 'any' }) : {};
  delete schema.$schema;
  return { required: field ? !field.isOptional() : false, schema: { ...schema, ...constraints }, description };
}
module.exports = { getQueryConstraint };
