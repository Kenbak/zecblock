'use client';

import { isMainnet } from '@/lib/config';
import Link from 'next/link';
import { useApiQuery } from '@/hooks/useApiQuery';
import { useTheme } from '@/contexts/ThemeContext';
import { getChartColors } from '@/lib/chart-theme';
import { QUALITY_SLUGS } from '@/lib/zcashmining';
import { Card, CardBody } from '@/components/ui/Card';
import { SectionHeader } from '@/components/ui';
import { PoolLogo } from '@/components/PoolLogo';

export interface PoolDay {
  date: string; canonicalBlocks: number; orphanedBlocks: number; raceOrphanedBlocks?: number; lateOrphanedBlocks?: number;
  rate: number | null; raceRate?: number | null; partial: boolean;
}
export interface DailyByPool { days: PoolDay[]; pools?: { pool: string; days: PoolDay[] }[] }

const DAYS = 30;
const MAX_POOLS = 10;
/** Rates at or above this fill a cell completely. */
const SCALE_MAX = 0.03;

const SLUG_BY_NAME = new Map(Object.entries(QUALITY_SLUGS).flatMap(([slug, m]) => m.registry.map(n => [n, slug] as const)));

export const dayRaceRate = (d: PoolDay) => (d.raceRate !== undefined ? d.raceRate : d.rate);
const pct = (v: number | null) => (v == null ? 'no rate' : `${(v * 100).toFixed(2)}%`);
const shortDate = (date: string) => new Date(`${date}T00:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });

/** One row of day cells; colour depth is that day's race orphan rate. */
export function HeatRow({ days, label }: { days: PoolDay[]; label: string }) {
  const { theme } = useTheme();
  const colors = getChartColors(theme);
  return (
    <div className="grid gap-[2px]" style={{ gridTemplateColumns: `repeat(${days.length}, minmax(0, 1fr))` }}>
      {days.map(d => {
        const rate = dayRaceRate(d);
        const race = d.raceOrphanedBlocks ?? d.orphanedBlocks;
        const title = `${label} · ${shortDate(d.date)}${d.partial ? ' (today so far)' : ''}: ${pct(rate)} · ${race} orphans, ${d.lateOrphanedBlocks ?? 0} late, ${d.canonicalBlocks.toLocaleString()} canonical`;
        if (rate == null) {
          return <span key={d.date} title={title} className="h-5 rounded-[2px] border border-dashed border-cipher-border" />;
        }
        const depth = rate === 0 ? 0 : 0.25 + 0.75 * Math.min(rate / SCALE_MAX, 1);
        return (
          <span key={d.date} title={title} className="h-5 rounded-[2px] bg-glass-3"
            style={{ backgroundColor: rate === 0 ? undefined : colors.distinctive, opacity: d.partial ? Math.max(depth, 0.35) * 0.6 : rate === 0 ? 1 : depth }} />
        );
      })}
    </div>
  );
}

/** Pools by UTC day: where orphaning concentrates. Hidden until the API serves per-pool days. */
export function OrphanHeatStrip() {
  const { data } = useApiQuery<DailyByPool>('/v1/mining/orphan-rates/daily', { days: String(DAYS), byPool: 'true' }, { refreshInterval: 300_000 });
  const pools = (data?.pools ?? []).filter(p => p.pool !== 'Unknown').slice(0, MAX_POOLS);
  if (!pools.length) return null;
  const days = pools[0].days;
  return (
    <section id="by-pool" className="scroll-mt-36 mb-12">
      <Card><CardBody>
        <SectionHeader card label="Orphans by pool and day" />
        <p className="text-sm text-muted mb-5">Each cell is one UTC day for one pool, over the last {DAYS} days. Darker means a higher share of that pool&apos;s blocks lost a race. Hover a cell for counts.</p>
        <div className="space-y-2">
          {pools.map(p => {
            const slug = SLUG_BY_NAME.get(p.pool);
            const name = <span className="inline-flex items-center gap-2 font-mono text-xs text-primary truncate"><PoolLogo name={p.pool} />{p.pool}</span>;
            return (
              <div key={p.pool} className="grid grid-cols-[8rem_1fr] sm:grid-cols-[10rem_1fr] items-center gap-3">
                {isMainnet && slug ? <Link href={`/mining/pool/${slug}`} className="hover:text-cipher-gold min-w-0">{name}</Link> : name}
                <HeatRow days={p.days} label={p.pool} />
              </div>
            );
          })}
        </div>
        <div className="mt-3 grid grid-cols-[8rem_1fr] sm:grid-cols-[10rem_1fr] gap-3 text-caption font-mono text-muted">
          <span />
          <span className="flex justify-between"><span>{shortDate(days[0].date)}</span><span>Today</span></span>
        </div>
        <p className="mt-3 text-caption text-muted">Empty cell: no orphans that day. Dashed: no rate (no canonical blocks or incomplete history). Faded: today so far. Top {MAX_POOLS} pools by blocks found.</p>
      </CardBody></Card>
    </section>
  );
}
