'use client';

import { useApiQuery } from '@/hooks/useApiQuery';
import { useTheme } from '@/contexts/ThemeContext';
import { getChartColors } from '@/lib/chart-theme';

interface PoolDay { date: string; canonicalBlocks: number; orphanedBlocks: number; raceOrphanedBlocks?: number; lateOrphanedBlocks?: number; partial?: boolean }
interface DailyByPool { days: { date: string; partial: boolean }[]; pools?: { pool: string; days: PoolDay[] }[] }

export interface OrphanSummary { race: number; late: number; canonical: number }

const DAYS = 30;
/** Fixed colour scale so cells mean the same on every pool page. */
const SCALE_MAX = 0.02;

function shortDate(date: string) {
  return new Date(`${date}T00:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
}

function pct(rate: number) {
  return rate > 0 && rate < 0.0001 ? '<0.01%' : `${(rate * 100).toFixed(2)}%`;
}

function Summary({ summary, reason }: { summary: OrphanSummary | null; reason: string }) {
  if (!summary) return <p className="h-40 flex items-center justify-center text-center text-sm text-muted px-6">{reason}</p>;
  const competing = summary.canonical + summary.race;
  const items = [
    { label: 'Race orphans', value: summary.race.toLocaleString() },
    { label: 'Late blocks', value: summary.late.toLocaleString() },
    { label: 'Canonical', value: summary.canonical.toLocaleString() },
    { label: 'Race rate', value: competing > 0 ? pct(summary.race / competing) : '—' },
  ];
  return (
    <div>
      <dl className="grid grid-cols-2 gap-3">
        {items.map(i => (
          <div key={i.label} className="rounded-xl border border-cipher-border/70 p-3">
            <dt className="text-caption font-mono text-muted uppercase tracking-widest">{i.label}</dt>
            <dd className="font-mono text-lg tabular-nums text-primary mt-1">{i.value}</dd>
          </div>
        ))}
      </dl>
      <p className="mt-2 text-caption text-muted">Totals for the last 30 days, seen by ZecBlock observers.</p>
    </div>
  );
}

/**
 * One cell per UTC day: race-orphan rate of this pool's competing blocks.
 * Days with no blocks are hatched (no data, not zero); today is faded.
 * Falls back to the 30-day totals when the API does not yet split days by pool.
 */
export function PoolOrphanStrip({ names, poolName, summary }: { names: string[]; poolName: string; summary: OrphanSummary | null }) {
  const { theme } = useTheme();
  const colors = getChartColors(theme);
  const { data, loading } = useApiQuery<DailyByPool>('/v1/mining/orphan-rates/daily', { days: DAYS, byPool: true }, { enabled: names.length > 0 });

  if (names.length === 0) {
    return <Summary summary={null} reason={`${poolName} is not attributed separately in ZecBlock's block data, so its orphans are counted under the operator.`} />;
  }
  if (loading && !data) return <div className="h-40" role="status" aria-label="Loading daily orphans" />;
  if (!data?.pools || !data.days?.length) {
    return <Summary summary={summary} reason="ZecBlock orphan data for this pool is unavailable right now." />;
  }

  const byDate = new Map<string, { race: number; late: number; canonical: number }>();
  for (const row of data.pools.filter(p => names.includes(p.pool))) {
    for (const d of row.days) {
      const cur = byDate.get(d.date) ?? { race: 0, late: 0, canonical: 0 };
      cur.race += d.raceOrphanedBlocks ?? d.orphanedBlocks;
      cur.late += d.lateOrphanedBlocks ?? 0;
      cur.canonical += d.canonicalBlocks;
      byDate.set(d.date, cur);
    }
  }
  const cells = data.days.slice(-DAYS).map(day => {
    const v = byDate.get(day.date);
    const competing = v ? v.canonical + v.race : 0;
    return { date: day.date, partial: day.partial, ...v, rate: v && competing > 0 ? v.race / competing : null };
  });
  const totals = cells.reduce((a, c) => ({ race: a.race + (c.race ?? 0), canonical: a.canonical + (c.canonical ?? 0) }), { race: 0, canonical: 0 });
  const empty = colors.grid;

  return (
    <div>
      <div className="grid gap-1" style={{ gridTemplateColumns: `repeat(${cells.length}, minmax(0, 1fr))` }} role="img"
        aria-label={`${poolName} race orphans per UTC day for the last ${cells.length} days: ${totals.race} race orphans against ${totals.canonical.toLocaleString()} canonical blocks.`}>
        {cells.map(c => {
          const title = c.rate === null
            ? `${shortDate(c.date)} UTC · no blocks from this pool`
            : `${shortDate(c.date)} UTC${c.partial ? ' (so far)' : ''} · ${pct(c.rate)} · ${c.race} race, ${c.late ?? 0} late, ${(c.canonical ?? 0).toLocaleString()} canonical`;
          return (
            <span key={c.date} title={title} className="h-10 rounded-sm border border-cipher-border/40"
              style={c.rate === null
                ? { backgroundImage: `repeating-linear-gradient(135deg, ${empty} 0 1px, transparent 1px 4px)` }
                : { backgroundColor: c.race === 0 ? empty : colors.distinctive, opacity: c.race === 0 ? (c.partial ? 0.35 : 0.7) : (0.25 + 0.75 * Math.min(1, c.rate / SCALE_MAX)) * (c.partial ? 0.5 : 1) }} />
          );
        })}
      </div>
      <div className="flex justify-between text-caption font-mono text-muted mt-1" aria-hidden="true">
        <span>{shortDate(cells[0].date)}</span>
        <span>{shortDate(cells[cells.length - 1].date)}</span>
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-caption text-muted" aria-hidden="true">
        <span className="inline-flex items-center gap-1.5"><span className="w-3 h-3 rounded-sm" style={{ backgroundColor: empty, opacity: 0.7 }} />No orphans</span>
        <span className="inline-flex items-center gap-1.5">
          <span className="w-12 h-3 rounded-sm" style={{ backgroundImage: `linear-gradient(90deg, ${colors.distinctive}40, ${colors.distinctive})` }} />race rate to ≥2%
        </span>
        <span className="inline-flex items-center gap-1.5"><span className="w-3 h-3 rounded-sm border border-cipher-border/40" style={{ backgroundImage: `repeating-linear-gradient(135deg, ${empty} 0 1px, transparent 1px 4px)` }} />No blocks</span>
        <span>{totals.race} race orphans · {totals.canonical.toLocaleString()} canonical</span>
      </div>
    </div>
  );
}
