'use client';

import Link from 'next/link';
import { useApiQuery } from '@/hooks/useApiQuery';
import { useTheme } from '@/contexts/ThemeContext';
import { categoryColor } from '@/lib/category-colors';
import { getChartColors } from '@/lib/chart-theme';
import type { HashrateStats } from '@/lib/hashrate';
import { Card, CardBody } from '@/components/ui/Card';
import { SectionHeader } from '@/components/ui';
import { InteractiveCompositionBar } from '@/components/pools/InteractiveCompositionBar';
import { OrphanRateDailyChart } from './OrphanRateDailyChart';
import type { DistributionResponse } from './DistributionSection';
import type { OrphanRatesResponse } from './useMiningPools';

const pct = (v: number | null | undefined, d = 2) => (v == null ? '—' : `${(v * 100).toFixed(d)}%`);

function useDistribution() {
  return useApiQuery<DistributionResponse>('/v1/mining/pool-distribution', { period: '30d' });
}

function Kpi({ label, value, detail, href }: { label: string; value: string; detail: string; href: string }) {
  return (
    <Link href={href} className="card p-4 hover:bg-glass-3 transition block">
      <span className="block text-caption font-mono uppercase text-muted mb-2">{label}</span>
      <span className="block text-xl sm:text-2xl font-mono font-semibold tabular-nums text-primary">{value}</span>
      <span className="block mt-1 text-caption text-muted">{detail}</span>
    </Link>
  );
}

/** The four numbers that answer "how is mining right now?" Each links to its detail. */
export function MiningKpiStrip() {
  const stats = useApiQuery<HashrateStats>('/v1/network/stats', undefined, { refreshInterval: 30_000 });
  const orphans = useApiQuery<OrphanRatesResponse>('/v1/mining/orphan-rates', undefined, { refreshInterval: 60_000 });
  const dist = useDistribution();
  const week = orphans.data?.periods?.find(p => p.period === '7d');
  const weekRate = week && !week.unavailableReason ? (week.raceRate !== undefined ? week.raceRate : week.rate) : null;
  const largest = dist.data?.operators?.[0];
  const total = dist.data?.totalBlocks ?? 0;
  const nakamoto = dist.data?.nakamotoCoefficient ?? null;
  return (
    <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 mb-8">
      <Kpi label="Hashrate · 24h" value={stats.data?.mining?.hashrateEstimate ? String(stats.data.mining.networkHashrate ?? '—') : '—'} detail="Estimated from difficulty and block times" href="#metrics" />
      <Kpi label="Orphan rate · 7d" value={pct(weekRate)} detail={week ? `${(week.raceOrphanedBlocks ?? week.orphanedBlocks).toLocaleString()} orphans · ${week.canonicalBlocks.toLocaleString()} blocks` : 'Seen by our observers'} href="/mining/orphans" />
      <Kpi label="Largest operator · 30d" value={largest && total > 0 ? pct(largest.blocks / total, 1) : '—'} detail={largest ? largest.name : 'Share of blocks found'} href="/mining/concentration" />
      <Kpi label="Nakamoto · 30d" value={nakamoto == null ? '—' : String(nakamoto)} detail={nakamoto == null ? 'Operators finding half the blocks' : `${nakamoto === 1 ? 'operator finds' : 'operators find'} over half the blocks`} href="/mining/concentration" />
    </div>
  );
}

/** Hub summary of orphaning: the 60-day chart and a link to the full analysis. */
export function OrphanSummary() {
  return (
    <section id="orphans" className="scroll-mt-36 mb-12">
      <Card><CardBody>
        <SectionHeader card label="Orphan rate" actions={<Link href="/mining/orphans" className="text-caption font-mono text-cipher-gold hover:underline">Full orphan analysis →</Link>} />
        <p className="text-sm text-muted mb-4">How often a block loses the race to a competing block, as seen by our observers. Per-pool rates are in the pools table above.</p>
        <OrphanRateDailyChart />
        <p id="timing" className="scroll-mt-36 text-caption text-muted">
          Windows before and since NU7, orphans by pool, and header time vs first seen are on{' '}
          <Link href="/mining/orphans" className="text-secondary underline underline-offset-4 hover:text-primary">the orphan rate page</Link>; individual forks are on{' '}
          <Link href="/reorgs" className="text-secondary underline underline-offset-4 hover:text-primary">Forks &amp; orphaned blocks</Link>.
        </p>
      </CardBody></Card>
    </section>
  );
}

/** Hub summary of who finds blocks: one operator bar, the Nakamoto coefficient and a link to the detail. */
export function ConcentrationSummary() {
  const { theme } = useTheme();
  const colors = getChartColors(theme);
  const { data, loading } = useDistribution();
  const total = data?.totalBlocks ?? 0;
  const operators = data?.operators ?? [];
  const unknown = data?.unattributedBlocks ?? 0;
  const segments = total > 0 ? [
    ...operators.map(o => ({ key: o.name, label: o.name, percent: (o.blocks / total) * 100, color: categoryColor(o.name, theme), opacity: 0.85,
      hint: `${o.blocks.toLocaleString()} blocks${o.pools.length > 1 ? ` · ${o.pools.join(', ')}` : ''}` })),
    ...(unknown > 0 ? [{ key: 'Unknown', label: 'Unknown', percent: (unknown / total) * 100, color: colors.referenceLine, opacity: 0.6, hint: `${unknown.toLocaleString()} blocks` }] : []),
  ] : [];
  const nakamoto = data?.nakamotoCoefficient ?? null;
  return (
    <section id="distribution" className="scroll-mt-36 mb-12">
      <Card><CardBody>
        <SectionHeader card label="Pool distribution" actions={<Link href="/mining/concentration" className="text-caption font-mono text-cipher-gold hover:underline">Concentration over time →</Link>} />
        {loading && !data ? <div className="h-24" role="status" aria-label="Loading pool distribution" /> : !segments.length ? (
          <p className="text-sm text-muted py-6">Pool distribution is unavailable right now.</p>
        ) : <>
          <p className="text-sm text-muted mb-4">
            Share of {total.toLocaleString()} blocks in the last 30 days by operator, with brands of one company counted together.
            {nakamoto != null && <> {nakamoto === 1 ? 'One operator finds' : <><span className="text-primary font-mono">{nakamoto}</span> operators together find</>} more than half of all blocks.</>}
          </p>
          <div className="relative">
            <InteractiveCompositionBar segments={segments} />
            <span aria-hidden="true" className="absolute top-0 h-3 border-l border-dashed border-primary/60" style={{ left: '50%' }} title="50% of blocks" />
          </div>
        </>}
        <p id="software" className="scroll-mt-36 mt-2 text-caption text-muted">
          <span id="hashrate" className="scroll-mt-36" />
          Each pool&apos;s share over time and the mining software in use are on{' '}
          <Link href="/mining/concentration" className="text-secondary underline underline-offset-4 hover:text-primary">the concentration page</Link>.
        </p>
      </CardBody></Card>
    </section>
  );
}
