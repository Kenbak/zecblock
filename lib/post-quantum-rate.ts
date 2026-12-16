/**
 * The post-quantum rate: per UTC day, the share of transparent ZEC in Bonsai
 * coins, from the pool history (/v1/shielded-pools/history). Pure, so it can be unit-tested.
 */

/** One day of /v1/shielded-pools/history: pool balances in ZEC at the end of the UTC day. */
export interface PoolPoint { date: string; transparent?: number | null }
export interface PoolHistory { points?: PoolPoint[]; postQuantum?: { date: string; zat: string }[] | null }
export interface RatePoint { date: string; t: number; pct: number }

/** Shares can be tiny (Bonsai) or large (Ironwood); keep a readable number of digits for both. */
export function formatRate(pct: number | null): string {
  if (pct === null || !Number.isFinite(pct)) return '—';
  if (pct === 0) return '0%';
  if (pct >= 10) return `${pct.toLocaleString('en-US', { maximumFractionDigits: 1 })}%`;
  if (pct >= 1) return `${pct.toLocaleString('en-US', { maximumFractionDigits: 2 })}%`;
  if (pct < 0.0001) return '<0.0001%';
  return `${pct.toLocaleString('en-US', { maximumSignificantDigits: 2 })}%`;
}

/**
 * Daily post-quantum rate: the share of transparent ZEC held in Bonsai coins
 * (Bonsai coins are part of the transparent pool). Days without the needed
 * balances are skipped rather than drawn as zero, and the line starts the
 * day before the first Bonsai coin. Ironwood is not counted: it is not
 * post-quantum sound yet.
 */
export function buildBonsaiRate(history: PoolHistory | null | undefined): RatePoint[] {
  const bonsaiZat = new Map((history?.postQuantum ?? []).map(p => [p.date, Number(p.zat) / 1e8]));
  const points: RatePoint[] = [];
  for (const p of history?.points ?? []) {
    const pq = bonsaiZat.get(p.date);
    if (pq !== undefined && typeof p.transparent === 'number' && p.transparent > 0) {
      points.push({ date: p.date, t: Date.parse(`${p.date}T00:00:00Z`), pct: (pq / p.transparent) * 100 });
    }
  }
  return fromFirstHolding(points);
}

/** Drops the zero days before the pool held anything, keeping one so the line starts from zero. */
function fromFirstHolding(points: RatePoint[]): RatePoint[] {
  const first = points.findIndex(p => p.pct > 0);
  return first < 0 ? [] : points.slice(Math.max(0, first - 1));
}

