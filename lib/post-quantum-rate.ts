/**
 * The post-quantum rate: per UTC day, the share of transparent ZEC in Bonsai
 * coins and the share of shielded ZEC in Ironwood notes, from the pool
 * history (/v1/shielded-pools/history). Pure, so it can be unit-tested.
 */

/** One day of /v1/shielded-pools/history: pool balances in ZEC at the end of the UTC day. */
export interface PoolPoint { date: string; transparent?: number | null; shielded?: number | null; ironwood?: number | null }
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
 * Daily post-quantum rates from the pool history: the share of transparent
 * ZEC held in Bonsai coins (Bonsai coins are part of the transparent pool),
 * and the share of shielded ZEC held in Ironwood notes. Days without the
 * needed balances are skipped rather than drawn as zero, and each line starts
 * the day before its pool first held anything.
 */
export function buildRates(history: PoolHistory | null | undefined): { bonsai: RatePoint[]; ironwood: RatePoint[] } {
  const points = history?.points ?? [];
  const bonsaiZat = new Map((history?.postQuantum ?? []).map(p => [p.date, Number(p.zat) / 1e8]));
  const bonsai: RatePoint[] = [];
  const ironwood: RatePoint[] = [];
  for (const p of points) {
    const t = Date.parse(`${p.date}T00:00:00Z`);
    const pq = bonsaiZat.get(p.date);
    if (pq !== undefined && typeof p.transparent === 'number' && p.transparent > 0) bonsai.push({ date: p.date, t, pct: (pq / p.transparent) * 100 });
    if (typeof p.ironwood === 'number' && typeof p.shielded === 'number' && p.shielded > 0) ironwood.push({ date: p.date, t, pct: (p.ironwood / p.shielded) * 100 });
  }
  return { bonsai: fromFirstHolding(bonsai), ironwood: fromFirstHolding(ironwood) };
}

/** Drops the zero days before the pool held anything, keeping one so the line starts from zero. */
function fromFirstHolding(points: RatePoint[]): RatePoint[] {
  const first = points.findIndex(p => p.pct > 0);
  return first < 0 ? [] : points.slice(Math.max(0, first - 1));
}

