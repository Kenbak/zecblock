// View model for /exchanges. Pure: no fetching, no rounding of stored values.
// Amounts arrive as decimal-string zatoshis and stay BigInt until display.

export const EXCHANGE_WINDOWS = ['7d', '30d', '90d', '1y', 'all'] as const;
export type ExchangeWindow = (typeof EXCHANGE_WINDOWS)[number];
export const DEFAULT_WINDOW: ExchangeWindow = '30d';

export type EntityKind = 'exchange' | 'custody' | 'bridge';
export interface ExchangeEntity { id: string; name: string; kind: EntityKind; logo: string }

// Same ids as server/lib/exchange-flows.js ENTITIES (pinned by test). Hyperunit
// is stored as an entity but presented as bridge custody, outside exchange totals.
export const EXCHANGE_ENTITIES: readonly ExchangeEntity[] = [
  { id: 'binance', name: 'Binance', kind: 'exchange', logo: 'binance.png' },
  { id: 'coinbase', name: 'Coinbase', kind: 'exchange', logo: 'coinbase.png' },
  { id: 'kraken', name: 'Kraken', kind: 'exchange', logo: 'kraken.png' },
  { id: 'gemini', name: 'Gemini', kind: 'exchange', logo: 'gemini.png' },
  { id: 'okx', name: 'OKX', kind: 'exchange', logo: 'okx.png' },
  { id: 'kucoin', name: 'KuCoin', kind: 'exchange', logo: 'kucoin.png' },
  { id: 'bitget', name: 'Bitget', kind: 'exchange', logo: 'bitget.png' },
  { id: 'gate', name: 'Gate', kind: 'exchange', logo: 'gate.png' },
  { id: 'coinbase_prime', name: 'Coinbase Prime', kind: 'custody', logo: 'coinbase.png' },
  { id: 'grayscale', name: 'Grayscale', kind: 'custody', logo: 'grayscale.png' },
  { id: 'hyperunit', name: 'Hyperunit', kind: 'bridge', logo: 'hyperunit.png' },
];
export const HEADLINE_IDS = EXCHANGE_ENTITIES.filter(e => e.kind !== 'bridge').map(e => e.id);
export const entityById = (id: string) => EXCHANGE_ENTITIES.find(e => e.id === id);

/** Coverage of the daily dataset starts at the first Zcash block (2016-10-28). */
export const COVERAGE_START = '2016-10-28';
const WINDOW_DAYS: Record<Exclude<ExchangeWindow, 'all'>, number> = { '7d': 7, '30d': 30, '90d': 90, '1y': 365 };

const addDays = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

/** N completed UTC days plus today so far; all runs from coverage start. */
export function windowRange(window: ExchangeWindow, now = Date.now()) {
  const to = new Date(now).toISOString().slice(0, 10);
  return { from: window === 'all' ? COVERAGE_START : addDays(to, -WINDOW_DAYS[window]), to };
}

export function parseSelection(query: Record<string, string | string[] | undefined>) {
  const w = query.window, x = query.exchange;
  if (w !== undefined && (typeof w !== 'string' || !(EXCHANGE_WINDOWS as readonly string[]).includes(w))) return null;
  if (x !== undefined && (typeof x !== 'string' || !entityById(x))) return null;
  // Other keys (utm_*, fbclid) are ignored: the variant is noindex and canonicalizes to /exchanges.
  return { window: (w ?? DEFAULT_WINDOW) as ExchangeWindow, exchange: (x as string | undefined) ?? null };
}

export function selectionHref(window: ExchangeWindow, exchange: string | null) {
  const params = new URLSearchParams();
  if (window !== DEFAULT_WINDOW) params.set('window', window);
  if (exchange) params.set('exchange', exchange);
  const q = params.toString();
  return q ? `/exchanges?${q}` : '/exchanges';
}

export interface DailyDay {
  date: string; coverage: 'complete' | 'partial' | 'none';
  depositsZat: string | null; withdrawalsZat: string | null;
  depositCount: number | null; withdrawalCount: number | null;
}
export interface DailyResponse {
  labelVersion: string;
  status: 'ok' | 'stale'; staleReason: string | null; entity: string; from: string; to: string;
  coverage: { fromDate: string; throughDate: string; throughHeight: number; throughTime: number };
  days: DailyDay[];
}

/** Net in, as the bot and the API: deposited minus withdrawn, so positive means more ZEC went into exchanges. */
export interface FlowTotals { depositsZat: bigint; withdrawalsZat: bigint; netZat: bigint; deposits: number; withdrawals: number }
export const ZERO: FlowTotals = { depositsZat: BigInt(0), withdrawalsZat: BigInt(0), netZat: BigInt(0), deposits: 0, withdrawals: 0 };

/** Sums covered days only; uncovered days are unknown, never zero. */
export function totalsOf(days: DailyDay[]): FlowTotals & { coveredDays: number; uncoveredDays: number } {
  let d = BigInt(0), w = BigInt(0), dn = 0, wn = 0, covered = 0, uncovered = 0;
  for (const day of days) {
    if (day.coverage === 'none') { uncovered++; continue; }
    covered++;
    d += BigInt(day.depositsZat ?? '0'); w += BigInt(day.withdrawalsZat ?? '0');
    dn += day.depositCount ?? 0; wn += day.withdrawalCount ?? 0;
  }
  return { depositsZat: d, withdrawalsZat: w, netZat: d - w, deposits: dn, withdrawals: wn, coveredDays: covered, uncoveredDays: uncovered };
}

/** Day-by-day sum across several entities' daily series (same date range). */
export function sumDays(series: DailyDay[][]): DailyDay[] {
  if (!series.length) return [];
  return series[0].map((first, i) => {
    const same = series.map(s => s[i]);
    if (same.some(d => d?.date !== first.date || d.coverage === 'none' || d.depositsZat == null || d.withdrawalsZat == null)) {
      return { ...first, coverage: 'none', depositsZat: null, withdrawalsZat: null, depositCount: null, withdrawalCount: null };
    }
    return {
      date: first.date, coverage: same.some(d => d.coverage === 'partial') ? 'partial' : 'complete',
      depositsZat: same.reduce((a, d) => a + BigInt(d.depositsZat ?? '0'), BigInt(0)).toString(),
      withdrawalsZat: same.reduce((a, d) => a + BigInt(d.withdrawalsZat ?? '0'), BigInt(0)).toString(),
      depositCount: same.reduce((a, d) => a + (d.depositCount ?? 0), 0),
      withdrawalCount: same.reduce((a, d) => a + (d.withdrawalCount ?? 0), 0),
    };
  });
}

export interface ChartBucket { label: string; from: string; inZec: number | null; outZec: number | null; netZec: number | null; partial: boolean }

/** Day buckets up to 120 days, weeks (Monday start) up to 800, else months. Chart values only; tables keep exact zatoshis. */
export function chartBuckets(days: DailyDay[]): { granularity: 'day' | 'week' | 'month'; buckets: ChartBucket[] } {
  const granularity = days.length <= 120 ? 'day' : days.length <= 800 ? 'week' : 'month';
  const keyOf = (date: string) => {
    if (granularity === 'day') return date;
    if (granularity === 'month') return `${date.slice(0, 7)}-01`;
    const t = Date.parse(`${date}T00:00:00Z`);
    const dow = (new Date(t).getUTCDay() + 6) % 7;
    return new Date(t - dow * 86_400_000).toISOString().slice(0, 10);
  };
  const groups = new Map<string, DailyDay[]>();
  for (const day of days) { const k = keyOf(day.date); groups.set(k, [...(groups.get(k) ?? []), day]); }
  const zec = (z: bigint) => Number(z) / 1e8;
  return {
    granularity,
    buckets: [...groups.entries()].map(([from, group]) => {
      const unknown = group.some(d => d.coverage === 'none');
      const t = totalsOf(group);
      return {
        label: granularity === 'month' ? from.slice(0, 7) : from.slice(5), from,
        inZec: unknown ? null : zec(t.depositsZat), outZec: unknown ? null : -zec(t.withdrawalsZat), netZec: unknown ? null : zec(t.netZat),
        partial: group.some(d => d.coverage === 'partial'),
      };
    }),
  };
}

const HALF_ZEC = BigInt(50_000_000);
export const roundsToZeroZec = (zat: bigint) => zat > -HALF_ZEC && zat < HALF_ZEC;

/** Whole ZEC with thousands separators; exact decimals are in title text. */
export function formatZec(zat: bigint, { signed = false } = {}) {
  const neg = zat < BigInt(0), abs = neg ? -zat : zat;
  const whole = (abs + HALF_ZEC) / BigInt(100000000); // half-up to whole ZEC
  const text = `${whole.toLocaleString('en-US')} ZEC`;
  return neg ? `−${text}` : signed && zat > BigInt(0) ? `+${text}` : text;
}

export function exactZec(zat: bigint | string) {
  const v = BigInt(zat), neg = v < BigInt(0), abs = neg ? -v : v;
  const frac = (abs % BigInt(100000000)).toString().padStart(8, '0').replace(/0+$/, '');
  return `${neg ? '−' : ''}${(abs / BigInt(100000000)).toLocaleString('en-US')}${frac ? `.${frac}` : ''} ZEC`;
}

// ─── USD: each day valued at that day's ZEC close ───────────────────────────

/** UTC date → USD close. Today, which has no close yet, takes the spot price. */
export type PriceMap = Map<string, number>;

export interface UsdTotals { inUsd: number; outUsd: number; netUsd: number; unpricedDays: number }

/** Sums day by day at each day's price; covered days without a price are counted, never valued at zero. */
export function usdOf(days: DailyDay[], prices: PriceMap): UsdTotals {
  let i = 0, o = 0, unpriced = 0;
  for (const d of days) {
    if (d.coverage === 'none') continue;
    const p = prices.get(d.date);
    const dep = Number(BigInt(d.depositsZat ?? '0')) / 1e8, wd = Number(BigInt(d.withdrawalsZat ?? '0')) / 1e8;
    if (p == null) { if (dep || wd) unpriced++; continue; }
    i += dep * p; o += wd * p;
  }
  return { inUsd: i, outUsd: o, netUsd: i - o, unpricedDays: unpriced };
}

export const usdAt = (zat: string | bigint, date: string, prices: PriceMap) => {
  const p = prices.get(date);
  return p == null ? null : (Number(BigInt(zat)) / 1e8) * p;
};

// ─── Bubble map: one circle per entity, area ∝ volume ───────────────────────

export interface Bubble { id: string; r: number; x: number; y: number }

/**
 * Deterministic front-chain style packing: largest first, each next circle
 * tangent to two placed ones at the position closest to the centre without overlap.
 */
export function packCircles(items: { id: string; value: number }[], maxRadius = 120): Bubble[] {
  const top = Math.max(...items.map(i => i.value), 0);
  if (!top) return [];
  const sized = items.filter(i => i.value > 0).sort((a, b) => b.value - a.value)
    .map(i => ({ id: i.id, r: Math.max(14, maxRadius * Math.sqrt(i.value / top)) }));
  const placed: Bubble[] = [];
  const gap = 4;
  const fits = (x: number, y: number, r: number) => placed.every(p => Math.hypot(p.x - x, p.y - y) >= p.r + r + gap - 1e-6);
  for (const c of sized) {
    if (!placed.length) { placed.push({ ...c, x: 0, y: 0 }); continue; }
    if (placed.length === 1) { const a = placed[0]; placed.push({ ...c, x: a.r + c.r + gap, y: 0 }); continue; }
    let best: Bubble | null = null;
    for (let i = 0; i < placed.length; i++) for (let j = i + 1; j < placed.length; j++) {
      const a = placed[i], b = placed[j];
      const ra = a.r + c.r + gap, rb = b.r + c.r + gap, d = Math.hypot(b.x - a.x, b.y - a.y);
      if (d > ra + rb || d < Math.abs(ra - rb) || d === 0) continue;
      const l = (ra * ra - rb * rb + d * d) / (2 * d), h = Math.sqrt(Math.max(0, ra * ra - l * l));
      const ux = (b.x - a.x) / d, uy = (b.y - a.y) / d;
      for (const s of [1, -1]) {
        const x = a.x + l * ux - s * h * uy, y = a.y + l * uy + s * h * ux;
        if (fits(x, y, c.r) && (!best || Math.hypot(x, y) < Math.hypot(best.x, best.y))) best = { ...c, x, y };
      }
    }
    placed.push(best ?? { ...c, x: 0, y: placed.reduce((m, p) => Math.max(m, p.y + p.r), 0) + c.r + gap });
  }
  return placed;
}

// ─── Heatmap: entity × bucket net flow ──────────────────────────────────────

export interface HeatCell { from: string; netZec: number | null; inZec: number | null; outZec: number | null; partial: boolean }

/** Cross-chain's USD style ("$285.20M", "−$3.59M") plus billions, which multi-month exchange totals reach. */
export function formatUSD(value: number) {
  const abs = Math.abs(value), sign = value < 0 ? '−' : '';
  if (abs >= 1e9) return `${sign}$${(abs / 1e9).toFixed(2)}B`;
  if (abs >= 1e6) return `${sign}$${(abs / 1e6).toFixed(2)}M`;
  if (abs >= 1e3) return `${sign}$${(abs / 1e3).toFixed(1)}K`;
  return `${sign}$${abs.toFixed(2)}`;
}
export const formatSignedUSD = (value: number) => (value === 0 ? '$0' : `${value > 0 ? '+' : ''}${formatUSD(value)}`);

/** Signed intensity in [-1, 1] on a log scale against the largest |net| shown, so small days stay visible. */
export function heatIntensity(netZec: number, maxAbs: number) {
  if (!maxAbs || !netZec) return 0;
  return Math.sign(netZec) * Math.min(1, Math.log10(1 + Math.abs(netZec)) / Math.log10(1 + maxAbs));
}

// ─── Traces: one step beyond each exchange event (migration 050) ───────────

/** Withdrawals followed forward for 7 days; shielded first, the point of the view. */
export const WITHDRAWAL_TRACE = ['shielded', 'post_quantum', 'moved', 'held'] as const;
/** Deposits followed back one step: where the deposited ZEC came from. */
export const DEPOSIT_TRACE = ['shielded', 'mining', 'post_quantum', 'transparent'] as const;
export type WithdrawalTrace = (typeof WITHDRAWAL_TRACE)[number];
export type DepositTrace = (typeof DEPOSIT_TRACE)[number];
export const TRACE_LABEL: Record<WithdrawalTrace | DepositTrace, string> = {
  shielded: 'Shielded', moved: 'Moved on', held: 'Held', mining: 'Block rewards', transparent: 'Other transparent',
  post_quantum: 'Post-quantum',
};
type Amounts = { zat: string; count: number };
type TraceSide<K extends string> = Record<K | 'pending', Amounts>;
export interface TracesResponse {
  status: 'ok' | 'stale';
  windowDays: number;
  coverage: { range: 'complete' | 'partial' | 'none' };
  totals: { withdrawals: TraceSide<WithdrawalTrace>; deposits: TraceSide<DepositTrace> } | null;
  byEntity: { id: string; withdrawals: TraceSide<WithdrawalTrace>; deposits: TraceSide<DepositTrace> }[] | null;
}
type Sum = { zat: bigint; count: number };
export interface TraceSums {
  withdrawals: Record<WithdrawalTrace | 'pending', Sum>;
  deposits: Record<DepositTrace | 'pending', Sum>;
}

/** Exact sums over the given entities; null when the API had no totals (a day outside coverage). */
export function sumTraces(byEntity: TracesResponse['byEntity'], ids: string[]): TraceSums | null {
  if (!byEntity) return null;
  const empty = (keys: readonly string[]) => Object.fromEntries([...keys, 'pending'].map(k => [k, { zat: BigInt(0), count: 0 }]));
  const out = { withdrawals: empty(WITHDRAWAL_TRACE), deposits: empty(DEPOSIT_TRACE) } as unknown as TraceSums;
  for (const row of byEntity) {
    if (!ids.includes(row.id)) continue;
    for (const side of ['withdrawals', 'deposits'] as const) {
      const target = out[side] as Record<string, Sum>, source = row[side] as Record<string, Amounts>;
      for (const k of Object.keys(target)) {
        target[k].zat += BigInt(source[k]?.zat ?? '0');
        target[k].count += source[k]?.count ?? 0;
      }
    }
  }
  return out;
}

/**
 * Shares of the traced amount, in display order. Pending (not yet traced) is
 * reported beside the shares, never folded into them.
 */
export function traceShares<K extends string>(side: Record<K | 'pending', Sum>, keys: readonly K[]) {
  const total = keys.reduce((a, k) => a + side[k].zat, BigInt(0));
  return {
    total,
    pending: side.pending,
    parts: keys.map(k => ({ key: k, zat: side[k].zat, count: side[k].count, share: total > BigInt(0) ? Number((side[k].zat * BigInt(1_000_000)) / total) / 1_000_000 : 0 })),
  };
}

/** Shares near 0 or 100% keep one decimal so a pair never reads 0.1% and 100%. */
export const formatShare = (share: number) => (share === 0 ? '0%' : share === 1 ? '100%' : share < 0.001 ? '<0.1%' : share > 0.999 ? '>99.9%'
  : `${(share * 100).toFixed(share >= 0.1 && share <= 0.99 ? 0 : 1)}%`);

// ─── Balances: ZEC held at labelled wallets (migration 051) ────────────────

export interface BalancesResponse {
  entity: string; labelVersion: string;
  status: 'ok' | 'stale'; staleReason: string | null;
  coverage: { throughDate: string; throughHeight: number };
  byEntity: { id: string; balanceZat: string | null }[];
  days: { date: string; coverage: 'complete' | 'partial' | 'none'; balanceZat: string | null }[];
}
export interface BalancePoint { label: string; from: string; zec: number | null; partial: boolean }

/** End-of-bucket balance (same day/week/month buckets as the flow chart); a bucket with no covered day is a gap. */
export function balanceBuckets(days: BalancesResponse['days']): { granularity: 'day' | 'week' | 'month'; points: BalancePoint[] } {
  const asDaily = days.map(d => ({ date: d.date, coverage: d.coverage, depositsZat: null, withdrawalsZat: null, depositCount: null, withdrawalCount: null }));
  const { granularity, buckets } = chartBuckets(asDaily);
  const byDate = new Map(days.map(d => [d.date, d]));
  const starts = buckets.map(b => b.from);
  return {
    granularity,
    points: buckets.map((b, i) => {
      const end = starts[i + 1];
      const inBucket = days.filter(d => d.date >= b.from && (!end || d.date < end) && d.balanceZat != null);
      const last = inBucket.at(-1);
      return { label: b.label, from: b.from, zec: last ? Number(BigInt(last.balanceZat!)) / 1e8 : null, partial: Boolean(last && byDate.get(last.date)?.coverage === 'partial') };
    }),
  };
}

/** First and last covered balance in the window, and the change between them. */
export function balanceChange(days: BalancesResponse['days']) {
  const covered = days.filter(d => d.balanceZat != null);
  if (!covered.length) return null;
  const first = BigInt(covered[0].balanceZat!), last = BigInt(covered.at(-1)!.balanceZat!);
  return { firstDate: covered[0].date, lastDate: covered.at(-1)!.date, firstZat: first, lastZat: last, changeZat: last - first };
}

/**
 * Whether the balances and the flows describe the same wallets. While new
 * labels are being applied, flows are rewritten before balances and both read
 * stale, so only current data with one label version can be compared.
 */
export function sameDataset(
  balances: Pick<BalancesResponse, 'status' | 'labelVersion' | 'byEntity'>,
  flows: Pick<DailyResponse, 'status' | 'labelVersion' | 'entity'>[],
  ids: readonly string[],
) {
  const held = new Set(balances.byEntity.map(b => b.id));
  return Boolean(balances.labelVersion) && balances.status === 'ok' && flows.length === ids.length &&
    held.size === ids.length && ids.every(id => held.has(id)) &&
    flows.every((f, i) => f.status === 'ok' && f.entity === ids[i] && f.labelVersion === balances.labelVersion);
}

/** Balance change less net in. The two datasets can be at different blocks on the open UTC day. */
export function unclassifiedChange(balances: BalancesResponse['days'], flows: DailyDay[]) {
  if (balances.length !== flows.length || balances.length < 2) return null;
  let last = balances.length - 1;
  if (balances[last].date !== flows[last].date) return null;
  if (balances[last].coverage === 'partial' || flows[last].coverage === 'partial') last--;
  if (last < 1) return null;

  let net = BigInt(0);
  for (let i = 0; i <= last; i++) {
    const b = balances[i], f = flows[i];
    if (b.date !== f.date || (i > 0 && b.date !== addDays(balances[i - 1].date, 1))) return null;
    if (b.coverage !== 'complete' || f.coverage !== 'complete' || b.balanceZat == null ||
        f.depositsZat == null || f.withdrawalsZat == null) return null;
    // The opening balance already includes the first day's flows.
    if (i > 0) net += BigInt(f.depositsZat) - BigInt(f.withdrawalsZat);
  }
  const change = BigInt(balances[last].balanceZat!) - BigInt(balances[0].balanceZat!);
  return { zat: change - net, lastDate: balances[last].date };
}
