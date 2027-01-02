/**
 * server/api/v1/inventory/manifest.js
 *
 * SINGLE SOURCE OF TRUTH for:
 *   1. The complete inventory of legacy endpoints found in server/api/routes/**
 *      and server/signals/api.js, each classified as:
 *        - public      user-facing data/action, no auth, safe to document externally
 *        - internal    used by our own frontend/SSR/sitemap generation only,
 *                       not intended as a general external API contract
 *        - ops         operational/administrative (health, monitoring admin
 *                       mutations), not a versioned data-product surface
 *        - private     paid/gated feature with its own auth model (x402/CipherPay)
 *        - deprecated  superseded by another endpoint; still live, not carried
 *                       forward into /v1 to avoid two competing contracts
 *   2. The v1 mapping for each entry: whether/how it is exposed under /v1.
 *
 * `v1.status`:
 *   - 'adapter'  : mounted under /v1, proxies to the legacy endpoint via
 *                  lib/internal-client.js and reshapes the response into the
 *                  standard envelope. No SQL is duplicated — zero new queries.
 *   - 'stub'     : mounted under /v1, but deliberately NOT proxied. Returns a
 *                  501 "not-migrated" problem+json. Used for endpoints that
 *                  are public but not yet SAFE to blanket-proxy (unbounded
 *                  compute, no rate limiting, etc.) — see notes per entry.
 *   - 'excluded' : NOT mounted under /v1 at all. Used for internal/ops/private
 *                  endpoints out of v1's public-contract scope, and for
 *                  legacy endpoints that are superseded/duplicated by another
 *                  entry that IS adapted.
 *
 * `v1.errorCodes` lists the machine-readable `code` values an endpoint may
 * return in its problem document; any other code stays internal.
 *
 * This file intentionally has no logic beyond a couple of small pure
 * `cursorMap` closures next to the list endpoints that need them — everything
 * else is data, so server/api/test/v1/*.test.js can assert against it
 * directly and server/api/openapi/v1.yaml can be checked for drift against it.
 */

/** @typedef {{ next: (pagination: object) => object|null, prev: (pagination: object) => object|null }} CursorMap */

const { BROADCAST_ERROR_CODES } = require('../../lib/broadcast-errors');

// One largest net movement of /v1/addresses/:address/activity.
const ADDRESS_MOVEMENT = {
  type: ['object', 'null'],
  required: ['netZat', 'transactionCount', 'transactions'],
  properties: {
    netZat: { type: 'string', pattern: '^-?[0-9]+$', description: 'Paid to the address minus spent from it in that transaction, signed zatoshis.' },
    transactionCount: { type: 'integer', minimum: 1, description: 'Transactions in the range with exactly this net amount.' },
    transactions: {
      type: 'array', maxItems: 5, description: 'Newest five of them.',
      items: {
        type: 'object',
        required: ['txid', 'height', 'time'],
        properties: {
          txid: { type: 'string', pattern: '^[0-9a-f]{64}$' },
          height: { type: 'integer' },
          time: { type: 'integer', description: 'Block time, Unix seconds.' },
        },
      },
    },
  },
};

const MANIFEST = [
  { method: 'GET', legacyPath: '/api/network/accounting/history', file: 'server/api/routes/network-readiness.js', classification: 'public', domain: 'network', auth: 'none', description: 'Canonical block fee allocations, shielded activity and sampled NSM/supply history.', v1: { path: '/v1/network/accounting/history', status: 'adapter', shape: 'passthrough', notes: 'All Zat amounts are exact decimal strings or null. Bounded to 120 blocks by default, at most 1000; before is an exclusive height cursor. Fee removal is floor(aggregate block fees * 3 / 5) per active block, never rounded after aggregation. Reserves, supply and pools use retained hash-matched node observations; missed/pre-collection tips remain null. Actual miner receipts use indexed coinbase creation minus authoritative founders/funding allocations, preferring the independent hash/height/network-matched block_subsidy_allocations cache (migration 036), with validated retained subsidy observations as fallback. Historical allocation retrieval never fabricates NSM, pool or supply samples. receiptBlocks counts known actual receipts in each period point, totals, selected totals and legacy coverage; one missing receipt keeps its bucket sum null. NSM net change requires consecutive observations and is neither gross removals nor reissuance. Orphan observations are retained but excluded by a canonical height/hash join. Reissuance remains unavailable. Requires database migration 027 and the accounting observer. Optional period=1d|7d|30d|all selects NU7-only UTC block-header aggregation instead of block pagination; all means since activation. Returns at most approximately 241 time buckets, exact selected-period and since-activation fee totals (per-block rounding first), cumulative minimum removal, and net reserve growth from the preactivation hash-matched sample. Cannot combine period with limit/before. Missing fee/indexed ranges make affected totals and cumulative values null. Period nsmBalanceZat is the last recorded non-null canonical observation within its selected UTC bucket, not a bucket-end balance. nsmSampleHeight, nsmSampleHash and nsmSampleTimestamp identify that exact recorded block; the timestamp is epoch seconds from its block header, not collection time. All sample fields and balance remain null when the bucket has missing canonical blocks or no recorded NSM sample; no earlier out-of-period sample is carried forward. The latest-block reserve and preactivation-baseline reserve-growth requirements remain strict. Reserve growth is not cumulative fees. Period snapshots are fresh for 30 seconds and may be served for up to 120 seconds during background refresh. Canonical anchors are checked on every read. nodeHeight is the node height at observedAt.' } },
  { method: 'POST', legacyPath: null, file: 'server/api/v1/routes/ask.js', classification: 'public', domain: 'ask', auth: 'none', description: 'Ask about a page or public data. Send turnScope back for follow-ups. When streaming, progress messages precede the final result or problem.', v1: { path: '/v1/ask/chat', status: 'native', nativeKey: 'ask', shape: 'passthrough' } },
  { method: 'POST', legacyPath: null, file: 'server/api/v1/routes/ask.js', classification: 'public', domain: 'ask', auth: 'none', description: 'Explain an analysis using public observations that match its evidence fingerprint.', v1: { path: '/v1/ask/explain', status: 'native', nativeKey: 'ask', shape: 'passthrough' } },
  {method:'POST',legacyPath:null,file:'server/api/v1/routes/ask.js',classification:'public',domain:'ask',auth:'none',description:'Draft a read-only query over public datasets. Set execute=true to run the validated query when research is available.',v1:{path:'/v1/ask/research/plan',status:'native',nativeKey:'ask',shape:'passthrough'}},
  {method:'POST',legacyPath:null,file:'server/api/v1/routes/ask.js',classification:'public',domain:'ask',auth:'none',description:'Run a validated read-only query over public datasets when research is available. Results are limited to 200 rows and 256 KiB.',v1:{path:'/v1/ask/research/query',status:'native',nativeKey:'ask',shape:'passthrough'}},
  { method: 'GET', legacyPath: null, file: 'server/api/v1/routes/ask.js', classification: 'public', domain: 'ask', auth: 'none', description: 'Check whether guided answers, AI and research are available.', v1: { path: '/v1/ask', status: 'native', nativeKey: 'ask', shape: 'passthrough' } },
  { method: 'POST', legacyPath: null, file: 'server/api/v1/routes/ask.js', classification: 'public', domain: 'ask', auth: 'none', description: 'Select a pool, swap, transaction activity or Pulse analysis from a question and its context.', v1: { path: '/v1/ask', status: 'native', nativeKey: 'ask', shape: 'passthrough' } },
  { method: 'GET', legacyPath: '/api/network/attestations', file: 'server/api/routes/attestations.js', classification: 'public', domain: 'network', auth: 'none', description: 'Curated Zero Indexer endpoints with periodic enclave, TLS binding and release observations. Per-observation freshness and release status remain separate.', v1: { path: '/v1/network/attestations', status: 'adapter', shape: 'passthrough' } },
  { method: 'GET', legacyPath: '/api/network/attestations/:id', file: 'server/api/routes/attestations.js', classification: 'public', domain: 'network', auth: 'none', description: 'One registered Zero Indexer endpoint and its latest observation. Unknown registry IDs return 404.', v1: { path: '/v1/network/attestations/:id', status: 'adapter', shape: 'passthrough' } },
  { method: 'GET', legacyPath: '/api/network/wallet-servers', file: 'server/api/routes/wallet-servers.js', classification: 'public', domain: 'network', auth: 'none', description: 'Registered public wallet servers with ZecBlock\'s own gRPC observations: reachability, reported tip, agreement with the canonical index, software and one response time. Mainnet only.', v1: { path: '/v1/network/wallet-servers', status: 'adapter', shape: 'passthrough', notes: 'Observations come from one ZecBlock server, refresh at most once a minute and carry checkedAt; treat one older than staleAfterSeconds as not current. tipDelta is blocks relative to reference.height and null when the index was unavailable. chain is canonical, different or unknown for the reported tip hash. responseMs is one request on an open connection from that server, not a sync benchmark.' } },
  { method: 'GET', legacyPath: '/api/grpc-status', file: 'server/api/server.js', classification: 'ops', domain: 'network', auth: 'none', description: 'Observed stream and WebSocket service status.', v1: { path: '/v1/network/grpc-status', status: 'adapter', shape: 'passthrough' } },
  { method: 'GET', legacyPath: '/api/names/status', file: 'server/api/v1/routes/names.js', classification: 'public', domain: 'names', auth: 'none', description: 'Name registry status and pricing.', v1: { path: '/v1/names/status', status: 'native', nativeKey: 'nameStatus' } },
  { method: 'GET', legacyPath: '/api/names', file: 'server/api/v1/routes/names.js', classification: 'public', domain: 'names', auth: 'none', description: 'Cursor-paginated registered names.', v1: { path: '/v1/names', status: 'native', nativeKey: 'names' } },
  { method: 'GET', legacyPath: '/api/name/:name/events', file: 'server/api/v1/routes/names.js', classification: 'public', domain: 'names', auth: 'none', description: 'Recent public name registry events.', v1: { path: '/v1/names/:name/events', status: 'native', nativeKey: 'nameEvents' } },
  { method: 'GET', legacyPath: '/api/name/:name', file: 'server/api/v1/routes/names.js', classification: 'public', domain: 'names', auth: 'none', description: 'Name registration or pricing when unregistered.', v1: { path: '/v1/names/:name', status: 'native', nativeKey: 'name' } },
  // ---------------------------------------------------------------------
  // system / health (blocks.js)
  // ---------------------------------------------------------------------
  {
    method: 'GET', legacyPath: '/health', file: 'server/api/routes/blocks.js',
    classification: 'ops', domain: 'system', auth: 'none',
    description: 'Shallow liveness check.',
    v1: { path: '/v1/system/health', status: 'adapter', shape: 'passthrough' },
  },
  {
    method: 'GET', legacyPath: '/health/deep', file: 'server/api/routes/blocks.js',
    classification: 'ops', domain: 'system', auth: 'none',
    description: 'Uncached deep health check including DB connectivity and, when configured, historical subsidy allocation repair freshness and coverage. An unavailable, stale or unhealthy repair monitor returns HTTP 503.',
    v1: { path: '/v1/system/health/deep', status: 'adapter', shape: 'passthrough' },
  },
  {
    method: 'GET', legacyPath: '/api/info', file: 'server/api/routes/blocks.js',
    classification: 'public', domain: 'network', auth: 'none',
    description: 'Current indexed chain height.',
    v1: { path: '/v1/network/info', status: 'adapter', shape: 'passthrough' },
  },
  {
    method: 'GET', legacyPath: '/api/blocks/list', file: 'server/api/routes/blocks.js',
    classification: 'public', domain: 'blocks', auth: 'none',
    description: 'Cursor-paginated block list (canonical listing endpoint). Filter by mining pool (pool=F2Pool), node software, UTC date, height, size, fees, transaction count or parent interval. Each block includes miner_pool.',
    v1: {
      path: '/v1/blocks', status: 'adapter', shape: 'list',
      listKey: 'blocks', paginationKey: 'pagination',
      cursorMap: {
        next: (p) => (p?.hasNext ? { cursor: p.nextCursor, direction: 'next' } : null),
        prev: (p) => (p?.hasPrev ? { cursor: p.prevCursor, direction: 'prev' } : null),
      },
      zatoshiFields: ['total_fees'],
      zatoshiConfidence: 'verified',
      notes: 'total_fees is a raw zatoshi BIGINT column, not pre-divided by the legacy handler.',
    },
  },
  {
    method: 'GET', legacyPath: '/api/blocks', file: 'server/api/routes/blocks.js',
    classification: 'deprecated', domain: 'blocks', auth: 'none',
    description: 'Offset-paginated recent blocks; superseded by /api/blocks/list cursor pagination.',
    v1: { status: 'excluded', notes: 'Covered by /v1/blocks (cursor pagination is the v1 standard, see lib/cursor.js). Not carried forward to avoid two competing list contracts.' },
  },
  {
    method: 'GET', legacyPath: '/api/block/:heightOrHash', file: 'server/api/routes/blocks.js',
    classification: 'public', domain: 'blocks', auth: 'none',
    description: 'Block detail by height or hash.',
    v1: { path: '/v1/blocks/:heightOrHash', status: 'adapter', shape: 'passthrough', zatoshiFields: ['total_fees'], zatoshiConfidence: 'verified' },
  },
  {
    method: 'GET', legacyPath: '/api/search/anchor/:root', file: 'server/api/routes/blocks.js',
    classification: 'public', domain: 'search', auth: 'none',
    description: 'Look up blocks containing a given Sapling, Orchard or Ironwood anchor root. Returns up to 10 blocks per chain, newest first.',
    v1: { path: '/v1/search/anchors/:root', status: 'adapter', shape: 'passthrough' },
  },
  {
    method: 'GET', legacyPath: '/api/search/prefix', file: 'server/api/routes/blocks.js',
    classification: 'public', domain: 'search', auth: 'none',
    description: 'Resolve a shortened transaction id or block hash to complete identifiers.',
    v1: { path: '/v1/search/prefix', status: 'adapter', shape: 'passthrough', notes: 'q is a hex prefix of 8–63 characters, or a displayed shortened id (prefix of at least 6 and suffix of at least 4 hex characters joined by ... or …). Returns at most 5 indexed transactions and 5 canonical blocks ordered by identifier; truncated is true when more matches exist. Mempool transactions and orphaned blocks are not searched. Empty results are cached for at most 5 seconds.' },
  },
  {
    method: 'GET', legacyPath: '/api/block-archive/:hashOrHeight', file: 'server/api/routes/blocks.js',
    classification: 'public', domain: 'blocks', auth: 'none',
    description: 'Orphaned/non-canonical block archive lookup.',
    v1: { path: '/v1/blocks/:hashOrHeight/archive', status: 'adapter', shape: 'passthrough' },
  },

  // ---------------------------------------------------------------------
  // network.js
  // ---------------------------------------------------------------------
  { method: 'GET', legacyPath: '/api/network/block-time', file: 'server/api/routes/network-readiness.js', classification: 'public', domain: 'network', auth: 'none', description: 'Observed block intervals and rolling averages with node-announced target spacing.', v1: { path: '/v1/network/block-time', status: 'adapter', shape: 'passthrough' } },
  { method: 'GET', legacyPath: '/api/network/block-speed', file: 'server/api/routes/network-readiness.js', classification: 'public', domain: 'network', auth: 'none', description: 'Daily block-interval history and seven-day summaries from canonical block headers, split at node-announced NU7 activation.', v1: { path: '/v1/network/block-speed', status: 'adapter', shape: 'passthrough', notes: 'Height-bounded 30-day history; incomplete boundary days remain complete:false. The latest seven-day summary is null when scan coverage is insufficient; after activation it intentionally covers only the active era. Values use consecutive canonical block-header intervals and serving-node targets. Each summary carries distribution: interval counts in buckets of <0.25, 0.25-1, 1-2, 2-4 and >=4 times its target spacing (null without a target).' } },
  { method: 'GET', legacyPath: '/api/network/accounting', file: 'server/api/routes/network-readiness.js', classification: 'public', domain: 'network', auth: 'none', description: 'Latest canonical block fees, miner receipts and separate authoritative NSM reserve balance.', v1: { path: '/v1/network/accounting', status: 'adapter', shape: 'passthrough', zatoshiFields: ['circulatingSupplyZat', 'nsmBalanceZat', 'block.feesPaidZat', 'block.feesToNsmZat', 'block.minerFeeAllocationZat', 'block.minerSubsidyZat', 'block.minerReceiptsZat', 'block.reissuanceZat'], notes: 'Reserve is a signed decimal-string zatoshi counter from getblockchaininfo, separate from circulating supply. Block fees and coinbase receipts come from complete indexed transactions after matching the node canonical hash. feesToNsmZat is the consensus minimum, floor(60% of aggregate block fees), not total observed removals. minerFeeAllocationZat is the maximum fee allocation before optional underclaim. Receipts subtract compulsory founders and funding payouts from transparent plus net shielded coinbase creation. Missing fields are null. Reissuance stays null because this RPC release exposes no separate authoritative amount. Node reserve and indexed block have separate heights.' } },
  { method: 'GET', legacyPath: '/api/network/stats', file: 'server/api/routes/network.js', classification: 'public', domain: 'network', auth: 'none', description: 'Aggregate network statistics. Headline hashrate uses canonical target work over the full trailing 24 hours; mining.hashrateEstimate supplies shared 24h/7d windows and as-of timestamps. Unavailable rates are null.', v1: { path: '/v1/network/stats', status: 'adapter', shape: 'passthrough' } },
  { method: 'GET', legacyPath: '/api/network/fees', file: 'server/api/routes/network.js', classification: 'public', domain: 'network', auth: 'none', description: 'Fee estimates.', v1: { path: '/v1/network/fees', status: 'adapter', shape: 'passthrough', description: 'ZIP-317 wallet estimates in ZEC for 2, 3 and 5 logical actions at the indexed tip. At mainnet block 3,590,000 ZIP 2009 lowered zip317.marginalFee from 5,000 to 1,000 zatoshis per action. With two grace actions, p2pkhStandardFee fell from 10,000 to 2,000 zatoshis. The resulting low, standard and high estimates are 0.00002, 0.00003 and 0.00005 ZEC. Zakura v1.11 node policy uses 400 zatoshis per action. An unavailable mainnet tip returns 503.' } },
  { method: 'GET', legacyPath: '/api/network/health', file: 'server/api/routes/network.js', classification: 'public', domain: 'network', auth: 'none', description: 'Zebra node health snapshot.', v1: { path: '/v1/network/health', status: 'adapter', shape: 'passthrough' } },
  { method: 'GET', legacyPath: '/api/network/peers', file: 'server/api/routes/network.js', classification: 'public', domain: 'network', auth: 'none', description: 'Known peer list.', v1: { path: '/v1/network/peers', status: 'adapter', shape: 'passthrough' } },
  { method: 'GET', legacyPath: '/api/supply/transparent-breakdown', file: 'server/api/routes/network.js', classification: 'public', domain: 'network', auth: 'none', description: 'Transparent supply breakdown.', v1: { path: '/v1/network/supply/transparent-breakdown', status: 'adapter', shape: 'passthrough' } },
  { method: 'GET', legacyPath: '/api/supply', file: 'server/api/routes/network.js', classification: 'public', domain: 'network', auth: 'none', description: 'Total/circulating supply.', v1: { path: '/v1/network/supply', status: 'adapter', shape: 'passthrough' } },
  { method: 'GET', legacyPath: '/api/blockchain-info', file: 'server/api/routes/network.js', classification: 'public', domain: 'network', auth: 'none', description: 'Chain state from our node: tip, consensus branch ID, network upgrades and pool balances.', v1: { path: '/v1/network/blockchain-info', status: 'adapter', shape: 'passthrough', description: 'The node getblockchaininfo result. consensus.nextblock is the consensus branch ID (hex) for the next block, which a wallet needs to sign a transaction; consensus.chaintip is the one at the current tip. upgrades lists every network upgrade by branch ID with its activation height.' } },
  { method: 'GET', legacyPath: '/api/circulating-supply', file: 'server/api/routes/network.js', classification: 'public', domain: 'network', auth: 'none', description: 'Circulating supply, plain-number legacy format.', v1: { path: '/v1/network/circulating-supply', status: 'adapter', shape: 'passthrough' } },
  { method: 'GET', legacyPath: '/api/network/nodes', file: 'server/api/routes/network.js', classification: 'public', domain: 'network', auth: 'none', description: 'Ziggurat crawler node census.', v1: { path: '/v1/network/nodes', status: 'adapter', shape: 'passthrough' } },
  { method: 'GET', legacyPath: '/api/network/nodes/stats', file: 'server/api/routes/network.js', classification: 'public', domain: 'network', auth: 'none', description: 'Node census summary stats.', v1: { path: '/v1/network/nodes/stats', status: 'adapter', shape: 'passthrough', description: 'For active crawler-qualified nodes with positive ping_ms, stats.medianPingMs and stats.avgPingMs give the median and mean in milliseconds rounded to one decimal. stats.pingMeasuredNodes counts those nodes. Both timings are null when the count is zero. In census v3, torNodes is an integer only when torClassificationAvailable is true; otherwise it is null. Classification requires a valid nonempty Tor exit list and a matching committed census snapshot no older than 600 seconds. torClassificationCheckedAt is an ISO timestamp or null. Missing, failed, stale or mismatched classification is unavailable, never a measured zero. This count covers known exit IPs and hidden-service destinations, not all Tor users. Crawl-mode responses use Cache-Control: no-store; other census aggregates retain their internal cache.' } },
  { method: 'GET', legacyPath: '/api/network/node-history', file: 'server/api/routes/network.js', classification: 'public', domain: 'network', auth: 'none', description: 'Historical node count series.', v1: { path: '/v1/network/nodes/history', status: 'adapter', shape: 'passthrough', description: 'In census v3, each sample exposes nullable torNodes and torClassificationAvailable. A Tor count is returned only for the exact snapshot with a fresh matching classification status; older samples have no persisted availability evidence and return null rather than an invented historical zero. Crawl-mode responses use Cache-Control: no-store.' } },
  { method: 'GET', legacyPath: '/api/price', file: 'server/api/routes/network.js', classification: 'public', domain: 'network', auth: 'none', description: 'Current ZEC price in USD, with its source and update time.', v1: { path: '/v1/network/price', status: 'adapter', shape: 'passthrough' } },
  { method: 'GET', legacyPath: '/api/price/at', file: 'server/api/routes/network.js', classification: 'public', domain: 'network', auth: 'none', description: 'Historical ZEC price at a timestamp.', v1: { path: '/v1/network/price/at', status: 'adapter', shape: 'passthrough' } },
  { method: 'GET', legacyPath: '/api/network/protocol-stats', file: 'server/api/routes/network.js', classification: 'public', domain: 'network', auth: 'none', description: 'Protocol version adoption stats.', v1: { path: '/v1/network/protocol-stats', status: 'adapter', shape: 'passthrough' } },
  { method: 'GET', legacyPath: '/api/network/topology', file: 'server/api/routes/network.js', classification: 'public', domain: 'network', auth: 'none', description: 'Observed address-advertisement graph. In mainnet crawl mode, directed links require fresh same-session Zcash checkpoint proof from the advertiser; advertised targets are not independently verified active nodes. Synthetic IDs omit endpoints. Missing or stale provenance returns topologyAvailable=false; supported empty snapshots return true with no links. observedAt records the collector snapshot and expiresAt bounds its display; truncated marks bounded partial output. Degree counts incident advertisements, while centrality and connectivity scores remain unavailable.', v1: { path: '/v1/network/topology', status: 'adapter', shape: 'passthrough' } },
  { method: 'GET', legacyPath: '/api/network/nodes/list', file: 'server/api/routes/network.js', classification: 'public', domain: 'network', auth: 'none', description: 'Paged node list.', v1: { path: '/v1/network/nodes/list', status: 'adapter', shape: 'passthrough' } },
  { method: 'GET', legacyPath: '/api/network/nodes/health-score', file: 'server/api/routes/network.js', classification: 'public', domain: 'network', auth: 'none', description: 'Per-node health scoring.', v1: { path: '/v1/network/nodes/health-score', status: 'adapter', shape: 'passthrough' } },
  { method: 'GET', legacyPath: '/api/network/nodes/reliability', file: 'server/api/routes/network.js', classification: 'public', domain: 'network', auth: 'none', description: 'Node reliability metrics.', v1: { path: '/v1/network/nodes/reliability', status: 'adapter', shape: 'passthrough' } },
  { method: 'GET', legacyPath: '/api/network/nodes/upgrade-readiness', file: 'server/api/routes/network.js', classification: 'public', domain: 'network', auth: 'none', description: 'NU upgrade readiness by node.', v1: { path: '/v1/network/nodes/upgrade-readiness', status: 'adapter', shape: 'passthrough', notes: 'readinessPct is the share of active census nodes advertising latestProtocol or newer. referenceUpgrade names the upgrade that protocol follows: NU8 uses peer protocol 170210 on mainnet and 170200 on testnet (Zakura v1.10.0); NU7 used 170190 and 170180; Crosslink keeps NU6.3 (170160). Protocol versions are self-reported and do not prove a node carries the activation height.' } },
  { method: 'GET', legacyPath: '/api/network/nodes/concentration', file: 'server/api/routes/network.js', classification: 'public', domain: 'network', auth: 'none', description: 'Node/ASN/geography concentration metrics.', v1: { path: '/v1/network/nodes/concentration', status: 'adapter', shape: 'passthrough' } },

  // ---------------------------------------------------------------------
  // network-analytics.js
  // ---------------------------------------------------------------------
  { method: 'GET', legacyPath: '/api/network/halving', file: 'server/api/routes/network-analytics.js', classification: 'public', domain: 'network', auth: 'none', description: 'Node-observed halving schedule with dates at consensus target spacing.', v1: { path: '/v1/network/halving', status: 'adapter', shape: 'passthrough', notes: 'Halving boundaries use the public-network consensus subsidy clock, integrating 150/75/25-second target-spacing eras from the serving node activation schedule. Unscheduled future upgrades can change the forecast. estimatedSeconds equals targetSecondsRemaining and estimatedDate is response time plus that target time; dateBasis is consensus-target-spacing. Observed block cadence is not extrapolated. eraProgress is the share of the era’s target time elapsed, not of its blocks. Unknown schedules and missing observations are unavailable. Future state-dependent rewards may be null even when the halving boundary is known. Complete estimates may be cached for 300 seconds. lockbox is the node lockboxtotal; deferredLockbox (ZIP 1015) and fdldfLockbox (ZIP 1018 Future Dev and Legal Defense Fund, mainnet from NU8) split it by getblocksubsidy lockbox stream and are null when the node does not prove the split. allocationsZat gives every allocation as exact integer zatoshis.' } },
  { method: 'GET', legacyPath: '/api/network/mining-metrics', file: 'server/api/routes/network-analytics.js', classification: 'public', domain: 'mining', auth: 'none', description: 'Mining metrics summary.', v1: { path: '/v1/mining/metrics', status: 'adapter', shape: 'passthrough', notes: 'Returns up to limit displayed points after loading window additional predecessor blocks for complete trailing windows. Window is clamped to 5–100 and limit to 20–500. Solrate uses summed difficulty × 8192 divided by the full window elapsed header time, identified by solrateMethod=difficulty-work-over-elapsed-v1; it is distinct from the target-work 24h network estimate. Equal or backwards individual timestamps do not invalidate a positive complete window. Missing heights or timestamps, invalid difficulty, incomplete history, and nonpositive total elapsed time leave solrate null. Block time is the signed mean consecutive header interval. Other metrics retain trailing averages and null for unavailable or incomplete windows, including an empty chain. Fees are ZEC (TAZ on testnet) and transaction counts include coinbase.' } },
  { method: 'GET', legacyPath: '/api/mining/orphan-rates', file: 'server/api/routes/mining.js', classification: 'public', domain: 'mining', auth: 'none', description: 'Observed orphan rates and pool breakdowns for 24h, 7d and 30d, plus before/since NU7 windows once activated.', v1: { path: '/v1/mining/orphan-rates', status: 'adapter', shape: 'passthrough', notes: 'Observed unique non-canonical blocks from indexer reorg archives and node-validated competing-block capture / (current canonical blocks + observed losses), using shared half-open UTC block-header timestamp windows and one database snapshot. External reports, explicitly invalid archives, and hashes currently canonical are excluded. Hashes are deduplicated across both sources; capture at heights not yet indexed is excluded. Method observed-block-capture-v2 adds capture startedAt, heartbeatAt, observers, healthyObservers, status, locations (public city, operator: null for ZecBlock-run observers, otherwise the partner that runs the node such as zecminingpool.com; and collecting flag per known observer; own first, then by operator and city) and unlistedObservers; these report observer availability, never network-wide completeness. Observer names, endpoints and IPs are never served. Pool labels group public payout/tag attribution; Unknown remains included. Coverage is unverified, collectionStart is null, and uptimeVerified is false: this is not a complete network-wide or true per-pool orphan rate. Rates are fractions or null when canonical history is incomplete or there are no canonical blocks; observed zero stays zero. Includes asOf and indexed tip height/hash/header timestamp. Additive race/late split (raceWindowSeconds 2): each window and pool also has raceOrphanedBlocks, lateOrphanedBlocks and raceRate = raceOrphanedBlocks / (canonicalBlocks + raceOrphanedBlocks). A captured loser is a race orphan when at least one observer received it no more than 2 seconds after that same observer received the canonical block at its height, or never received the canonical block; times are never compared across observers. Indexer reorg archives (blocks the main node adopted as its tip) are always race orphans. Other losers are late blocks: wasted mining that never competed for the tip. orphanedBlocks and rate keep their existing all-loser meaning. Additive nu7 is null until the serving node reports an NU7 height and its activation block is indexed; then it has activationHeight, activationTimestamp and before/since windows in the same shape as periods. before covers up to 30 days before the activation header time and starts no earlier than competing-block capture; if capture began after activation its rate is null with unavailableReason capture-began-after-activation. HTTP cache lifetime is 30 seconds; read failures return 503/no-store.' } },
  { method: 'GET', legacyPath: '/api/mining/orphan-rates/daily', file: 'server/api/routes/mining.js', classification: 'public', domain: 'mining', auth: 'none', description: 'Daily observed orphan rate for the last 7 to 90 UTC days, with dated coverage and NU7 events for charting.', v1: { path: '/v1/mining/orphan-rates/daily', status: 'adapter', shape: 'passthrough', notes: 'Same orphan definition and snapshot rules as /v1/mining/orphan-rates, bucketed by UTC day of the block-header timestamp. Optional days is an integer from 7 to 90 (default 60); other values return 400. Each day has date, canonicalBlocks, orphanedBlocks, raceOrphanedBlocks, lateOrphanedBlocks, rate (fraction, or null when indexed history does not cover the day or it has no canonical blocks; observed zero stays zero), raceRate (same null rule, race orphans only, see /v1/mining/orphan-rates) and partial (true for the current day); top-level raceWindowSeconds is 2. Optional byPool (true or false, default false; other values return 400) adds pools: [{ pool, days }] from the same SQL snapshot, where pool is the public label used by /v1/mining/orphan-rates (payout address, then coinbase tag, else Unknown, which is included) and days has the same fields and null rules per pool for exactly the dates of the top-level days; pools are sorted by canonical blocks in the range, descending. Without byPool the response has no pools field. events lists capture (competing-block capture began), observers (dated public changes in observer coverage) and nu7 (activation header time, only once the serving node reports an NU7 height and that block is indexed), limited to the charted range. Coverage changes mean rates before and after an observers event are not directly comparable. HTTP cache lifetime is 60 seconds; read failures return 503/no-store.' } },
  { method: 'GET', legacyPath: '/api/mining/observation-lag', file: 'server/api/routes/mining.js', classification: 'public', domain: 'mining', auth: 'none', description: 'Gap between miner header timestamps and first local-node observation, by pool, for 24h, 7d and 30d.', v1: { path: '/v1/mining/observation-lag', status: 'adapter', shape: 'passthrough', notes: 'Lag is the earliest ZecBlock receipt from its local node (block stream or 1s best-tip poll) minus the miner-provided header timestamp, in seconds. Windows use header timestamps; blocks without an observation stay in blocks but not observed. Median and p90 are null below minSample observed blocks. Negative lag means the header time is later than first observation. This is not peer-arrival or network propagation time.' } },
  { method: 'GET', legacyPath: '/api/network/hashrate-history', file: 'server/api/routes/network-analytics.js', classification: 'public', domain: 'mining', auth: 'none', description: 'Work-based hashrate in Sol/s over full trailing 24h or 7d windows, sampled at midnight UTC. Current estimates and as-of times are shared through network/stats. Missing samples return null.', v1: { path: '/v1/mining/hashrate-history', status: 'adapter', shape: 'passthrough' } },
  { method: 'GET', legacyPath: '/api/network/difficulty-stability', file: 'server/api/routes/network-analytics.js', classification: 'public', domain: 'mining', auth: 'none', description: 'Mainnet difficulty swings before and since NU7. Each block is compared with the median difficulty of the surrounding 24 hours in its own era.', v1: { path: '/v1/mining/difficulty-stability', status: 'adapter', shape: 'passthrough', notes: 'Percent deviations use canonical block difficulty and header timestamps. Blocks need 12 full hours of the same era on each side, so the latest 12 hours are not evaluated. The before window is the 14 days preceding activation; the since window is at most the latest 14 days and excludes the first 6 hours after activation while difficulty settles. available is false with a reason on non-mainnet networks, before activation, or with too little history; missingBlocks counts absent or non-positive difficulty rows in each era.' } },
  { method: 'GET', legacyPath: '/api/network/pool-history', file: 'server/api/routes/network-analytics.js', classification: 'public', domain: 'shielded-pools', auth: 'none', description: 'Daily shielded and transparent pool balances from chain state.', v1: { path: '/v1/shielded-pools/history', status: 'adapter', shape: 'passthrough' } },
  { method: 'GET', legacyPath: '/api/network/emission', file: 'server/api/routes/network-analytics.js', classification: 'public', domain: 'network', auth: 'none', description: 'Observed chain supply, scheduled daily subsidy at target spacing and a target-spacing supply projection.', v1: { path: '/v1/network/emission', status: 'adapter', shape: 'passthrough', notes: 'Supply history defaults to all available history, preserving decreases and remaining gaps. Permanent chain_supply_daily records reconstruct completed UTC header-day boundaries from canonical node getblock chain supply; the shared serving-node ancestry checkpoint is checked by height/hash on each read. The database supplies calendar/height hints; node-canonical blocks override stale indexed fork hints. Idle days retain the actual unchanged chain state. Recent chain_snapshots provide newer observations. Legacy privacy trends are a fallback when snapshots are sparse and the permanent archive is absent. circulatingZat and emissionZat are integer zatoshis; ZEC values are display conversions. Invalid or missing supply (including legacy zero sentinels) is null. supplyHistoryTable and supplyObservedAt identify the selected stored source and its latest timestamp; stored history is not live supply. The legacy dailyEmission array is signed net chain-supply change, not gross issuance; missing or nonconsecutive days have null changes. dailyEmissionEstimate is the current node block subsidy times target blocks per day (86,400 / targetSpacingSeconds), fees excluded; dailyEmissionBasis is current-subsidy-at-target-spacing, and the value is null when the subsidy or node schedule is unavailable. cadence is an informational observed average over the latest 3,456 indexed block intervals (one target day at 25 seconds) and is not used for estimates; complete windows may end up to 12 indexed blocks behind the node, cadence.lagBlocks and endHeight disclose this lag, and larger backlogs or gaps make cadence null. Optional projection starts at a height-tagged supply snapshot and adds exact scheduled subsidies using the node activation schedule; future removals and NSM reissuance are excluded. Projection dates count consensus target-spacing seconds from the node height at response time (anchorHeight); dateBasis is consensus-target-spacing. Already-mined heights between the snapshot and the anchor are dated no earlier than the snapshot. The same clock dates /v1/network/halving, so its estimatedDate matches the projection’s halving point for the same tip. Missing baseline or schedule yields null projection.' } },
  { method: 'GET', legacyPath: '/api/network/chain-size-history', file: 'server/api/routes/network-analytics.js', classification: 'public', domain: 'network', auth: 'none', description: 'Chain size growth over time.', v1: { path: '/v1/network/chain-size-history', status: 'adapter', shape: 'passthrough' } },
  { method: 'GET', legacyPath: '/api/network/blocks/recent', file: 'server/api/routes/network-analytics.js', classification: 'public', domain: 'network', auth: 'none', description: 'Lightweight recent-blocks summary. coinbaseTransparentOutput is transparent coinbase outputs in ZEC, including non-miner payouts; minerReward is a deprecated alias and is not actual miner receipts. Missing amounts are null.', v1: { path: '/v1/network/blocks/recent-summary', status: 'adapter', shape: 'passthrough' } },

  // ---------------------------------------------------------------------
  // crosschain.js + wrapped-zec.js
  { method: 'GET', legacyPath: '/api/crosschain/venues/analytics', file: 'server/api/routes/crosschain-venues.js', classification: 'public', domain: 'crosschain', auth: 'none', description: 'Indexed Maya or THORChain native-ZEC analytics: history, volume, routes, outcomes and explicit traversal coverage.', v1: { path: '/v1/crosschain/venues/analytics', status: 'adapter', shape: 'passthrough', notes: 'Requires venue=maya|thorchain and explicit reader activation. Independent additive venue tables and resumable backfill; no writes to NEAR history. Exact decimal-string amounts; USD derives from amount times provider-reported first-stream-interval asset price, with missing values counted. Retained-provider traversal is not proof of all protocol history. Venue totals are separate observations and must not be summed as a unique global total. Partial refunds are separate outcomes with no duplicate successful volume. Returns 503 when unavailable; never a successful fabricated zero.' } },
  { method: 'GET', legacyPath: '/api/crosschain/venues/swaps', file: 'server/api/routes/crosschain-venues.js', classification: 'public', domain: 'crosschain', auth: 'none', description: 'Filter and paginate indexed Maya or THORChain actions, retaining exact native legs, refund details and source identity.', v1: { path: '/v1/crosschain/venues/swaps', status: 'adapter', shape: 'passthrough', notes: 'Requires venue=maya|thorchain. data.nextCursor is bound to venue, filters and its time snapshot. Native token atomic units carry explicit decimals; ZEC amounts remain exact. Full providerRecord inputs/outputs retain affiliate and refund legs. No viewing keys, private data or unknown-as-zero conversion.' } },
  { method: 'GET', legacyPath: '/api/crosschain/venues', file: 'server/api/routes/crosschain-venues.js', classification: 'public', domain: 'crosschain', auth: 'none', description: 'Recent native-ZEC Maya or THORChain swaps with exact full transaction legs, provider observation time and cursor pagination.', v1: { path: '/v1/crosschain/venues', status: 'adapter', shape: 'passthrough', notes: 'Requires venue=maya|thorchain. Read-only Midgard observations, cached for 60 seconds with an explicitly stale fallback up to five minutes; unavailable sources return 503. data.nextCursor is opaque and venue-bound. Amounts are exact decimal strings. Each coin exposes amountBaseUnits and decimals: external Midgard assets use 8 decimals; native Maya CACAO uses 10 and native MAYA uses 4. Refund actions carry refundKind=partial|full and summarize returned source assets; all associated payout legs remain visible, without recounting successful volume. Successful streaming actions can contain partial refunds; preserve observedStatus, zecAmountBasis and every leg. This recent feed is not complete historical coverage, not a combined venue total, and is never added to indexed NEAR analytics.' } },
  // ---------------------------------------------------------------------
  { method: 'GET', legacyPath: '/api/crosschain/analytics', file: 'server/api/routes/crosschain-analytics.js', classification: 'public', domain: 'crosschain', auth: 'none', description: 'Indexed ZEC swap analytics with explicit coverage, native ZEC volumes, UTC buckets and observed lifecycle counts.', v1: { path: '/v1/crosschain/analytics', status: 'adapter', shape: 'passthrough' } },
  { method: 'GET', legacyPath: '/api/crosschain/swaps', file: 'server/api/routes/crosschain-analytics.js', classification: 'public', domain: 'crosschain', auth: 'none', description: 'Filterable swap records with exact amount strings, both transaction legs and filter-bound pagination.', v1: { path: '/v1/crosschain/swaps', status: 'adapter', shape: 'passthrough' } },
  { method: 'GET', legacyPath: '/api/crosschain/shielding', file: 'server/api/routes/crosschain-analytics.js', classification: 'public', domain: 'crosschain', auth: 'none', description: 'Shielded rate of bridged ZEC: share delivered by successful NEAR 1Click inflows that reaches a shielded pool on arrival or on its first spend, with exact zatoshi breakdown and explicit coverage of swaps lacking a usable Zcash leg.', v1: { path: '/v1/crosschain/shielding', status: 'adapter', shape: 'passthrough' } },
  {
    method: 'GET', legacyPath: '/api/crosschain/stats', file: 'server/api/routes/crosschain.js',
    classification: 'public', domain: 'crosschain', auth: 'none',
    description: 'Cross-chain swap stats for the last 24 hours. volumeChange7d is null because the seven-day change is not calculated.',
    v1: {
      path: '/v1/crosschain/stats', status: 'adapter', shape: 'passthrough',
      dataSchema: {
        type: 'object',
        required: ['volumeChange7d'],
        properties: {
          volumeChange7d: { type: ['number', 'null'], description: 'Seven-day volume change. Currently unavailable (null).' },
        },
      },
    },
  },
  { method: 'GET', legacyPath: '/api/crosschain/inflows', file: 'server/api/routes/crosschain.js', classification: 'public', domain: 'crosschain', auth: 'none', description: 'Cross-chain inflow volume.', v1: { path: '/v1/crosschain/inflows', status: 'adapter', shape: 'passthrough' } },
  { method: 'GET', legacyPath: '/api/crosschain/outflows', file: 'server/api/routes/crosschain.js', classification: 'public', domain: 'crosschain', auth: 'none', description: 'Cross-chain outflow volume.', v1: { path: '/v1/crosschain/outflows', status: 'adapter', shape: 'passthrough' } },
  { method: 'GET', legacyPath: '/api/crosschain/status', file: 'server/api/routes/crosschain.js', classification: 'public', domain: 'crosschain', auth: 'none', description: 'NEAR Intents integration configuration status.', v1: { path: '/v1/crosschain/status', status: 'adapter', shape: 'passthrough' } },
  { method: 'GET', legacyPath: '/api/crosschain/db-stats', file: 'server/api/routes/crosschain.js', classification: 'public', domain: 'crosschain', auth: 'none', description: 'Materialized-view-backed swap dashboard stats.', v1: { path: '/v1/crosschain/db-stats', status: 'adapter', shape: 'passthrough' } },
  { method: 'GET', legacyPath: '/api/crosschain/trends', file: 'server/api/routes/crosschain.js', classification: 'public', domain: 'crosschain', auth: 'none', description: 'Cross-chain swap trends over time.', v1: { path: '/v1/crosschain/trends', status: 'adapter', shape: 'passthrough' } },
  { method: 'GET', legacyPath: '/api/crosschain/history', file: 'server/api/routes/crosschain.js', classification: 'public', domain: 'crosschain', auth: 'none', description: 'Historical swap list.', v1: { path: '/v1/crosschain/history', status: 'adapter', shape: 'passthrough' } },
  { method: 'GET', legacyPath: '/api/crosschain/volume-by-chain', file: 'server/api/routes/crosschain.js', classification: 'public', domain: 'crosschain', auth: 'none', description: 'Swap volume grouped by source chain.', v1: { path: '/v1/crosschain/volume-by-chain', status: 'adapter', shape: 'passthrough' } },
  { method: 'GET', legacyPath: '/api/crosschain/address/:address', file: 'server/api/routes/crosschain.js', classification: 'public', domain: 'crosschain', auth: 'none', description: 'Cross-chain swap history for one ZEC address.', v1: { path: '/v1/crosschain/addresses/:address', status: 'adapter', shape: 'passthrough' } },
  { method: 'GET', legacyPath: '/api/crosschain/popular-pairs', file: 'server/api/routes/crosschain.js', classification: 'public', domain: 'crosschain', auth: 'none', description: 'Most popular source/dest chain pairs.', v1: { path: '/v1/crosschain/popular-pairs', status: 'adapter', shape: 'passthrough' } },
  { method: 'GET', legacyPath: '/api/crosschain/size-distribution', file: 'server/api/routes/crosschain.js', classification: 'public', domain: 'crosschain', auth: 'none', description: 'Swap size histogram.', v1: { path: '/v1/crosschain/size-distribution', status: 'adapter', shape: 'passthrough' } },
  { method: 'GET', legacyPath: '/api/wrapped-zec/supply', file: 'server/api/routes/wrapped-zec.js', classification: 'public', domain: 'crosschain', auth: 'none', description: 'Wrapped ZEC supply across chains (read-only RPC, no shared DB).', v1: { path: '/v1/crosschain/wrapped-zec/supply', status: 'adapter', shape: 'passthrough' } },

  // ---------------------------------------------------------------------
  // stats.js + privacy.js + analytics.js + blend-check.js
  // ---------------------------------------------------------------------
  { method: 'GET', legacyPath: '/api/privacy-stats', file: 'server/api/routes/stats.js', classification: 'public', domain: 'privacy', auth: 'none', description: 'Aggregate shielded-vs-transparent stats.', v1: { path: '/v1/privacy/stats', status: 'adapter', shape: 'passthrough' } },
  { method: 'GET', legacyPath: '/api/stats/shielded-count', file: 'server/api/routes/stats.js', classification: 'public', domain: 'stats', auth: 'none', description: 'Count of transactions using Sapling, Orchard or Ironwood, including mining rewards paid to shielded addresses.', v1: { path: '/v1/stats/shielded-count', status: 'adapter', shape: 'passthrough' } },
  { method: 'GET', legacyPath: '/api/stats/shielded-daily', file: 'server/api/routes/stats.js', classification: 'public', domain: 'stats', auth: 'none', description: 'Transaction counts by UTC day for Sapling, Orchard or Ironwood, including mining rewards paid to shielded addresses. Each transaction counts once.', v1: { path: '/v1/stats/shielded-daily', status: 'adapter', shape: 'passthrough' } },
  { method: 'GET', legacyPath: '/api/privacy/risks', file: 'server/api/routes/privacy.js', classification: 'public', domain: 'privacy', auth: 'none', description: 'Per-transaction privacy risk indicators.', v1: { path: '/v1/privacy/risks', status: 'adapter', shape: 'passthrough' } },
  { method: 'GET', legacyPath: '/api/privacy/linkage-edges', file: 'server/api/routes/privacy.js', classification: 'public', domain: 'privacy', auth: 'none', description: 'Precomputed address linkage edges.', v1: { path: '/v1/privacy/linkage-edges', status: 'adapter', shape: 'passthrough' } },
  { method: 'GET', legacyPath: '/api/privacy/batch-risks', file: 'server/api/routes/privacy.js', classification: 'public', domain: 'privacy', auth: 'none', description: 'Unusual bursts of equal withdrawals.', v1: { path: '/v1/privacy/batch-risks', status: 'adapter', shape: 'passthrough' } },
  { method: 'GET', legacyPath: '/api/privacy/clusters', file: 'server/api/routes/privacy.js', classification: 'public', domain: 'privacy', auth: 'none', description: 'The same withdrawal bursts, without totals.', v1: { path: '/v1/privacy/clusters', status: 'adapter', shape: 'passthrough' } },
  { method: 'GET', legacyPath: '/api/privacy/graph/:txid', file: 'server/api/routes/privacy.js', classification: 'public', domain: 'privacy', auth: 'none', description: 'Privacy linkage graph rooted at a transaction.', v1: { path: '/v1/privacy/graph/:txid', status: 'adapter', shape: 'passthrough' } },
  { method: 'GET', legacyPath: '/api/privacy/shield/:txid/batch', file: 'server/api/routes/privacy.js', classification: 'public', domain: 'privacy', auth: 'none', description: 'Batch-shield linkage for a transaction.', v1: { path: '/v1/privacy/shield/:txid/batch', status: 'adapter', shape: 'passthrough' } },
  { method: 'GET', legacyPath: '/api/privacy/patterns', file: 'server/api/routes/privacy.js', classification: 'public', domain: 'privacy', auth: 'none', description: 'The same withdrawal bursts in an older format.', v1: { path: '/v1/privacy/patterns', status: 'adapter', shape: 'passthrough' } },
  { method: 'GET', legacyPath: '/api/privacy/common-amounts', file: 'server/api/routes/privacy.js', classification: 'public', domain: 'privacy', auth: 'none', description: 'Observed public-flow amount buckets; not a measured anonymity set.', v1: { path: '/v1/privacy/common-amounts', status: 'adapter', shape: 'passthrough' } },
  { method: 'GET', legacyPath: '/api/privacy/recommended-swap-amounts', file: 'server/api/routes/privacy.js', classification: 'public', domain: 'privacy', auth: 'none', description: 'Common round swap amounts observed in public flows; no privacy guarantee.', v1: { path: '/v1/privacy/recommended-swap-amounts', status: 'adapter', shape: 'passthrough' } },
  { method: 'GET', legacyPath: '/api/privacy/fee-lanes', file: 'server/api/routes/privacy.js', classification: 'public', domain: 'privacy', auth: 'none', description: 'Fee-lane privacy heuristics.', v1: { path: '/v1/privacy/fee-lanes', status: 'adapter', shape: 'passthrough', description: 'On mainnet the ZIP-317 standard is 5,000 zatoshis per action before block 3,590,000 and 1,000 from that block (ZIP 2009). Both summary and history use mined height. Priority is 4× standard. Standard includes near multiples from the estimated action floor up to priority, excluding priority itself. Both allow 2 zatoshis of rounding.' } },
  { method: 'GET', legacyPath: '/api/privacy/wallet-fingerprints', file: 'server/api/routes/privacy.js', classification: 'public', domain: 'privacy', auth: 'none', description: 'Wallet fingerprinting signal aggregates.', v1: { path: '/v1/privacy/wallet-fingerprints', status: 'adapter', shape: 'passthrough', description: 'Fee patterns use the ZIP-317 standard at inclusion. Mainnet changed from 5,000 to 1,000 zatoshis per action at block 3,590,000 (ZIP 2009). The two-action Nozy pattern uses 4× that rate. Matches do not establish wallet identity or policy adoption.' } },
  { method: 'GET', legacyPath: '/api/analytics/anonymity-set', file: 'server/api/routes/analytics.js', classification: 'public', domain: 'privacy', auth: 'none', description: 'Counts of public shielding and deshielding flows at overlapping amount thresholds.', v1: { path: '/v1/privacy/anonymity-set', status: 'adapter', shape: 'passthrough' } },
  { method: 'GET', legacyPath: '/api/analytics/shielding-distribution', file: 'server/api/routes/analytics.js', classification: 'public', domain: 'privacy', auth: 'none', description: 'Distribution of shielding behavior.', v1: { path: '/v1/privacy/shielding-distribution', status: 'adapter', shape: 'passthrough' } },
  { method: 'GET', legacyPath: '/api/network/fee-distribution', file: 'server/api/routes/analytics.js', classification: 'public', domain: 'network', auth: 'none', description: 'Daily observed fee percentiles.', v1: { path: '/v1/network/fee-distribution', status: 'adapter', shape: 'passthrough', notes: 'Positive-fee non-coinbase transactions; percentile amounts are zatoshis. All-time history uses canonical completed-day summaries. When summaries are missing or empty, returns a bounded 30-day range with requestedPeriod all, period 30d and historyStatus unavailable.' } },
  { method: 'GET', legacyPath: '/api/network/block-activity', file: 'server/api/routes/analytics.js', classification: 'public', domain: 'network', auth: 'none', description: 'Average transactions and fees per block for each completed UTC day.', v1: { path: '/v1/network/block-activity', status: 'adapter', shape: 'passthrough', notes: 'Covers the latest 90 completed UTC days by block-header timestamp; the current partial day is excluded. Transaction counts include coinbase. totalFeesZat is an exact decimal-string zatoshi sum; feesPerBlockZec and txPerBlock are arithmetic means across every block of that day. A day containing a block with an unknown fee or transaction count returns null for that measure. Mainnet block spacing changed from 75 to 25 seconds at NU7, so per-block means before and after activation are not directly comparable.' } },
  { method: 'GET', legacyPath: '/api/exchange-flows/daily', file: 'server/api/routes/exchange-flows.js', classification: 'public', domain: 'analytics', auth: 'none', description: 'Daily deposits, withdrawals and net flow of labelled exchange and custody wallets, per entity or across all named entities. UTC days, exact zatoshis.', v1: { path: '/v1/exchange-flows/daily', status: 'adapter', shape: 'passthrough', notes: 'Requires migration 046 and a completed refresh-exchange-flows --rebuild; until then the response is 503 with reason not-built or rebuild-in-progress, never zeros. entity is all (default) or a named entity id: binance, kraken, coinbase, coinbase_prime, gemini, grayscale, kucoin, okx, bitget, gate, hyperunit. from/to are UTC YYYY-MM-DD, default the last 90 days, at most 4000 days. All Zat amounts are decimal strings; netZat = depositsZat - withdrawalsZat and may be negative. Each day carries coverage complete, partial (the day holding coverage.throughTime, values as of that block) or none (outside coverage: every amount and count is null). A covered day with no classified event is zero. totals is null when any requested day has coverage none. status is ok or stale; staleReason is labels-changed (address_labels moved since the rows were classified; labels apply retroactively), classifier-changed, rebuild-in-progress or behind-tip (more than 24 blocks behind the index tip). labelVersion identifies the label map and classifier of the stored rows; currentLabelVersion the live one. A deposit has no input from the entity; a withdrawal has every input from it. Moves between an entity\'s own wallets, change, transactions between two labelled entities, inputs mixing an entity with unlabelled addresses, Sprout and unresolved transactions are excluded, never guessed. Attribution covers labelled transparent wallets only: shielded activity that never touches a labelled address, and wallets without labels, are invisible. Counts are not exchange totals or reserves.' } },
  { method: 'GET', legacyPath: '/api/exchange-flows/events', file: 'server/api/routes/exchange-flows.js', classification: 'public', domain: 'analytics', auth: 'none', description: 'Individual classified deposits into and withdrawals out of labelled exchange and custody wallets, newest or largest first, with transaction, block and exact zatoshi amount.', v1: { path: '/v1/exchange-flows/events', status: 'adapter', shape: 'passthrough', notes: 'The events behind /v1/exchange-flows/daily, from the same classifier, labels and job: one event per txid, entity and direction. Requires migration 046 and a completed rebuild; until then 503 with reason not-built or rebuild-in-progress, never an empty list. entity is all (default), exchanges (every named entity except Hyperunit, whose wallets are bridge custody; filtered before sort and limit) or a named entity id; direction is all (default), deposit or withdrawal. from/to are UTC YYYY-MM-DD by block time, default the last 30 days, at most 4000 days. minZat is an integer zatoshi floor (default 1). sort=time (default) is newest block first; sort=amount is largest first, ties newest first. limit 1-100, default 25. nextCursor is opaque, bound to the filters and null on the last page; a cursor reused with other filters is 400. amountZat is a decimal string; events never carry a sign: deposits add to the entity and withdrawals leave it. counterparty is transparent, shielded or mixed: the pool type of the other side of the transaction. coverage.range is complete (every requested day is classified, so an empty list means no events), partial (the range starts before coverage or includes the day holding coverage.throughTime) or none (outside coverage: unknown, not zero). status and staleReason as for the daily route. Excludes the same transactions as the daily route: own-wallet moves, change, transactions between two labelled entities, inputs mixing an entity with unlabelled addresses, Sprout and unresolved transactions. Labelled transparent wallets only; an event is not proof of who the customer is.' } },
  { method: 'GET', legacyPath: '/api/exchange-flows/counterparties', file: 'server/api/routes/exchange-flows.js', classification: 'public', domain: 'analytics', auth: 'none', description: 'Deposits into and withdrawals out of labelled exchange and custody wallets over a UTC-day range, split by the pool type of the other side of each transaction (transparent, shielded or mixed), summed and per entity, in exact zatoshis.', v1: { path: '/v1/exchange-flows/counterparties', status: 'adapter', shape: 'passthrough', notes: 'Sums of the same classified events as /v1/exchange-flows/events, grouped by direction and counterparty. counterparty is the pool type of the other side of the transaction: transparent (only transparent addresses), shielded (only shielded value) or mixed (both). Transactions between two labelled entities and own-wallet moves are excluded, so another exchange is never a counterparty here. entity is all (default), exchanges (every named entity except Hyperunit bridge custody) or a named entity id. from/to are UTC YYYY-MM-DD by block time, default the last 30 days, at most 4000 days. totals and byEntity give deposits and withdrawals, each with transparent, shielded and mixed {zat, count}; zat is a decimal string. They are null when any requested day is outside coverage (unknown, not zero); the day holding coverage.throughTime counts so far. coverage.range is complete, partial or none with the same meaning as on the events route. Requires migration 046 and a completed rebuild; until then 503 with reason not-built or rebuild-in-progress. status and staleReason as for the daily route. Cached 60 s.' } },
  { method: 'GET', legacyPath: '/api/exchange-flows/traces', file: 'server/api/routes/exchange-flows.js', classification: 'public', domain: 'analytics', auth: 'none', description: 'One step beyond each classified exchange event over a UTC-day range: whether withdrawn ZEC was shielded, moved on or held within 7 days, and whether deposits came from a shielded pool, block rewards or other transparent addresses. Exact zatoshis, summed and per entity.', v1: { path: '/v1/exchange-flows/traces', status: 'adapter', shape: 'passthrough', notes: 'Withdrawals are followed forward for 7 days (windowDays) from the withdrawal block. Each output paid to an address outside the entity is shielded in the share its spending transaction moved into a shielded pool (apportioned by that transaction transparent inputs), moved for the rest of an output spent within the window, or held when not spent within it; value the withdrawal itself sent into a pool is shielded. Deposits are split over the deposit amount by source in the deposit transaction: shielded (value leaving a pool), mining (transparent inputs spending a coinbase output, i.e. block rewards deposited directly) and transparent (other inputs). Each event categories sum exactly to its amount. An event is traced once final for tracing (withdrawals older than 7 days, deposits past the 100-block re-read overlap); until then it is counted under pending, never as zero. entity is all (default), exchanges (every named entity except Hyperunit) or a named id; from/to are UTC YYYY-MM-DD, default the last 30 days, at most 4000 days. totals and byEntity give withdrawals {shielded, moved, held, pending} and deposits {shielded, mining, transparent, pending}, each {zat, count}; zat is a decimal string. Null when any requested day is outside coverage. Requires migrations 046 and 050; until 050 is applied the response is 503 with reason not-built. A one-step view: later hops (for example a second transaction before shielding) are not followed. Cached 60 s.' } },
  { method: 'GET', legacyPath: '/api/exchange-flows/balances', file: 'server/api/routes/exchange-flows.js', classification: 'public', domain: 'analytics', auth: 'none', description: 'ZEC held at labelled exchange and custody wallets at the end of each UTC day, for the entity set or one entity, with each entity balance at the end of the range. Exact zatoshis.', v1: { path: '/v1/exchange-flows/balances', status: 'adapter', shape: 'passthrough', notes: 'The transparent balance of every address labelled for a named entity, from canonical transactions: received outputs minus spent inputs, summed to the end of each UTC day. Own-wallet moves and change net to zero; a transfer between two labelled entities moves balance from one to the other. At the latest covered block it equals the live balance of those addresses. Labelled wallets only, not an entity total holdings: a newly labelled wallet adds its whole past, so history changes with the labels (labelVersion). entity is all (default), exchanges (every named entity except Hyperunit bridge custody) or a named id; from/to are UTC YYYY-MM-DD, default the last 30 days, at most 4000 days. days[] has date, coverage (complete, partial for the day holding coverage.throughTime, none after it) and balanceZat (decimal string, null when coverage is none). byEntity gives each entity balanceZat at the end of the last covered requested day. Requires migration 051; until it is built the response is 503 with reason not-built. status is ok or stale; staleReason is labels-changed or behind-tip (more than 24 blocks behind the index tip). Cached 60 s.' } },
  { method: 'GET', legacyPath: '/api/analytics/usage-clock', file: 'server/api/routes/analytics.js', classification: 'public', domain: 'analytics', auth: 'none', description: 'Time-of-day/week usage heatmap.', v1: { path: '/v1/analytics/usage-clock', status: 'adapter', shape: 'passthrough' } },
  { method: 'GET', legacyPath: '/api/blend-check', file: 'server/api/routes/blend-check.js', classification: 'public', domain: 'privacy', auth: 'none', description: 'Transaction "blend" (mixing quality) check.', v1: { path: '/v1/privacy/blend-check', status: 'adapter', shape: 'passthrough' } },
  { method: 'GET', legacyPath: '/api/blend-check/split', file: 'server/api/routes/blend-check.js', classification: 'public', domain: 'privacy', auth: 'none', description: 'Blend-check split breakdown.', v1: { path: '/v1/privacy/blend-check/split', status: 'adapter', shape: 'passthrough' } },

  // ---------------------------------------------------------------------
  // pools.js + mining.js
  // ---------------------------------------------------------------------
  { method: 'GET', legacyPath: '/api/quantum/stats', file: 'server/api/routes/quantum.js', classification: 'public', domain: 'shielded-pools', auth: 'none', description: 'Post-quantum (Bonsai) migration from legacy transparent addresses and Bonsai share of recent block space.', v1: { path: '/v1/quantum/stats', status: 'adapter', shape: 'passthrough', notes: 'network.cost.spendCohorts compares like-for-like spends: exactly 1 input and 1 or 2 outputs, transparent only, in canonical blocks since NU8 (mainnet 3685000, testnet 4726000) and within the last 30 completed UTC days plus today. postQuantum spends a Bonsai coin; legacy is every other such spend. Each side gives transactions, unknownFee (left out of fee figures, never counted as zero), sizeBytes and feeZat as nearest-rank p10/median/p90 (fees as integer zatoshi strings) and feePerByteZat (median fee divided by size, 2 decimals); figures are null below minSample (20). network.cost.bonsai and legacyTransparent are older 7-day averages over every transparent-only transaction that touches Bonsai or not, including plain transfers into Bonsai addresses.' } },
  { method: 'GET', legacyPath: '/api/quantum/moves', file: 'server/api/routes/quantum.js', classification: 'public', domain: 'shielded-pools', auth: 'none', description: 'Latest transactions moving value into post-quantum (Bonsai) coins, with source and the part from already-exposed public keys.', v1: { path: '/v1/quantum/moves', status: 'adapter', shape: 'passthrough' } },
  { method: 'GET', legacyPath: '/api/quantum/exposure', file: 'server/api/routes/quantum.js', classification: 'public', domain: 'shielded-pools', auth: 'none', description: 'Quantum-exposed transparent balance split by holder type (exchange, mining pool, other labelled service, unlabelled) and by time since the coins last moved.', v1: { path: '/v1/quantum/exposure', status: 'adapter', shape: 'passthrough' } },
  { method: 'GET', legacyPath: '/api/quantum/daily', file: 'server/api/routes/quantum.js', classification: 'public', domain: 'shielded-pools', auth: 'none', description: 'Per UTC day: Bonsai (post-quantum) transactions as a share of all non-coinbase transactions, the exposed transparent balance, and legacy transparent ZEC moved into Bonsai with the part from already-exposed keys.', v1: { path: '/v1/quantum/daily', status: 'adapter', shape: 'passthrough' } },
  { method: 'GET', legacyPath: '/api/pools/overview', file: 'server/api/routes/pools.js', classification: 'public', domain: 'shielded-pools', auth: 'none', description: 'Shielded pool balances and observed changes.', v1: { path: '/v1/shielded-pools/overview', status: 'adapter', shape: 'passthrough', notes: 'current.lockbox (ZIP 1015 deferred development fund) and current.fdldf (ZIP 1018 Future Dev and Legal Defense Fund, from NU8) are separate node value pools in zatoshis, outside transparent; null when unknown.' } },
  { method: 'GET', legacyPath: '/api/pools/flows', file: 'server/api/routes/pools.js', classification: 'public', domain: 'shielded-pools', auth: 'none', description: 'Daily public shielding and deshielding flows.', v1: { path: '/v1/shielded-pools/flows', status: 'adapter', shape: 'passthrough', notes: 'period is today, 7d, 30d (default), 90d, 1y or all. Windows follow UTC days: the N most recent completed UTC days plus today so far, starting at 00:00 UTC; today is since 00:00 UTC. granularity is daily (default) or hourly (UTC hours). Alternatively from and to (UTC YYYY-MM-DD, inclusive, at most 4000 days, hourly at most 8) select a custom window that may include today; the response then has period null plus from and to.' } },
  { method: 'GET', legacyPath: '/api/pools/sources', file: 'server/api/routes/pool-sources.js', classification: 'public', domain: 'shielded-pools', auth: 'none', description: 'Where value entering one shielded pool came from (pool migration, shielded coinbase, mining-reward sweeps, funding streams, exchanges, other transparent) and where value leaving it went (migration, fee, exchanges, other transparent), per UTC day, week or month. Exact zatoshis.', v1: { path: '/v1/shielded-pools/sources', status: 'adapter', shape: 'passthrough', notes: 'Requires migration 048 and a completed refresh-pool-sources --rebuild; until then the response is 503 with reason not-built or rebuild-in-progress, never zeros. pool is required: sprout, sapling, orchard or ironwood. period (today, 7d, 30d default, 90d, 1y, all) selects the most recent N completed UTC days plus today so far (today: since 00:00 UTC only) (partial), never past the latest covered day; all runs from coverage start. Alternatively from and to (UTC YYYY-MM-DD, inclusive, at most 4000 days) may include today. granularity is day, week (Monday start) or month; default day up to 120 days, week up to 800, else month. All Zat amounts are decimal strings. Every zatoshi of the pool value balance is in exactly one category, so per bucket inZat - outZat is the pool exact net change from canonical transactions. Source categories: migration (from another pool; detail is that pool), coinbase (shielded block reward), mining (transparent input spending a block reward paid to that block miner address; detail is the address, label the attributed pool when known), funding (block reward to a registered funding-stream address), other_coinbase (any other block-reward output, e.g. the historical Founders Reward), exchange (input from a labelled exchange; detail is the entity id or other), transparent, unknown (unresolved input values). Destinations: migration, fee, exchange, transparent, unknown. Mixed transactions are split by transparent leg value with exact integer apportionment. Attribution follows only the transaction itself, so mining is a lower bound: rewards moved to another address before shielding read as transparent. Each series bucket has coverage complete, partial (holds coverage.throughTime or is partly outside coverage) or none (all amounts null). totals, sources, destinations and the top-25 sourceDetails/destinationDetails are null when any requested day is outside coverage. completeTotals (days, inZat, outZat, netZat) covers completed days only, for per-day averages. partialDay (date, throughTime, inZat, outZat, netZat) is the day holding the latest covered block when it is in the window, else null. The dataset refreshes every few minutes. status is ok or stale; staleReason is labels-changed, classifier-changed, rebuild-in-progress or behind-tip (more than 24 blocks behind the index tip).' } },
  { method: 'GET', legacyPath: '/api/pools/activity', file: 'server/api/routes/pools.js', classification: 'public', domain: 'shielded-pools', auth: 'none', description: 'Daily canonical non-coinbase transaction counts by shielded pool.', v1: { path: '/v1/shielded-pools/activity', status: 'adapter', shape: 'passthrough', notes: 'Trailing complete UTC days, excluding today. Alternatively from and to (UTC YYYY-MM-DD, inclusive, at most 366 days, ending yesterday at the latest) select a custom window; the response then has period null and startDate/endDate set to it. Counts each transaction once in every pool it touches, so pool counts overlap. The percentage denominator is all canonical confirmed non-coinbase transactions, including ordinary mining-payout and ZCG activity. Missing blocks or incomplete transaction indexing produce null day counts and null period totals; zero activity is preserved. Complete windows with a source height are fresh for 300 seconds and may be served for up to 24 hours during background refresh. Incomplete windows are cached for at most 15 seconds. Missing source height returns 503 and is never cached. No monetary values or unique-user counts.' } },
  { method: 'GET', legacyPath: '/api/pools/turnstile', file: 'server/api/routes/pools.js', classification: 'public', domain: 'shielded-pools', auth: 'none', description: 'Public deshielding cohorts and subsequent observed destinations.', v1: { path: '/v1/shielded-pools/turnstile', status: 'adapter', shape: 'passthrough' } },
  { method: 'GET', legacyPath: '/api/mining/software', file: 'server/api/routes/mining.js', classification: 'public', domain: 'mining', auth: 'none', description: 'Self-reported mining software markers: block-weighted shares, daily or weekly history, and indexed coverage.', v1: { path: '/v1/mining/software', status: 'adapter', shape: 'passthrough', notes: 'Requires completed marker backfill. Unknown and missing observations remain in the denominator; markers do not authenticate software identity.' } },
  { method: 'GET', legacyPath: '/api/mining/pool-distribution', file: 'server/api/routes/mining.js', classification: 'public', domain: 'mining', auth: 'none', description: 'Blocks per mining pool, with operator totals (brands of one company combined) and the operator Nakamoto coefficient.', v1: { path: '/v1/mining/pool-distribution', status: 'adapter', shape: 'passthrough' } },
  { method: 'GET', legacyPath: '/api/mining/pool-ranking', file: 'server/api/routes/mining.js', classification: 'public', domain: 'mining', auth: 'none', description: 'Ranked mining pools.', v1: { path: '/v1/mining/pool-ranking', status: 'adapter', shape: 'passthrough' } },
  { method: 'GET', legacyPath: '/api/mining/hashrate-share', file: 'server/api/routes/mining.js', classification: 'public', domain: 'mining', auth: 'none', description: 'Hashrate share over time.', v1: { path: '/v1/mining/hashrate-share', status: 'adapter', shape: 'passthrough', notes: 'Each series point is one UTC day of block-header time: date, totalBlocks, pools (share of that day\'s canonical blocks per attributed pool) and partial (true for the current UTC day, counted since 00:00 UTC). period (default 30d) selects the most recent N completed UTC days plus today so far: 24h and today mean today only; 3d, 7d, 30d, 90d, 6m (180) and 1y (365) days; all reads the daily history rollups. Unrecognised periods fall back to 7d. Responses are cached for up to 10 minutes.' } },
  { method: 'GET', legacyPath: '/api/mining/rewards', file: 'server/api/routes/mining.js', classification: 'public', domain: 'mining', auth: 'none', description: 'Block reward accounting.', v1: { path: '/v1/mining/rewards', status: 'adapter', shape: 'passthrough' } },
  { method: 'GET', legacyPath: '/api/mining/miner-behavior', file: 'server/api/routes/mining.js', classification: 'public', domain: 'mining', auth: 'none', description: 'Attributed miner payout reward-date cohorts with exact earned, moved and unspent zatoshis.', v1: { path: '/v1/mining/miner-behavior', status: 'adapter', shape: 'passthrough', notes: 'Completed UTC reward dates; spendingBasis=current_indexed_canonical_spends describes indexed canonical spending at snapshot refresh, not historical day-close holdings or proof of sales. Unattributed payouts are excluded. Available responses include decimal-string zatoshi totals and coverage (first/last date, tracked blocks/outputs, oldest refreshedAt, 48-hour freshness threshold). Missing/empty snapshots return status=unavailable, reason=snapshots_not_configured/no_snapshots_in_period, series=[], summary=null and no-store; backend failures return 503. Legacy sellRatio fields describe moved-output ratios.' } },
  { method: 'GET', legacyPath: '/api/mining/zodl-leaderboard', file: 'server/api/routes/mining.js', classification: 'public', domain: 'mining', auth: 'none', description: 'ZODL miner leaderboard.', v1: { path: '/v1/mining/zodl-leaderboard', status: 'adapter', shape: 'passthrough' } },
  { method: 'GET', legacyPath: '/api/mining/polls/nu7-1', file: 'server/api/routes/miner-polls.js', classification: 'public', domain: 'mining', auth: 'none', description: 'NU7.1 miner sentiment poll tally from coinbase Miner Data ballots.', v1: { path: '/v1/mining/polls/nu7-1', status: 'adapter', shape: 'passthrough', notes: 'Counts follow the draft Miner Sentiment Polling ZIP: one vote per canonical block in heights 3591200-3629650, percentages relative to all 38451 blocks. Only coinbase script ballots are parsed; memoUncheckedBlocks counts blocks with shielded coinbase outputs and no script ballot, whose memo ballots are not decrypted. state is upcoming, open, confirming (end height mined, under 100 confirmations) or final. Counts can change with reorgs until final.' } },
  { method: 'GET', legacyPath: '/api/mining/polls/sapling-pause', file: 'server/api/routes/miner-polls.js', classification: 'public', domain: 'mining', auth: 'none', description: 'Tally of the miner poll on pausing Sapling withdrawals, from coinbase Miner Data ballots.', v1: { path: '/v1/mining/polls/sapling-pause', status: 'adapter', shape: 'passthrough', notes: 'Counts follow the draft Miner Sentiment Polling ZIP: one vote per canonical block in heights 3722500-3753600, percentages relative to all 31101 blocks. Only coinbase script ballots are parsed; memoUncheckedBlocks counts blocks with shielded coinbase outputs and no script ballot, whose memo ballots are not decrypted. One question: option 1 schedules the pause for January 12, 2027, option 2 sets no fixed date, option 3 sets no policy. state is upcoming, open, confirming (end height mined, under 100 confirmations) or final. Counts can change with reorgs until final.' } },

  // ---------------------------------------------------------------------
  // migration.js + valuation.js + pulse.js
  // ---------------------------------------------------------------------
  { method: 'GET', legacyPath: '/api/migration/overview', file: 'server/api/routes/migration.js', classification: 'public', domain: 'migration', auth: 'none', description: 'Sapling→Orchard/Ironwood migration overview.', v1: { path: '/v1/migration/overview', status: 'adapter', shape: 'passthrough' } },
  { method: 'GET', legacyPath: '/api/migration/cohorts', file: 'server/api/routes/migration.js', classification: 'public', domain: 'migration', auth: 'none', description: 'Migration cohort breakdown.', v1: { path: '/v1/migration/cohorts', status: 'adapter', shape: 'passthrough' } },
  { method: 'GET', legacyPath: '/api/migration/denominations', file: 'server/api/routes/migration.js', classification: 'public', domain: 'migration', auth: 'none', description: 'Migration by amount denomination.', v1: { path: '/v1/migration/denominations', status: 'adapter', shape: 'passthrough' } },
  {
    method: 'GET', legacyPath: '/api/migration/activity', file: 'server/api/routes/migration.js',
    classification: 'public', domain: 'migration', auth: 'none', description: 'Compact hourly/daily migration activity buckets for time-series charts.',
    v1: {
      path: '/v1/migration/activity', status: 'adapter', shape: 'passthrough',
      zatoshiFields: ['buckets.*.volumeZat'], zatoshiConfidence: 'verified',
      notes: 'volumeZat per bucket is an exact SQL SUM() of the raw zatoshi BIGINT column, never divided into ZEC — per the route\'s own docblock.',
    },
  },
  {
    method: 'GET', legacyPath: '/api/migration/summary', file: 'server/api/routes/migration.js',
    classification: 'public', domain: 'migration', auth: 'none', description: 'Small, fixed-size digest of migration activity (headline totals + 24h/7d windows).',
    v1: {
      path: '/v1/migration/summary', status: 'adapter', shape: 'passthrough',
      zatoshiFields: ['totalVolumeZat', 'volumeZat24h', 'volumeZat7d'], zatoshiConfidence: 'verified',
      notes: 'Exact zatoshi integers throughout per the route\'s own docblock — never divided into a ZEC float.',
    },
  },
  {
    method: 'GET', legacyPath: '/api/migration/scatter', file: 'server/api/routes/migration.js',
    classification: 'public', domain: 'migration', auth: 'none', description: 'Individual migration transactions with privacy classification (measured ~10.4MB response at current chain height).',
    v1: { path: '/v1/migration/scatter', status: 'adapter', shape: 'passthrough', description: 'The fee signal for three- and four-action migration families uses the mainnet ZIP-317 rate at inclusion, 5,000 zatoshis per action before block 3,590,000 and 1,000 thereafter.' },
  },
  {
    method: 'GET', legacyPath: '/api/migration/scatter/compact', file: 'server/api/routes/migration.js',
    classification: 'public', domain: 'migration', auth: 'none', description: 'Versioned compact migration points with bounded ranges, finalized chunks, ETags, and incremental canonical-tail cursors.',
    v1: { path: '/v1/migration/scatter/compact', status: 'adapter', shape: 'passthrough', description: 'The fee signal for three- and four-action migration families uses the mainnet ZIP-317 rate at inclusion, 5,000 zatoshis per action before block 3,590,000 and 1,000 thereafter.' },
  },
  { method: 'GET', legacyPath: '/api/migration/tiers', file: 'server/api/routes/migration.js', classification: 'public', domain: 'migration', auth: 'none', description: 'Migration progress by holding tier.', v1: { path: '/v1/migration/tiers', status: 'adapter', shape: 'passthrough' } },
  { method: 'GET', legacyPath: '/api/valuation/search-interest', file: 'server/api/routes/valuation.js', classification: 'public', domain: 'valuation', auth: 'none', description: 'Imported Google Trends weekly observations, with provenance and provisional-week flags. Not a live feed or a valuation signal.', v1: { path: '/v1/valuation/search-interest', status: 'adapter', shape: 'passthrough' } },
  { method: 'GET', legacyPath: '/api/valuation/snapshot', file: 'server/api/routes/valuation.js', classification: 'public', domain: 'valuation', auth: 'none', description: 'Current valuation snapshot.', v1: { path: '/v1/valuation/snapshot', status: 'adapter', shape: 'passthrough' } },
  { method: 'GET', legacyPath: '/api/valuation/history', file: 'server/api/routes/valuation.js', classification: 'public', domain: 'valuation', auth: 'none', description: 'Historical valuation series.', v1: { path: '/v1/valuation/history', status: 'adapter', shape: 'passthrough' } },
  { method: 'GET', legacyPath: '/api/valuation/hodl-waves', file: 'server/api/routes/valuation.js', classification: 'public', domain: 'valuation', auth: 'none', description: 'HODL wave age-band breakdown.', v1: { path: '/v1/valuation/hodl-waves', status: 'adapter', shape: 'passthrough' } },
  { method: 'GET', legacyPath: '/api/valuation/dormancy', file: 'server/api/routes/valuation.js', classification: 'public', domain: 'valuation', auth: 'none', description: 'Coin dormancy metrics.', v1: { path: '/v1/valuation/dormancy', status: 'adapter', shape: 'passthrough' } },
  { method: 'GET', legacyPath: '/api/pulse', file: 'server/api/routes/pulse.js', classification: 'public', domain: 'pulse', auth: 'none', description: 'Real-time "pulse" activity feed.', v1: { path: '/v1/pulse', status: 'adapter', shape: 'passthrough' } },
  { method: 'GET', legacyPath: '/api/pulse/summary', file: 'server/api/routes/pulse.js', classification: 'public', domain: 'pulse', auth: 'none', description: 'Pulse summary metrics.', v1: { path: '/v1/pulse/summary', status: 'adapter', shape: 'passthrough' } },

  // ---------------------------------------------------------------------
  // transparent.js + address.js
  // ---------------------------------------------------------------------
  { method: 'GET', legacyPath: '/api/transparent/exposed', file: 'server/api/routes/transparent.js', classification: 'public', domain: 'transparent', auth: 'none', description: 'Transparent addresses with exposed-linkage risk.', v1: { path: '/v1/transparent/exposed', status: 'adapter', shape: 'passthrough' } },
  { method: 'GET', legacyPath: '/api/transparent/exposed/summary', file: 'server/api/routes/transparent.js', classification: 'public', domain: 'transparent', auth: 'none', description: 'Summary of transparent exposure risk.', v1: { path: '/v1/transparent/exposed/summary', status: 'adapter', shape: 'passthrough' } },
  { method: 'GET', legacyPath: '/api/labels', file: 'server/api/routes/address.js', classification: 'public', domain: 'address', auth: 'none', description: 'Known-address label directory.', v1: { path: '/v1/labels', status: 'adapter', shape: 'passthrough' } },
  { method: 'GET', legacyPath: '/api/label/:address', file: 'server/api/routes/address.js', classification: 'public', domain: 'address', auth: 'none', description: 'Label for one address.', v1: { path: '/v1/labels/:address', status: 'adapter', shape: 'passthrough' } },
  {
    method: 'GET', legacyPath: '/api/rich-list', file: 'server/api/routes/address.js',
    classification: 'public', domain: 'address', auth: 'none', description: 'Top addresses by transparent balance.',
    v1: {
      path: '/v1/addresses/rich-list', status: 'adapter', shape: 'passthrough',
      zatoshiFields: [
        'addresses.*.balanceZat',
        'addresses.*.totalReceivedZat',
        'addresses.*.totalSentZat',
        'concentration.top10Zat',
        'concentration.top100Zat',
        'concentration.totalTransparentZat',
        'concentration.totalAddressedZat',
        'concentration.directAddresslessZat',
      ],
      zatoshiConfidence: 'verified',
      notes: 'Fields ending in Zat are exact decimal strings sourced from PostgreSQL BIGINT values. The older ZEC number fields remain for legacy compatibility and are display-only.',
    },
  },
  {
    method: 'GET', legacyPath: '/api/address/:address', file: 'server/api/routes/address.js',
    classification: 'public', domain: 'address', auth: 'none', description: 'Address summary and snapshot-paginated transaction history. Send page and limit; follow pagination.nextCursor, prevCursor or lastCursor with the corresponding page. Cursors expire after one hour, a service restart or a reorg (409: reload without cursor). Numeric pages are supported within 100,000 rows of either end; use cursors for deeper traversal. Overview balances are current; pagination.total and snapshotHeight describe the frozen history.',
    v1: {
      path: '/v1/addresses/:address', status: 'adapter', shape: 'passthrough', errorCodes: ['ADDRESS_WRONG_NETWORK'],
      zatoshiFields: ['balance', 'totalReceived', 'totalSent'],
      zatoshiConfidence: 'verified',
      notes: 'balance/totalReceived/totalSent are exact zatoshi decimal strings, using the source *Zat fields when available. Older upstream safe integers remain compatible; unsafe numeric values fail closed. Null and zero are distinct.',
    },
  },
  {
    method: 'GET', legacyPath: '/api/address/:address/utxos', file: 'server/api/routes/address.js',
    classification: 'public', domain: 'address', auth: 'none',
    description: 'Confirmed unspent transparent outputs (UTXOs) of a transparent or TEX address, in (txid, vout) order, for building transactions. Exact zatoshi values, block height, confirmations, coinbase flag and scriptPubKey.',
    v1: {
      path: '/v1/addresses/:address/utxos', status: 'adapter', shape: 'passthrough',
      zatoshiFields: ['totalValueZat', 'utxos.*.valueZat'],
      zatoshiConfidence: 'verified',
      dataSchema: {
        type: 'object',
        required: ['address', 'basis', 'snapshotHeight', 'snapshotHash', 'totalCount', 'totalValueZat', 'utxos', 'pagination'],
        properties: {
          address: { type: 'string', description: 'The requested address (TEX form when a TEX address was requested).' },
          transparentAddress: { type: 'string', description: 'Present for TEX requests: the P2PKH address whose outputs are listed.' },
          basis: { const: 'confirmed', description: 'Outputs from the canonical indexed chain only; mempool transactions are not reflected.' },
          snapshotHeight: { type: 'integer', description: 'Indexed chain tip height the page was read at.' },
          snapshotHash: { type: 'string', description: 'Block hash at snapshotHeight.' },
          totalCount: { type: 'integer', description: 'Number of confirmed unspent outputs of the address, all pages.' },
          totalValueZat: { $ref: '#/components/schemas/ZatoshiString' },
          utxos: {
            type: 'array',
            items: {
              type: 'object',
              required: ['txid', 'vout', 'valueZat', 'height', 'confirmations', 'coinbase', 'scriptPubKey', 'scriptPubKeySource'],
              properties: {
                txid: { type: 'string', pattern: '^[0-9a-f]{64}$' },
                vout: { type: 'integer', minimum: 0 },
                valueZat: { $ref: '#/components/schemas/ZatoshiString' },
                height: { type: ['integer', 'null'], description: 'Block height; null is reserved for unconfirmed outputs, which basis=confirmed never lists.' },
                confirmations: { type: 'integer', minimum: 1, description: 'snapshotHeight - height + 1.' },
                coinbase: { type: 'boolean', description: 'Created by a coinbase transaction (subject to coinbase maturity and spending rules).' },
                scriptPubKey: { type: ['string', 'null'], pattern: '^([0-9a-f]{2})+$', description: 'Locking script, lowercase hex. The indexed script when stored; otherwise, for a P2PKH or P2SH output, the standard script the address encodes (76a914{hash160}88ac or a914{hash160}87); null for any other output type without a stored script.' },
                scriptPubKeySource: { enum: ['stored', 'derived', null], description: 'stored: read from the index. derived: built from the address for a P2PKH/P2SH output. null when scriptPubKey is null.' },
              },
            },
          },
          pagination: {
            type: 'object',
            required: ['limit', 'hasNext', 'nextCursor'],
            properties: { limit: { type: 'integer' }, hasNext: { type: 'boolean' }, nextCursor: { type: ['string', 'null'] } },
          },
        },
      },
      description: 'basis is confirmed: outputs come from the canonical indexed chain only. Outputs created by, or spent by, mempool transactions are not reflected, so an output already spent by a pending transaction can still be listed; there is no includeUnconfirmed option. Accepts t1/t3 (mainnet) and tm/t2 (testnet) addresses of the serving network, and TEX addresses (listed by the P2PKH address they encode, returned as transparentAddress). Unified, shielded and post-quantum addresses, addresses of the other network and malformed or checksum-invalid addresses return 400. Each item has txid, vout, valueZat (decimal-string zatoshis), height, confirmations (tip height - height + 1), coinbase, scriptPubKey (lowercase hex) and scriptPubKeySource: stored when the index holds the script; derived when it does not and the output is P2PKH or P2SH, built exactly from the address (P2PKH 76a914{hash160}88ac, P2SH a914{hash160}87; TEX addresses use the P2PKH script of the key hash they encode); null with a null scriptPubKey for any other output type. totalCount and totalValueZat cover the whole unspent set, not the page; totalValueZat equals the address confirmed balance from /v1/addresses/:address, and the response is 503 UTXO_INCONSISTENT rather than a set that disagrees with it. snapshotHeight/snapshotHash are the chain tip the page was read at. limit is 1-1000 (default 100). Outputs are ordered by txid (lowercase hex) ascending, then vout ascending; this is not chain order. Follow pagination.nextCursor (null on the last page); cursors are bound to the address, and cursors issued before this order was introduced return 400 UTXO_CURSOR_INVALID (start again without a cursor). Each page is read separately: a walk lists every output that stays unspent throughout exactly once and never repeats one, while an output spent before the walk reaches it is not listed and a new output appears only if its position is after the cursor, so compare snapshotHeight across pages and restart when it changed if you need one consistent set. Requests that cannot be read within the 6-second statement limit return 503 UTXO_SET_TOO_LARGE. HTTP cache lifetime is 10 seconds; errors are no-store.',
    },
  },
  {
    method: 'GET', legacyPath: '/api/address/:address/activity', file: 'server/api/routes/address.js',
    classification: 'public', domain: 'address', auth: 'none',
    description: 'Totals of a transparent, TEX or post-quantum Bonsai address over a range of UTC days or its whole history: transaction count, received, sent and net zatoshis, and the largest net receipt and largest net spend.',
    v1: {
      path: '/v1/addresses/:address/activity', status: 'adapter', shape: 'passthrough',
      zatoshiFields: ['receivedZat', 'sentZat'],
      zatoshiConfidence: 'verified',
      dataSchema: {
        type: 'object',
        required: ['address', 'basis', 'snapshotHeight', 'snapshotHash', 'range', 'transactionCount', 'receivedZat', 'sentZat', 'netZat', 'firstHeight', 'firstTime', 'lastHeight', 'lastTime', 'largestNetReceived', 'largestNetSent'],
        properties: {
          address: { type: 'string', description: 'The requested address (TEX form when a TEX address was requested).' },
          transparentAddress: { type: 'string', description: 'Present for TEX requests: the P2PKH address summarized.' },
          basis: { const: 'confirmed', description: 'Canonical indexed chain only; mempool transactions are not counted.' },
          snapshotHeight: { type: 'integer', description: 'Indexed chain tip height the totals were read at.' },
          snapshotHash: { type: 'string', description: 'Block hash at snapshotHeight.' },
          range: {
            type: 'object',
            required: ['from', 'to', 'fromHeight', 'toHeight', 'complete'],
            properties: {
              from: { type: ['string', 'null'], format: 'date', description: 'First UTC day, as requested. null: from the first block.' },
              to: { type: ['string', 'null'], format: 'date', description: 'Last UTC day, inclusive, as requested. null: through the snapshot.' },
              fromHeight: { type: ['integer', 'null'], description: 'Lowest block height with a block time in the range; null when the range has no block.' },
              toHeight: { type: ['integer', 'null'], description: 'Highest block height with a block time in the range; null when the range has no block.' },
              complete: { type: 'boolean', description: 'true once the snapshot tip is past the end of the last day. Totals of an incomplete or open-ended range can still grow.' },
            },
          },
          transactionCount: { type: 'integer', description: 'Confirmed transactions that pay to or spend from the address.' },
          receivedZat: { $ref: '#/components/schemas/ZatoshiString' },
          sentZat: { $ref: '#/components/schemas/ZatoshiString' },
          netZat: { type: 'string', pattern: '^-?[0-9]+$', description: 'receivedZat minus sentZat, signed zatoshis.' },
          firstHeight: { type: ['integer', 'null'], description: 'Height of the first counted transaction; null when there is none.' },
          firstTime: { type: ['integer', 'null'], description: 'Earliest block time counted, Unix seconds.' },
          lastHeight: { type: ['integer', 'null'], description: 'Height of the last counted transaction; null when there is none.' },
          lastTime: { type: ['integer', 'null'], description: 'Latest block time counted, Unix seconds.' },
          largestNetReceived: { ...ADDRESS_MOVEMENT, description: 'Largest increase of the address balance by one transaction; null when no transaction increased it.' },
          largestNetSent: { ...ADDRESS_MOVEMENT, description: 'Largest decrease of the address balance by one transaction, including the fee it paid; null when no transaction decreased it.' },
        },
      },
      description: 'from and to are inclusive UTC days by block time, and both are optional: without them the whole history is summarized. receivedZat is everything paid to the address and sentZat everything spent from it, so change returned to the same address counts in both; netZat is not affected. largestNetReceived and largestNetSent rank transactions by their net effect on this address, not by the size of the whole transaction. transactionCount in them is the number of transactions tied at that amount and transactions lists the newest five. Accepts t1/t3 and tu1 (mainnet) or tm/t2 and tutest1/turegtest1 (testnet) addresses, and TEX addresses. Unified, shielded, malformed and other-network addresses return 400, as does an invalid range. A valid address with no activity returns zeros. Very busy addresses can exceed the time limit over long ranges and return 503 ACTIVITY_RANGE_TOO_LARGE; request a shorter range. Whole-history totals must equal those of /v1/addresses/:address, otherwise the response is 503 ACTIVITY_INCONSISTENT. HTTP cache lifetime is 10 seconds; errors are not cached.',
    },
  },
  { method: 'GET', legacyPath: '/api/address/:address/graph', file: 'server/api/routes/address.js', classification: 'public', domain: 'address', auth: 'none', description: 'Address cluster/linkage graph.', v1: { path: '/v1/addresses/:address/graph', status: 'adapter', shape: 'passthrough' } },

  // ---------------------------------------------------------------------
  // crosslink/*
  // ---------------------------------------------------------------------
  { method: 'GET', legacyPath: '/api/finalizers', file: 'server/api/routes/crosslink/finalizers.js', classification: 'public', domain: 'crosslink', auth: 'none', description: 'Crosslink BFT finalizer set.', v1: { path: '/v1/crosslink/finalizers', status: 'adapter', shape: 'passthrough' } },
  { method: 'GET', legacyPath: '/api/finalizer/:pubkey/participation', file: 'server/api/routes/crosslink/finalizers.js', classification: 'public', domain: 'crosslink', auth: 'none', description: 'Finalizer participation history.', v1: { path: '/v1/crosslink/finalizers/:pubkey/participation', status: 'adapter', shape: 'passthrough' } },
  { method: 'GET', legacyPath: '/api/crosslink/participation', file: 'server/api/routes/crosslink/finalizers.js', classification: 'public', domain: 'crosslink', auth: 'none', description: 'Aggregate finalizer participation.', v1: { path: '/v1/crosslink/participation', status: 'adapter', shape: 'passthrough' } },
  { method: 'GET', legacyPath: '/api/crosslink/bft-chain', file: 'server/api/routes/crosslink/finalizers.js', classification: 'public', domain: 'crosslink', auth: 'none', description: 'BFT finalized chain segment.', v1: { path: '/v1/crosslink/bft-chain', status: 'adapter', shape: 'passthrough' } },
  { method: 'GET', legacyPath: '/api/finalizer/:pubkey', file: 'server/api/routes/crosslink/finalizers.js', classification: 'public', domain: 'crosslink', auth: 'none', description: 'Single finalizer detail.', v1: { path: '/v1/crosslink/finalizers/:pubkey', status: 'adapter', shape: 'passthrough' } },
  { method: 'GET', legacyPath: '/api/crosslink', file: 'server/api/routes/crosslink/stats.js', classification: 'public', domain: 'crosslink', auth: 'none', description: 'Crosslink overview stats.', v1: { path: '/v1/crosslink', status: 'adapter', shape: 'passthrough' } },
  { method: 'GET', legacyPath: '/api/crosslink/bft-tip', file: 'server/api/routes/crosslink/stats.js', classification: 'public', domain: 'crosslink', auth: 'none', description: 'Current BFT-finalized tip.', v1: { path: '/v1/crosslink/bft-tip', status: 'adapter', shape: 'passthrough' } },
  { method: 'GET', legacyPath: '/api/crosslink/bootstrap-info', file: 'server/api/routes/crosslink/stats.js', classification: 'public', domain: 'crosslink', auth: 'none', description: 'Crosslink bootstrap parameters.', v1: { path: '/v1/crosslink/bootstrap-info', status: 'adapter', shape: 'passthrough' } },
  { method: 'GET', legacyPath: '/api/crosslink/divergence-history', file: 'server/api/routes/crosslink/stats.js', classification: 'public', domain: 'crosslink', auth: 'none', description: 'PoW/BFT chain divergence history.', v1: { path: '/v1/crosslink/divergence-history', status: 'adapter', shape: 'passthrough' } },
  { method: 'GET', legacyPath: '/api/crosslink/fork-monitor', file: 'server/api/routes/crosslink/fork-monitor.js', classification: 'public', domain: 'crosslink', auth: 'none', description: 'Fork monitor dashboard (reported node tips vs. cTAZ).', v1: { path: '/v1/crosslink/fork-monitor', status: 'adapter', shape: 'passthrough' } },
  { method: 'POST', legacyPath: '/api/crosslink/fork-monitor/check', file: 'server/api/routes/crosslink/fork-monitor.js', classification: 'public', domain: 'crosslink', auth: 'none', description: 'Live hash comparison at up to 10 heights (read-only RPC, no writes).', v1: { path: '/v1/crosslink/fork-monitor/checks', status: 'adapter', shape: 'passthrough' } },
  { method: 'GET', legacyPath: '/api/crosslink/block-hash/:height', file: 'server/api/routes/crosslink/fork-monitor.js', classification: 'public', domain: 'crosslink', auth: 'none', description: 'Block hash at a given height (used by external fork-finder scripts).', v1: { path: '/v1/crosslink/block-hash/:height', status: 'adapter', shape: 'passthrough' } },
  { method: 'POST', legacyPath: '/api/crosslink/fork-monitor/report', file: 'server/api/routes/crosslink/fork-monitor.js', classification: 'public', domain: 'crosslink', auth: 'none', description: 'Voluntary node self-registration for the fork monitor (per-name rate limited, capacity-bounded upstream).', v1: { path: '/v1/crosslink/fork-monitor/nodes', status: 'adapter', shape: 'passthrough', forwardNodeToken: true } },
  {
    method: 'DELETE', legacyPath: '/api/crosslink/fork-monitor/report/:name', file: 'server/api/routes/crosslink/fork-monitor.js',
    classification: 'public', domain: 'crosslink', auth: 'node-token', description: 'Delete a node report using its registration ownership token.',
    v1: { path: '/v1/crosslink/fork-monitor/nodes/:name', status: 'adapter', shape: 'passthrough', forwardNodeToken: true },
  },

  // ---------------------------------------------------------------------
  // reorgs.js
  // ---------------------------------------------------------------------
  { method: 'GET', legacyPath: '/api/uncles', file: 'server/api/routes/reorgs.js', classification: 'public', domain: 'reorgs', auth: 'none', description: 'Recent orphaned blocks ("uncles").', v1: { path: '/v1/uncles', status: 'adapter', shape: 'passthrough' } },
  { method: 'GET', legacyPath: '/api/uncles/observed', file: 'server/api/routes/reorgs.js', classification: 'public', domain: 'reorgs', auth: 'none', description: 'Competing blocks the observer network saw lose the race without a reorg on the main node.', v1: { path: '/v1/uncles/observed', status: 'adapter', shape: 'passthrough', notes: 'Node-validated captured blocks at an indexed height whose canonical block differs, excluding hashes that are canonical now and hashes already in /v1/uncles (reorg archives), so the two lists never overlap. Together with indexer reorg archives these make up the orphans counted by /v1/mining/orphan-rates, which uses 24h/7d/30d header-time windows. Each item has height, hash, header timestamp, firstSeenAt (earliest capture receipt), observerCount (observer nodes that received it), minerAddress, minerPool, minerPoolUrl and canonicalBlock (hash, header timestamp, miner, firstSeenAt). Observer names and endpoints are never served. Ordered by height descending; limit 1–200 (default 50) and offset up to 50,000. Coverage depends on observer availability and is not network-complete. HTTP cache lifetime is 30 seconds; read failures return 503/no-store.' } },
  { method: 'GET', legacyPath: '/api/uncles/forks', file: 'server/api/routes/reorgs.js', classification: 'public', domain: 'reorgs', auth: 'none', description: 'Detected chain forks.', v1: { path: '/v1/uncles/forks', status: 'adapter', shape: 'passthrough' } },
  { method: 'GET', legacyPath: '/api/uncle/:hash', file: 'server/api/routes/reorgs.js', classification: 'public', domain: 'reorgs', auth: 'none', description: 'Single orphaned block detail.', v1: { path: '/v1/uncles/:hash', status: 'adapter', shape: 'passthrough' } },
  { method: 'GET', legacyPath: '/api/uncles/stats', file: 'server/api/routes/reorgs.js', classification: 'public', domain: 'reorgs', auth: 'none', description: 'Reorg/orphan dashboard stats.', v1: { path: '/v1/uncles/stats', status: 'adapter', shape: 'passthrough', notes: 'totalOrphanedBlocks counts every row in /v1/uncles since indexing began (reorgs on the main node, including hashes later restored). Additive observerOnlyOrphanedBlocks counts /v1/uncles/observed and observerCaptureStartedAt is when competing-block capture began; both are null when capture data is unavailable. These are all-time counts, unlike the windowed /v1/mining/orphan-rates.' } },
  { method: 'GET', legacyPath: '/api/uncles/nodes', file: 'server/api/routes/reorgs.js', classification: 'public', domain: 'reorgs', auth: 'none', description: 'Reporting node list for the reorg dashboard.', v1: { path: '/v1/uncles/nodes', status: 'adapter', shape: 'passthrough' } },

  // ---------------------------------------------------------------------
  // transactions/*
  // ---------------------------------------------------------------------
  {
    method: 'GET', legacyPath: '/api/transactions/list', file: 'server/api/routes/transactions/tx-lists.js',
    classification: 'public', domain: 'transactions', auth: 'none', description: 'Cursor-paginated transaction list with type filter.',
    v1: {
      path: '/v1/transactions', status: 'adapter', shape: 'list',
      listKey: 'transactions', paginationKey: 'pagination',
      cursorMap: {
        next: (p) => (p?.hasNext ? { cursor: p.nextCursor, cursor_idx: p.nextCursorIdx, direction: 'next' } : null),
        prev: (p) => (p?.hasPrev ? { cursor: p.prevCursor, cursor_idx: p.prevCursorIdx, direction: 'prev' } : null),
      },
      zatoshiFields: ['fee', 'total_input', 'total_output', 'value_balance', 'value_balance_sapling', 'value_balance_orchard', 'value_balance_ironwood'],
      zatoshiConfidence: 'verified',
      notes: 'These are raw BIGINT columns selected directly (t.fee, t.total_input, ...), never divided by the legacy handler.',
    },
  },
  { method: 'GET', legacyPath: '/api/shielded/list', file: 'server/api/routes/transactions/tx-lists.js', classification: 'public', domain: 'transactions', auth: 'none', description: 'Shielding, deshielding and fully shielded transaction collection.', v1: { path: '/v1/transactions/shielded', status: 'adapter', shape: 'list', listKey: 'flows', paginationKey: 'pagination' } },
  { method: 'GET', legacyPath: '/api/tx/shielded', file: 'server/api/routes/transactions/tx-read.js', classification: 'public', domain: 'transactions', auth: 'none', description: 'Shielded transaction summary metrics.', v1: { path: '/v1/transactions/shielded-summary', status: 'adapter', shape: 'passthrough' } },
  { method: 'GET', legacyPath: '/api/tx/:txid/linkability', file: 'server/api/routes/transactions/tx-read.js', classification: 'public', domain: 'transactions', auth: 'none', description: 'Linkability analysis for one transaction.', v1: { path: '/v1/transactions/:txid/linkability', status: 'adapter', shape: 'passthrough' } },
  {
    method: 'POST', legacyPath: '/api/tx/broadcast', file: 'server/api/routes/transactions/tx-write.js',
    classification: 'public', domain: 'transactions', auth: 'none', description: 'Broadcast a fully-signed raw transaction (no keys involved).',
    v1: { path: '/v1/transactions/broadcast', status: 'adapter', shape: 'passthrough', errorCodes: BROADCAST_ERROR_CODES, description: 'Browsers can submit signed transactions without credentials.\nHTTP 409 (already-in-mempool, already-mined) means already sent. Do not resend.\nHTTP 400 means refused. Correct the request or transaction before retrying. Possible codes are malformed, expired, wrong-consensus-branch-id, inputs-spent, inputs-not-found, fee-too-low and rejected.\nHTTP 502 or 504 (broadcast-unconfirmed) leaves the outcome unknown. Look up the txid in /v1/mempool/:txid and /v1/transactions/:txid before resending or building a replacement.' },
  },
  { method: 'GET', legacyPath: '/api/mempool', file: 'server/api/routes/transactions/tx-mempool.js', classification: 'public', domain: 'mempool', auth: 'none', description: 'Current mempool transaction summaries.', v1: { path: '/v1/mempool', status: 'adapter', shape: 'passthrough' } },
  { method: 'GET', legacyPath: '/api/mempool/waits', file: 'server/api/routes/transactions/tx-mempool.js', classification: 'public', domain: 'mempool', auth: 'none', description: 'Historical confirmation waits: how long mined transactions waited between first reaching our observer nodes and our nodes receiving their block, by fee per action, transaction kind, logical actions and mempool depth.', v1: { path: '/v1/mempool/waits', status: 'adapter', shape: 'passthrough', description: 'Waits measure first observed mempool receipt to first canonical block receipt in seconds. Only covered blocks count. A recorded day needs 80% block coverage. ready requires seven such completed days. Percentiles are null below 20 measurements, or 100 for p99. totals.byFeePerActionZip2009 groups estimated zatoshis per logical action into under400PerAction, from400To999PerAction, atLeast1000PerAction and unknown. Zakura v1.11 uses 400. The mainnet wallet standard fell from 5,000 to 1,000 at block 3,590,000 before recording began. The legacy totals.byFeePerAction groups the same measurements into under400PerAction, from400To4999PerAction, atLeast5000PerAction and unknown. Use one breakdown at a time.', notes: 'Recorded since migration 063 by ZecBlock-operated observer nodes only (no partner nodes); observer names are never served. A wait starts at the earliest live mempool receipt across our observers and ends at the earliest receipt of the canonical block by the same observers (receipt times, not network arrival times or header times). Only covered blocks count (recording live from the previous block receipt until this one; a block without a previous receipt is uncovered). Optional days is an integer from 7 to 90 (default 7); the window is that many completed UTC days of block receipt plus today (partial). Returns window, recordingSince (null before any covered block), completeDays (completed UTC days in the last 90 with at least 80% of blocks covered), ready (true from 7 such days), totals.overall and totals.byFeePerActionZip2009 and legacy totals.byFeePerAction (fixed thresholds as described above, fee divided by a lower bound on ZIP 317 logical actions, version 7 transactions are unknown), totals.byKind (transparent, mixed, fullyShielded), totals.byLogicalActions (2, 3to5, 6to10, 11plus, unknown) and totals.byMempoolDepth (transactions in the observer mempool at arrival: 0, 1to9, 10to49, 50plus, unknown); each with transactions (measured), waitSeconds p10/median/p90/p99 (nearest-rank whole seconds; null below 20 measured, p99 below 100), nextBlock and withinTwoBlocks as {pct, numerator, denominator}. points has one entry per UTC day with the same statistics plus partial (today), recorded (at least 80% of the blocks of that day covered), coveragePct, and flat copies p10Seconds, medianSeconds, p90Seconds and nextBlockPct (null on days that are not recorded). coverage gives canonical blocks (total, covered, uncovered.notWatching, uncovered.blockNotSeen placed by header time, uncovered.previousNotSeen), transactions (measured, unseen, censored, inconsistent, inUncoveredBlocks) and observers (recordingNow, medianArrivalSpreadMs). Fees do not predict inclusion. HTTP cache lifetime is 60 seconds; read failures return 503/no-store.' } },
  { method: 'GET', legacyPath: '/api/mempool/tx/:txid', file: 'server/api/routes/transactions/tx-mempool.js', classification: 'public', domain: 'mempool', auth: 'none', description: 'Single mempool transaction detail.', v1: { path: '/v1/mempool/:txid', status: 'adapter', shape: 'passthrough', description: 'Whether our node holds the transaction in its mempool now, with its details.\nWhen inMempool is false, expiry gives the expiry height our node saved on arrival. expired is true once the indexed chain is past that height without a record of the transaction. expiry is null when our node never received it, it has no expiry height, or the index holds a record of it. Null does not mean the transaction is valid or still pending.' } },
  { method: 'GET', legacyPath: '/api/hub/queue/:txid', file: 'server/api/routes/transactions/tx-hub-queue.js', classification: 'public', domain: 'mempool', auth: 'none', description: 'Whether a zero-indexer hub holds this transaction for its next batch flush.', v1: { path: '/v1/hub/queue/:txid', status: 'adapter', shape: 'passthrough' } },
  { method: 'GET', legacyPath: '/api/tx/:txid/raw', file: 'server/api/routes/transactions/tx-raw.js', classification: 'public', domain: 'transactions', auth: 'none', description: 'Raw transaction hex.', v1: { path: '/v1/transactions/:txid/raw', status: 'adapter', shape: 'passthrough' } },
  { method: 'GET', legacyPath: '/api/tx/:txid/verbose', file: 'server/api/routes/transactions/tx-raw.js', classification: 'public', domain: 'transactions', auth: 'none', description: 'Verbose decoded transaction (zebra getrawtransaction verbose=1).', v1: { path: '/v1/transactions/:txid/verbose', status: 'adapter', shape: 'passthrough' } },
  { method: 'POST', legacyPath: '/api/tx/raw/batch', file: 'server/api/routes/transactions/tx-raw.js', classification: 'public', domain: 'transactions', auth: 'none', description: 'Batch raw-tx fetch by txid list (read-only despite POST verb; body carries the id list).', v1: { path: '/v1/transactions/raw/batch', status: 'adapter', shape: 'passthrough' } },
  {
    method: 'GET', legacyPath: '/api/seo/tx/:txid', file: 'server/api/routes/transactions/tx-detail.js',
    classification: 'internal', domain: 'transactions', auth: 'none', description: 'Lightweight metadata for server-rendered titles/JSON-LD.',
    v1: { path: '/v1/transactions/:txid/summary', status: 'adapter', shape: 'passthrough', notes: 'Bounded transaction summary for SSR and metadata; shares indexed detail authority.' },
  },
  {
    method: 'GET', legacyPath: '/api/tx/:txid', file: 'server/api/routes/transactions/tx-detail.js',
    classification: 'public', domain: 'transactions', auth: 'none', description: 'Full transaction detail (inputs, outputs with spent_txid, cross-chain bridge match).',
    v1: {
      path: '/v1/transactions/:txid', status: 'adapter', shape: 'passthrough',
      zatoshiFields: [
        'feeZat',
        'totalInputZat',
        'totalOutputZat',
        'valueBalanceZat',
        'valueBalanceSaplingZat',
        'valueBalanceOrchardZat',
        'valueBalanceIronwoodZat',
        'stakingAction.amountZat',
      ],
      zatoshiConfidence: 'verified',
      notes: 'Fields ending in Zat/Zats are exact decimal strings sourced from PostgreSQL BIGINT values. The older ZEC number fields remain for legacy compatibility and are display-only.',
    },
  },

  // ---------------------------------------------------------------------
  // scan.js — public, cost-bounded via v1-only validation + rate limiting
  // ---------------------------------------------------------------------
  // These are public endpoints, so per the "complete public coverage"
  // requirement they must be adapters, not stubs — but the legacy handlers
  // alone allow a bigger cost knob (up to 1,000,000 / 50,000 block ranges,
  // no per-IP throttle) than is safe to hand out on a newly-discoverable
  // surface. Rather than reclassify them without concrete product evidence
  // that they should be non-public, v1 adds its OWN, independently
  // configurable, STRICTER range caps (lib/scan-validation.js, run BEFORE
  // any legacy dispatch) and per-IP rate limits (lib/rate-limit.js) on top
  // of the existing legacy protections, then proxies. See config.js for
  // the tunable V1_SCAN_* env vars.
  {
    method: 'POST', legacyPath: '/api/scan/orchard', file: 'server/api/routes/scan.js',
    classification: 'public', domain: 'scan', auth: 'none', description: 'Batch-scan a height range for Orchard transactions (wallet scanning aid).',
    v1: {
      path: '/v1/scan/orchard', status: 'adapter', shape: 'passthrough',
      validateKey: 'scanOrchard', rateLimitKey: 'scanOrchard',
      notes: 'v1 and the legacy endpoint share a max range (default 50,000 blocks, see V1_SCAN_ORCHARD_MAX_RANGE); v1 adds a per-IP rate limit (default 5/minute, see V1_SCAN_ORCHARD_RATE_LIMIT_MAX/_WINDOW_MS) before proxying to the legacy endpoint.',
    },
  },
  {
    method: 'POST', legacyPath: '/api/lightwalletd/scan', file: 'server/api/routes/scan.js',
    classification: 'public', domain: 'scan', auth: 'none', description: 'Batch-scan blocks via Lightwalletd gRPC for client-side trial decryption.',
    v1: {
      path: '/v1/scan/lightwalletd', status: 'adapter', shape: 'passthrough',
      validateKey: 'scanLightwalletd', rateLimitKey: 'scanLightwalletd',
      notes: 'v1 requires an explicit `endHeight` (legacy defaults a missing one to the current chain tip, which v1 treats as an unbounded-until-resolved request shape and rejects), enforces a stricter max range (default 10,000 blocks vs. legacy\'s 50,000, see V1_SCAN_LIGHTWALLETD_MAX_RANGE — lightwalletd scanning is more expensive per block: gRPC + parallel streaming + optional disk cache writes), and a per-IP rate limit (default 3/minute, see V1_SCAN_LIGHTWALLETD_RATE_LIMIT_MAX/_WINDOW_MS) before proxying.',
    },
  },

  // ---------------------------------------------------------------------
  // sitemaps.js — internal SEO infrastructure, out of v1 scope
  // ---------------------------------------------------------------------
  { method: 'GET', legacyPath: '/api/sitemaps/blocks', file: 'server/api/routes/sitemaps.js', classification: 'internal', domain: 'sitemaps', auth: 'none', description: 'Block sitemap shard data, consumed by app/sitemap.ts.', v1: { path: '/v1/sitemaps/blocks', status: 'adapter', shape: 'passthrough' } },
  { method: 'GET', legacyPath: '/api/sitemaps/transactions/recent', file: 'server/api/routes/sitemaps.js', classification: 'internal', domain: 'sitemaps', auth: 'none', description: 'Recent-transaction sitemap shard data.', v1: { path: '/v1/sitemaps/transactions/recent', status: 'adapter', shape: 'passthrough' } },

  // ---------------------------------------------------------------------
  // server/signals/api.js — paid feature (x402 / CipherPay), out of v1 scope
  // ---------------------------------------------------------------------
  ...['latest', 'history', 'performance'].map(resource => ({
    method: 'GET', legacyPath: `/api/signals/${resource}`, file: 'server/signals/api.js',
    classification: 'private', domain: 'signals', auth: 'service-key|bearer|x402',
    description: `Payment-protected trading signals: ${resource}.`,
    v1: { path: `/v1/signals/${resource}`, status: 'adapter', shape: 'passthrough', forwardPaymentAuth: true,
      notes: 'Requires the existing signals authorization. Caller credentials are forwarded only to this fixed service; the v1 internal service key is never attached. Payment challenges and receipts remain in their protocol headers; responses are never cached.' },
  })),
];

// -- Small integrity checks that run at require()-time (cheap, synchronous,
//    no I/O) so a manifest authoring mistake fails fast in every process
//    that loads this module (including tests), not just in the OpenAPI/
//    inventory test suite. -------------------------------------------------
(function assertManifestIntegrity() {
  const seenV1Routes = new Set();
  for (const entry of MANIFEST) {
    if (!entry.method || (!entry.legacyPath && entry.v1?.status !== 'native') || !entry.classification || !entry.v1) {
      throw new Error(`v1 manifest: malformed entry for ${entry.legacyPath || '<unknown>'}`);
    }
    if (['adapter', 'native'].includes(entry.v1.status)) {
      if (!entry.v1.path) {
        throw new Error(`v1 manifest: adapter entry for ${entry.legacyPath} is missing v1.path`);
      }
      const key = `${entry.method} ${entry.v1.path}`;
      if (seenV1Routes.has(key)) {
        throw new Error(`v1 manifest: duplicate v1 route ${key}`);
      }
      seenV1Routes.add(key);
    }
  }
})();

const CLASSIFICATIONS = ['public', 'internal', 'ops', 'private', 'deprecated'];
const V1_STATUSES = ['adapter', 'native', 'stub', 'excluded'];

module.exports = { MANIFEST, CLASSIFICATIONS, V1_STATUSES };
