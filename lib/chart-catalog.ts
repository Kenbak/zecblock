import { blockIntervals } from './network-overview';
import type { getChartColors } from './chart-theme';
import registry from './pool-registry.json';
import { MINING_METRICS_POINTS, MINING_METRICS_WINDOW } from './mining-metrics';

export type ChartColor = keyof ReturnType<typeof getChartColors>;
export type ChartRow = { x: string | number; [key: string]: string | number | null };
export interface CatalogSeries { key: string; label: string; color: ChartColor; field?: string; scale?: number; marker?: 'diamond'; strokeWidth?: number;
  /** Drawn below zero, as the page draws outflows; the data and CSV keep the positive value. */
  invert?: boolean; summary?: { primary: string; secondary: string } }
export interface CatalogChart {
  id: string; title: string; category: string; description: string; href: string;
  endpoint: string; rows: string; x: string; window: string; unit: string;
  series: CatalogSeries[]; kind?: 'bar' | 'area' | 'line'; axis?: 'category' | 'height'; cadence?: 'daily';
  stack?: boolean; reference?: number; percent?: boolean; requireVerifiedPools?: boolean;
  /** Date ranges this chart's source can serve; every range when omitted. */
  ranges?: readonly ('7d' | '30d' | '90d' | '1y' | 'all')[];
  /** The range the chart opens on when a link names none; 30 days when omitted. */
  defaultRange?: '7d' | '30d' | '90d' | '1y' | 'all';
  /** Two series drawn as one shaded range instead of two lines, e.g. 10th–90th percentile. */
  band?: { low: string; high: string; label: string };
}
const series = (key: string, label: string, color: ChartColor, scale?: number): CatalogSeries => ({key,label,color,scale});
const flows = [series('shield','Shield in','shielding'),{...series('deshield','Deshield out','deshielding'),invert:true}];
const poolSeries = registry.pools.map(pool => series(pool.id,pool.label,pool.id as ChartColor));
const privacy = {category:'Privacy',endpoint:'/v1/privacy/stats?days=all',rows:'trends.daily',x:'date',cadence:'daily' as const,window:'All available history',href:'/privacy#trends'};
const pools = {category:'Supply & flows',endpoint:'/v1/shielded-pools/history?period=all',rows:'points',x:'date',cadence:'daily' as const,window:'All available history',href:'/pools#supply',defaultRange:'all' as const};
const valuation = {category:'Valuation',endpoint:'/v1/valuation/history?period=all',rows:'points',x:'date',cadence:'daily' as const,window:'All available history',href:'/valuation#price'};
const metrics = {category:'Mining & network',endpoint:`/v1/mining/metrics?window=${MINING_METRICS_WINDOW}&limit=${MINING_METRICS_POINTS}`,rows:'points',x:'height',axis:'height' as const,window:`${MINING_METRICS_WINDOW}-block rolling averages · up to ${MINING_METRICS_POINTS} samples`,href:'/mining#economics'};
const blockActivity = {category:'Mining & network',endpoint:'/v1/network/block-activity',rows:'points',x:'date',cadence:'daily' as const,window:'Latest 90 completed UTC days',ranges:['7d','30d','90d'] as const,href:'/mining#economics'};
const ages = {category:'Valuation',endpoint:'/v1/valuation/dormancy?period=all',rows:'points',x:'date',cadence:'daily' as const,window:'All available history',href:'/valuation#dormancy'};

/** Every entry declares its actual source, denominator, unit and observation window. */
export const CHART_CATALOG: CatalogChart[] = [
  {...pools,id:'pool-balances',title:'Shielded pool balances',description:'Compare daily ZEC balances in Sprout, Sapling, Orchard and Ironwood to see how the mix of Zcash shielded pools changes over time.',unit:'ZEC',series:poolSeries,kind:'line',requireVerifiedPools:true},
  {...pools,id:'supply',title:'Issued supply',description:'Follow the issued Zcash supply over time and compare the amount of ZEC in shielded pools with the transparent balance.',unit:'ZEC',series:[series('shielded','Shielded','shielded'),series('transparent','Transparent','transparent')],kind:'area'},
  {...pools,id:'shielded-supply',title:'Shielded share of supply',description:'Track the percentage of issued ZEC in shielded pools. The share measures balances and does not count transactions.',unit:'%',series:[series('shieldedSupplyPct','Shielded share','shielded')],percent:true},
  {id:'turnstile',title:'After deshielding',category:'Supply & flows',description:'ZEC by the day it left a shielded pool, grouped by where it went next.',href:'/turnstile',endpoint:'/v1/shielded-pools/turnstile?since=2016-10-28',rows:'timeseries',x:'date',window:'All available deshielding cohorts',unit:'ZEC',series:[series('held','Held','transparent'),series('reshielded','Reshielded','shielded'),series('exchange','Exchange-tagged','deshielding'),series('bridge','Bridge-tagged','purple'),series('transferred','Other transfers','sprout'),series('postQuantum','Post-quantum','ironwood')],kind:'area',stack:true},
  {id:'pool-share',title:'Leading mining pool share',category:'Mining & network',description:'See what percentage of Zcash blocks the leading mining pool found each day. The pool in first place can change from day to day.',href:'/mining/concentration#hashrate',endpoint:'/v1/mining/hashrate-share?period=all',rows:'series',x:'date',cadence:'daily' as const,window:'All available history',unit:'%',series:[series('largestShare','Largest pool share','gold')],percent:true},
  {...valuation,cadence:undefined,id:'search-interest',title:'Search interest in “zcash”',href:'/valuation#attention',endpoint:'/v1/valuation/search-interest',rows:'snapshot.points',window:'Weekly · Google Trends export',description:'Worldwide Google Trends interest in “zcash”, scaled 0–100 within the export window.',unit:'Index / 100',series:[series('value','Completed weeks','gold')],percent:true},
  {...privacy,href:'/txs?view=activity',id:'daily-activity',title:'Daily transaction activity',description:'Shielded and transparent transactions per day, excluding coinbase.',unit:'Transactions',series:[series('transparent','Transparent','transparent'),series('shielded','Shielded','shielded')],kind:'area',stack:true},
  {...privacy,href:'/txs?view=activity',id:'privacy-adoption',title:'Shielded transaction share',description:'Share of each day’s transactions that are shielded, excluding coinbase.',unit:'%',series:[series('shieldedPercentage','Shielded share','shielded')],percent:true},
  {...privacy,id:'privacy-score',title:'Privacy Score history',description:'ZecBlock’s Privacy Score out of 100. Steps can come from formula changes.',unit:'Score / 100',series:[series('privacyScore','Privacy Score','gold')],percent:true},
  {id:'flow-volume',title:'Public shielding flows',category:'Supply & flows',description:'Compare the daily amounts of ZEC moving from transparent addresses into shielded pools and back to transparent addresses.',href:'/pools#flows',endpoint:'/v1/shielded-pools/flows?period=all&pool=all',rows:'points',x:'date',cadence:'daily' as const,window:'All available history',unit:'ZEC',series:flows,kind:'bar',reference:0},
  {id:'net-flow',title:'Net public shielding',category:'Supply & flows',description:'Daily net flow into Zcash shielded pools equals ZEC shielded minus ZEC deshielded. Negative values mean more ZEC left than entered.',href:'/pools#flows',endpoint:'/v1/shielded-pools/flows?period=all&pool=all',rows:'points',x:'date',cadence:'daily' as const,window:'All available history',unit:'ZEC',series:[series('net','Net flow','shielded')],kind:'bar',reference:0},
  {id:'flow-thresholds',title:'Flows above an amount',category:'Privacy',description:'Compare counts of shielding and deshielding transactions at or above each ZEC threshold. Larger transactions can meet several thresholds.',href:'/privacy#distribution',endpoint:'/v1/privacy/anonymity-set?period=30d',rows:'thresholds',x:'thresholdZec',axis:'category',window:'30 days · thresholds in ZEC',unit:'Transactions',series:[series('shieldCount','Shield in','shielding'),series('deshieldCount','Deshield out','deshielding')],kind:'bar'},
  {id:'flow-buckets',title:'Flows by amount range',category:'Privacy',description:'Compare how many Zcash transactions shield or deshield ZEC in each amount range to see which transfer sizes occur most often.',href:'/privacy#distribution',endpoint:'/v1/privacy/shielding-distribution?period=30d',rows:'buckets',x:'label',axis:'category',window:'30 days · ranges in ZEC',unit:'Transactions',series:[series('shieldCount','Shield in','shielding'),series('deshieldCount','Deshield out','deshielding')],kind:'bar'},
  {id:'network-hashrate',title:'Estimated network hashrate',category:'Mining & network',description:'Daily network hashrate, estimated from difficulty and block times. Each point is dated by the UTC day it covers.',href:'/mining#metrics',endpoint:'/v1/mining/hashrate-history?period=all',rows:'points',x:'windowStart',cadence:'daily' as const,window:'All available history',unit:'GSol/s',series:[series('hashrate','Hashrate','gold',1e-9)]},
  {id:'mining-distribution',title:'Blocks by mining pool',category:'Mining & network',description:'See how many Zcash blocks each mining pool found over the past seven days and compare the leading pools by block count.',href:'/mining/concentration',endpoint:'/v1/mining/pool-distribution?period=7d',rows:'pools',x:'name',axis:'category',window:'7 days',unit:'Blocks',series:[series('blocks','Blocks','gold')],kind:'bar'},
  {id:'miner-rewards',title:'Coinbase reward spending',category:'Mining & network',description:'Mining rewards earned each day, and how much has since moved or is still held.',href:'/mining#behavior',endpoint:'/v1/mining/miner-behavior?period=all',rows:'series',x:'date',cadence:'daily' as const,window:'All available history',unit:'ZEC',series:[series('earnedZat','Earned','gold',1e-8),series('spentZat','Moved','deshielding',1e-8),series('heldZat','Held','orchard',1e-8)],kind:'bar'},
  {...metrics,id:'block-time',title:'Recent block intervals',endpoint:'/v1/network/blocks/recent-summary?limit=30',rows:'blocks',window:'Latest 30 blocks',description:'See how many seconds elapsed between consecutive Zcash blocks in the latest sample and compare short intervals with longer gaps.',unit:'Seconds',series:[series('seconds','Block interval','transparent')],kind:'bar'},
  {...metrics,id:'difficulty',title:'Mining difficulty',description:`Track Zcash mining difficulty by block height. Each point shows a rolling average over ${MINING_METRICS_WINDOW} blocks to smooth short-term changes.`,unit:'Difficulty',series:[series('difficulty','Difficulty','gold')]},
  {...blockActivity,id:'block-fees',title:'Fees per block',description:'Average fees per block each day, excluding the block reward. Blocks became three times as frequent at NU7 on November 6, 2026.',unit:'ZEC',series:[series('feesPerBlockZec','Block fees','gold')]},
  {...blockActivity,id:'tx-per-block',title:'Transactions per block',description:'Average transactions per block each day. Blocks became three times as frequent at NU7 on November 6, 2026.',unit:'Transactions / block',series:[series('txPerBlock','Transactions','transparent')]},
  {id:'fees',title:'Observed transaction fees',category:'Mining & network',description:'Daily median transaction fee, with the 10th–90th percentile range.',href:'/network#network-activity',endpoint:'/v1/network/fee-distribution?period=all',rows:'daily',x:'date',cadence:'daily' as const,window:'All available history',unit:'mZEC',series:[series('p10','10th percentile','transparent',1e-5),series('median','Median','gold',1e-5),series('p90','90th percentile','transparent',1e-5)],band:{low:'p10',high:'p90',label:'P10–P90'}},
  {id:'confirmation-waits',title:'Confirmation waits',category:'Mining & network',description:'Daily median time from a transaction reaching ZecBlock’s nodes to its block reaching them, with the 10th–90th percentile range.',href:'/mempool#waits',endpoint:'/v1/mempool/waits?days=90',rows:'points',x:'date',cadence:'daily' as const,window:'Latest 90 UTC days of recording',ranges:['7d','30d','90d'] as const,defaultRange:'30d' as const,unit:'Seconds',series:[series('p10Seconds','10th percentile','transparent'),series('medianSeconds','Median','gold'),series('p90Seconds','90th percentile','transparent')],band:{low:'p10Seconds',high:'p90Seconds',label:'P10–P90'}},
  {id:'node-storage',title:'Explorer node storage',category:'Mining & network',description:'Follow disk usage on the Zcash node operated by ZecBlock, measured in GiB. Other nodes can use different amounts of storage.',href:'/network#network-technical',endpoint:'/v1/network/chain-size-history?period=all',rows:'points',x:'time',window:'All available history',unit:'GiB',series:[series('sizeGB','Node disk usage','transparent')]},
  ...(['Commitments','Nullifiers'] as const).map(metric => ({id:`protocol-${metric.toLowerCase()}`,title:metric==='Commitments'?'Shielded note commitments':'Shielded nullifiers',category:'Mining & network',description:metric==='Commitments'?'Running total of shielded outputs by pool. Includes padding, so it is not a count of users.':'Shielded spends by pool. Includes dummy spends, so it is not a count of transfers.',href:'/network#network-technical',endpoint:'/v1/network/protocol-stats',rows:'history',x:'month',window:'All available history',unit:'Entries',series:registry.pools.filter(pool=>pool.publicFlows).map(pool=>series(pool.id+metric,pool.label,pool.id as ChartColor)),kind:'area' as const,defaultRange:'all' as const})),
  {...valuation,id:'price-vs-realized',title:'Price and modeled realized price',description:'Daily ZEC price next to its modeled realized price (average cost basis).',unit:'USD / ZEC',series:[series('priceUsd','Market price','gold'),series('realizedPrice','Modeled realized price','purple')]},
  {...valuation,id:'mvrv',title:'MVRV',href:'/valuation#mvrv',description:'Compare the Zcash market cap with modeled realized cap as a ratio. An MVRV above one means market cap exceeds the modeled value.',unit:'Multiple',series:[series('mvrv','MVRV','gold')],reference:1},
  {...valuation,id:'nupl',title:'Modeled unrealized profit / loss',href:'/valuation#nupl',description:'Modeled unrealized profit or loss as a share of market cap. Same model as MVRV.',unit:'%',series:[series('nupl','NUPL','shielding',100)],reference:0},
  {...valuation,id:'sopr',title:'SOPR · transparent spends',href:'/valuation#sopr',description:'Value of spent transparent outputs relative to their value when created.',unit:'Ratio',series:[series('sopr','SOPR','deshielding')],reference:1},
  {...valuation,id:'realized-cap',title:'Market and modeled realized cap',description:'Compare the Zcash market cap in US dollars with modeled realized cap over time and see when the two values diverge.',unit:'USD',series:[series('marketCapUsd','Market cap','gold'),series('realizedCapUsd','Modeled realized cap','purple')]},
  {...ages,id:'dormancy',title:'Age of spent ZEC',description:'See how long transparent ZEC sat unspent before moving. Each point shows the average age in days of the coins spent that day.',unit:'Days',series:[series('avgDormancy','Average age','deshielding')]},
  {...ages,id:'coin-days',title:'Coin-days destroyed',description:'Transparent ZEC moved each day, weighted by how long it sat unspent.',unit:'ZEC-days',series:[series('cdd','Coin-days destroyed','deshielding')],kind:'bar'},
  {...valuation,id:'hodl-waves',title:'Unspent ZEC by output age',href:'/valuation#hodl-waves',endpoint:'/v1/valuation/hodl-waves?period=all',cadence:'daily',description:'Compare how much transparent ZEC has remained unspent across age bands ranging from less than one month to two years or more.',unit:'ZEC',series:[series('gt2y','2y+','purple'),series('b1_2y','1–2y','sprout'),series('b6_12m','6–12m','transparent'),series('b3_6m','3–6m','sapling'),series('b1_3m','1–3m','deshielding'),series('lt1m','<1m','gold')],kind:'area',stack:true},
  {id:'swap-volume',title:'Cross-chain swap volume',category:'Cross-chain',description:'USD value of swaps into and out of ZEC through NEAR Intents.',href:'/crosschain',endpoint:'/v1/crosschain/trends?period=all&granularity=daily',rows:'data',x:'date',cadence:'daily' as const,window:'All available history',unit:'USD',series:[series('inflowVolume','Into ZEC','shielding'),{...series('outflowVolume','Out of ZEC','deshielding'),invert:true}],kind:'bar',reference:0},
  {id:'swap-count',title:'Cross-chain swap activity',category:'Cross-chain',description:'See how many swaps on NEAR Intents used ZEC as the input or output each day and compare activity in the two directions.',href:'/crosschain',endpoint:'/v1/crosschain/trends?period=all&granularity=daily',rows:'data',x:'date',cadence:'daily' as const,window:'All available history',unit:'Swaps',series:[series('inflowCount','Into ZEC','shielding'),{...series('outflowCount','Out of ZEC','deshielding'),invert:true}],kind:'bar',reference:0},
];

function numeric(value: unknown): number | null {
  if (value == null || value === '' || typeof value === 'boolean') return null;
  const n = typeof value === 'number' ? value : typeof value === 'string' ? Number(value) : NaN;
  return Number.isFinite(n) ? n : null;
}
function catalogPoint(chart: CatalogChart, item: object): Record<string, unknown> {
  const point = item as Record<string, unknown>;
  // Older compact hashrate snapshots kept only the closing UTC midnight.
  if (chart.id === 'network-hashrate' && point.windowStart == null && typeof point.date === 'string') {
    return { ...point, windowStart: Date.parse(point.date) - 86400000 };
  }
  return point;
}

/** Missing values are gaps. Zero remains zero; source strings are converted only when numeric. */
export function catalogRows(chart: CatalogChart, payload: unknown): ChartRow[] {
  if (!payload || typeof payload !== 'object' || (payload as {success?: boolean}).success === false) return [];
  let raw: unknown = payload;
  for (const key of chart.rows.split('.')) raw = raw && typeof raw === 'object' ? (raw as Record<string,unknown>)[key] : null;
  if (!Array.isArray(raw)) return [];
  if (chart.id === 'block-time') raw = blockIntervals(raw as {height:number;timestamp:number}[]);
  if (!Array.isArray(raw)) return [];
  if (chart.requireVerifiedPools && !(payload as {hasVerifiedPerPoolBreakdown?:boolean}).hasVerifiedPerPoolBreakdown) return [];
  // Same gate as /mempool: nothing to chart until seven recorded days exist.
  if (chart.id === 'confirmation-waits' && (payload as {ready?:boolean}).ready !== true) return [];
  const rows: ChartRow[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const p = {...catalogPoint(chart, item)};
    if (chart.id === 'search-interest' && p.partial) continue;
    if (chart.id === 'pool-share') {
      const values = p.pools && typeof p.pools === 'object' ? Object.values(p.pools).map(numeric).filter((n): n is number => n != null && n >= 0 && n <= 1) : [];
      p.largestShare = values.length ? Math.max(...values)*100 : null;
    }
    const sourceX = p[chart.x];
    if (sourceX == null) continue;
    const x = chart.axis === 'category' ? String(sourceX) : chart.axis === 'height' ? numeric(sourceX) : typeof sourceX === 'number' ? (sourceX < 1e12 ? sourceX * 1000 : sourceX) : Date.parse(String(sourceX));
    if (x == null || (typeof x === 'number' && !Number.isFinite(x))) continue;
    const row: ChartRow = {x};
    const poolValues = chart.requireVerifiedPools ? chart.series.map(s => numeric(p[s.key])) : [];
    const shielded = numeric(p.shielded);
    const validPools = !chart.requireVerifiedPools || (
      p.hasPoolBreakdown !== false && poolValues.every(value => value != null && value >= 0) &&
      (shielded == null || Math.abs(poolValues.reduce<number>((sum, value) => sum + (value ?? 0), 0) - shielded) < 0.000001)
    );
    for (const s of chart.series) {
      const value = numeric(p[s.field ?? s.key]);
      row[s.key] = !validPools ? null : chart.id === 'sopr' && p.soprSource !== 'transparent_spends' ? null : value == null ? null : value * (s.scale ?? 1);
    }
    rows.push(row);
  }
  if (chart.axis === 'category') return rows;
  rows.sort((a,b)=>Number(a.x)-Number(b.x));
  if (chart.cadence !== 'daily') return rows;
  // An absent day is a gap too; otherwise chart libraries join its neighbors.
  return rows.flatMap((row,index) => {
    const previous=rows[index-1];
    return previous && Number(row.x)-Number(previous.x)>36*3600000
      ? [{x:Number(previous.x)+86400000,...Object.fromEntries(chart.series.map(s=>[s.key,null]))},row]
      : [row];
  });
}
/** Source fields catalogRows reads from one row of this chart. */
function catalogRowFields(chart: CatalogChart): string[] {
  const fields = [chart.x, ...chart.series.map(s => s.field ?? s.key)];
  if (chart.requireVerifiedPools) fields.push('shielded', 'hasPoolBreakdown');
  if (chart.id === 'pool-share') fields.push('pools');
  if (chart.id === 'search-interest') fields.push('partial');
  if (chart.id === 'sopr') fields.push('soprSource');
  if (chart.id === 'block-time') fields.push('height', 'timestamp');
  return [...new Set(fields)];
}
/**
 * The same payload with only what this chart reads. Pages send it to the
 * browser as initial data, where whole all-history API rows ran to 1-2 MB.
 * Without rangeDays, catalogRows(chart, compact) equals catalogRows(chart, payload);
 * with it, the rows inside that range are equal and the client refetches to widen.
 */
export function compactCatalogPayload(chart: CatalogChart, payload: unknown, rangeDays?: number): unknown {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return payload;
  const path = chart.rows.split('.');
  const fields = catalogRowFields(chart);
  // A dated chart opening on a limited range needs only that range. Keep two
  // extra days so a gap marker at the range edge is drawn as on the full data.
  const dateOf = (item: unknown): number | null => {
    const value = item && typeof item === 'object' ? catalogPoint(chart, item)[chart.x] : null;
    if (value == null) return null;
    const x = typeof value === 'number' ? (value < 1e12 ? value * 1000 : value) : Date.parse(String(value));
    return Number.isFinite(x) ? x : null;
  };
  const keepFrom = (items: unknown[]): number => {
    if (chart.axis || !rangeDays || chart.id === 'block-time') return -Infinity;
    const latest = Math.max(...items.map(dateOf).filter((x): x is number => x != null));
    return Number.isFinite(latest) ? latest - (rangeDays + 2) * 86400000 : -Infinity;
  };
  const compact = (node: unknown, depth: number): unknown => {
    if (!node || typeof node !== 'object') return node;
    if (depth === path.length) {
      if (!Array.isArray(node)) return node;
      const from = keepFrom(node);
      return node.filter(item => from === -Infinity || (dateOf(item) ?? Infinity) > from).map(item => {
        if (!item || typeof item !== 'object') return item;
        const row: Record<string, unknown> = {};
        const point = catalogPoint(chart, item);
        for (const field of fields) if (field in point) row[field] = point[field];
        return row;
      });
    }
    if (Array.isArray(node)) return node;
    // Keep scalar metadata (success, generatedAt, verification flags); drop other large branches.
    const out: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(node)) {
      if (key === path[depth]) out[key] = compact(value, depth + 1);
      else if (value === null || typeof value !== 'object') out[key] = value;
    }
    return out;
  };
  return compact(payload, 0);
}
/** A later timestamp containing only nulls is not a newer observation. */
export function latestCatalogObservation(rows: ChartRow[], series: CatalogSeries[]) {
  return rows.findLast(row=>series.some(s=>typeof row[s.key]==='number' && Number.isFinite(row[s.key])));
}
/** Rows as drawn: series marked `invert` go below zero. */
export function plotCatalogRows(chart: CatalogChart, rows: ChartRow[]): ChartRow[] {
  const inverted = chart.series.filter(s => s.invert).map(s => s.key);
  if (!inverted.length) return rows;
  return rows.map(row => {
    const next = { ...row };
    for (const key of inverted) if (typeof next[key] === 'number') next[key] = -Math.abs(next[key] as number);
    return next;
  });
}

export function formatCatalogValue(value: number, unit: string, compact = false) {
  const number = new Intl.NumberFormat('en-US',{notation:compact?'compact':'standard',...(compact?{maximumSignificantDigits:3}:{maximumFractionDigits:unit==='ZEC'?6:3})}).format(value);
  return unit === '%' ? `${number}%` : unit === 'Multiple' || unit === 'Ratio' ? `${number}×` : number;
}
