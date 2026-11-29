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
  status: 'ok' | 'stale'; staleReason: string | null; entity: string; from: string; to: string;
  coverage: { fromDate: string; throughDate: string; throughHeight: number; throughTime: number };
  days: DailyDay[];
}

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
    if (same.some(d => d.coverage === 'none')) return { ...first, coverage: 'none', depositsZat: null, withdrawalsZat: null, depositCount: null, withdrawalCount: null };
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

/** Whole ZEC with thousands separators; exact decimals are in title text. */
export function formatZec(zat: bigint, { signed = false } = {}) {
  const neg = zat < BigInt(0), abs = neg ? -zat : zat;
  const whole = (abs + BigInt(50000000)) / BigInt(100000000); // half-up to whole ZEC
  const text = `${whole.toLocaleString('en-US')} ZEC`;
  return neg ? `−${text}` : signed && zat > BigInt(0) ? `+${text}` : text;
}

export function exactZec(zat: bigint | string) {
  const v = BigInt(zat), neg = v < BigInt(0), abs = neg ? -v : v;
  const frac = (abs % BigInt(100000000)).toString().padStart(8, '0').replace(/0+$/, '');
  return `${neg ? '−' : ''}${(abs / BigInt(100000000)).toLocaleString('en-US')}${frac ? `.${frac}` : ''} ZEC`;
}
