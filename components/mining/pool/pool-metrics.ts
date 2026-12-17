/**
 * Pure helpers for the per-pool page. No fetching here: the page reads
 * zcashmining.net (server-only) and ZecBlock's API, then passes plain data.
 * Unknown values stay `null` with a reason; they are never coerced to 0.
 */
import { QUALITY_SLUGS, type QualityCheckDetail, type QualityPool } from '@/lib/zcashmining';

export interface CheckGroup { key: string; label: string; checks: string[] }

/** The 13 zcashmining.net checks (keys verified against /api/v1/pool/<slug> on 2026-12-15). */
export const CHECK_GROUPS: readonly CheckGroup[] = [
  { key: 'blocks', label: 'Blocks', checks: ['empty', 'orphans'] },
  { key: 'work', label: 'Work & fees', checks: ['refresh', 'efffee', 'minpay'] },
  { key: 'transparency', label: 'Transparency', checks: ['api', 'stratum', 'nodetag', 'pooltag', 'verify'] },
  { key: 'network', label: 'Network health', checks: ['dec', 'shielded', 'shieldpool'] },
];

export interface GroupScore {
  key: string;
  label: string;
  /** Points earned on measured checks. */
  earned: number;
  /** Max of measured checks. */
  measuredMax: number;
  /** Max of checks with no points (not measured): a gap, not a zero. */
  unmeasuredMax: number;
  max: number;
}

export function groupScores(checks: QualityCheckDetail[]): GroupScore[] {
  const byKey = new Map(checks.map(c => [c.check, c]));
  const known = new Set(CHECK_GROUPS.flatMap(g => g.checks));
  const groups = CHECK_GROUPS.map(g => ({ ...g, checks: [...g.checks] }));
  // A check the source adds later still counts somewhere visible.
  const extra = checks.filter(c => !known.has(c.check)).map(c => c.check);
  if (extra.length) groups.push({ key: 'other', label: 'Other', checks: extra });
  return groups.map(g => {
    let earned = 0, measuredMax = 0, unmeasuredMax = 0;
    for (const key of g.checks) {
      const c = byKey.get(key);
      if (!c) continue;
      if (c.points === null) unmeasuredMax += c.max;
      else { earned += Math.max(0, Math.min(c.max, c.points)); measuredMax += c.max; }
    }
    return { key: g.key, label: g.label, earned, measuredMax, unmeasuredMax, max: measuredMax + unmeasuredMax };
  }).filter(g => g.max > 0);
}

export type Measured = { value: number; label: string } | { value: null; reason: string };

/** First decimal number in a highlight value ("3%", "every 5.4 s", "0.75%"). */
function highlightNumber(pool: QualityPool, check: string, pattern: RegExp): Measured {
  const h = pool.highlights.find(x => x.check === check);
  if (!h || !h.value) return { value: null, reason: 'Not reported' };
  const m = h.value.match(pattern);
  if (!m) return { value: null, reason: h.value };
  const value = Number(m[1]);
  return Number.isFinite(value) ? { value, label: h.value } : { value: null, reason: h.value };
}

export const qualityMetric = {
  empty: (p: QualityPool) => highlightNumber(p, 'Empty blocks', /^(\d+(?:\.\d+)?)\s*%$/),
  freshness: (p: QualityPool) => highlightNumber(p, 'Job freshness', /^every\s+(\d+(?:\.\d+)?)\s*s$/i),
  fee: (p: QualityPool) => highlightNumber(p, 'Effective fee', /^(\d+(?:\.\d+)?)\s*%$/),
};

export interface OrphanRow { name: string; canonicalBlocks: number; orphanedBlocks: number; raceOrphanedBlocks?: number; lateOrphanedBlocks?: number }
export interface OrphanTotals { race: number; late: number; canonical: number }

/** Sums our 30-day orphan rows over a pool's registry names; null when none of them appear. */
export function orphanTotals(rows: OrphanRow[] | null, names: string[]): OrphanTotals | null {
  if (!rows || names.length === 0) return null;
  const mine = rows.filter(r => names.includes(r.name));
  if (!mine.length) return null;
  return mine.reduce((a, o) => ({
    race: a.race + (o.raceOrphanedBlocks ?? o.orphanedBlocks),
    late: a.late + (o.lateOrphanedBlocks ?? 0),
    canonical: a.canonical + o.canonicalBlocks,
  }), { race: 0, late: 0, canonical: 0 });
}

/** Race orphans over competing blocks the pool produced, matching the API's raceRate. */
export function raceRate(t: OrphanTotals | null): number | null {
  if (!t || t.canonical + t.race === 0) return null;
  return t.race / (t.canonical + t.race);
}

export function orphanMetric(rows: OrphanRow[] | null, slug: string): Measured {
  const names = QUALITY_SLUGS[slug]?.registry ?? [];
  if (names.length === 0) return { value: null, reason: 'Not attributed separately in ZecBlock data' };
  if (!rows) return { value: null, reason: 'ZecBlock orphan data unavailable' };
  const rate = raceRate(orphanTotals(rows, names));
  return rate === null ? { value: null, reason: 'No blocks in the last 30 days' } : { value: rate * 100, label: formatPercent(rate * 100) };
}

export function formatPercent(value: number) {
  if (value > 0 && value < 0.01) return '<0.01%';
  return `${value.toFixed(value < 10 ? 2 : 1)}%`;
}

export function median(values: number[]): number | null {
  if (!values.length) return null;
  const s = [...values].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

export function formatAge(seconds: number) {
  if (seconds < 90) return `${Math.max(1, Math.round(seconds))} s ago`;
  if (seconds < 5400) return `${Math.round(seconds / 60)} min ago`;
  if (seconds < 172_800) return `${Math.round(seconds / 3600)} h ago`;
  return `${Math.round(seconds / 86_400)} days ago`;
}
