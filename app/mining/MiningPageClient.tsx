'use client';
import { useState } from 'react';
import Link from 'next/link';
import { BarChart, Bar, XAxis, YAxis, CartesianGrid, ResponsiveContainer } from 'recharts';
import { readApiData } from '@/lib/api-client';
import { miningDateAxis } from '@/lib/utils';
import { ChartSkeleton } from '@/components/ui/Skeleton';
import { ChartLegend } from '@/components/charts/ChartLegend';
import { ChartTooltip as Tooltip } from '@/components/charts/ChartTooltip';
import { getApiUrl, NETWORK } from '@/lib/api-config';
import { useTheme } from '@/contexts/ThemeContext';
import { getChartColors } from '@/lib/chart-theme';
import { Card, CardBody } from '@/components/ui/Card';
import { PageHeader, SectionHeader } from '@/components/ui';
import { ChartCard } from '@/components/network/ChartCard';
import { PageSectionNav } from '@/components/PageSectionNav';
import { MiningMetricsChart } from '@/components/network/MiningMetricsChart';
import { NetworkHashrateChart } from '@/components/network/NetworkHashrateChart';
import { DifficultyStabilityChart } from '@/components/network/DifficultyStabilityChart';
import { zatToZec } from '@/lib/format-numbers';
import { useUrlState } from '@/lib/use-url-state';
import { ExportButton } from '@/components/ExportButton';
import { zatToZecString } from '@/lib/csv';
import { objectRowsCsv } from '@/components/charts/PanelShareControl';
import { SegmentedToggle } from '@/components/ui/SegmentedToggle';
import { PERIODS, PeriodSelector, type Period } from '@/components/mining/periods';
import { PoolsTable, type ColumnSet } from '@/components/mining/PoolsTable';
import { PoolLandscapeChart } from '@/components/mining/PoolLandscapeChart';
import { useMiningPools, type PoolRank } from '@/components/mining/useMiningPools';
import { MiningKpiStrip, OrphanSummary, ConcentrationSummary } from '@/components/mining/MiningSummaries';
import { NOINDEX_POOL_SLUGS, POOL_PAGE_NAMES, QUALITY_SLUGS } from '@/lib/zcashmining';
import type { QualitySnapshot } from '@/lib/zcashmining-server';
import { useEffect } from 'react';

const SECTIONS = [
  { id: 'ranking', label: 'Pools' },
  { id: 'metrics', label: 'Network' },
  { id: 'orphans', label: 'Orphan rate' },
  { id: 'distribution', label: 'Distribution' },
  { id: 'economics', label: 'Block economics' },
  { id: 'behavior', label: 'Reward spending' },
  { id: 'methodology', label: 'Methodology' },
] as const;

interface BehaviorPoint {
  date: string;
  earnedZat: string;
  spentZat: string;
  heldZat: string;
  sellRatio: number;
}

interface BehaviorSummary {
  totalEarnedZat: string;
  totalSpentZat: string;
  totalHeldZat: string;
  overallSellRatio: number;
}

function formatZec(zatStr: string | number): string {
  const zat = typeof zatStr === 'string' ? parseInt(zatStr) : zatStr;
  if (isNaN(zat)) return '0';
  const zec = zatToZec(zat);
  if (zec >= 1000) return `${(zec / 1000).toFixed(1)}K`;
  if (zec >= 1) return zec.toFixed(2);
  return zec.toFixed(4);
}

const COLUMN_SETS = [
  { id: 'quality', label: 'Quality' },
  { id: 'production', label: 'Blocks' },
  { id: 'orphans', label: 'Orphans' },
] as const;

/** The one table of pools, with three column sets; the landscape chart above it shows the same rows. */
function PoolsSection({ quality }: { quality: QualitySnapshot }) {
  const [set, setSet] = useUrlState<ColumnSet>('rank', 'quality', ['quality', 'production', 'orphans'] as const);
  const [period, setPeriod] = useUrlState<Period>('ranking', '7d', PERIODS);
  const { rows, totalBlocks, rankingLoading } = useMiningPools(quality, period);
  const ranking = rows.flatMap(r => (r.production ? [r.production] : []));
  return (
    <section id="ranking" className="scroll-mt-36 mb-12">
      <Card>
        <CardBody>
          <SectionHeader card label="Mining pools" actions={<SegmentedToggle options={COLUMN_SETS} value={set} onChange={setSet} />} />
          <p className="text-sm text-muted mb-4 max-w-3xl">
            Pick a pool by how well it is run, how many blocks it finds and how often its blocks are orphaned.
            Open any pool for its full score breakdown and history.
          </p>
          <PoolLandscapeChart rows={rows} period={period} />
          {/* One toolbar for every column set, so nothing above the table moves when the set changes. */}
          <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
            <PeriodSelector value={period} onChange={setPeriod} />
            <ExportButton
              type="csv"
              data={ranking}
              filename={`zecblock-pool-ranking-${period}`}
              csvHeaders={['Rank', 'Pool', 'Payout address', 'Region', 'Blocks', 'Share (fraction of blocks)', 'Average block interval (s)', 'Total fees (ZEC)', 'Operator']}
              csvMapper={(pool: PoolRank) => [
                String(pool.rank), pool.name, pool.address ?? '', pool.region ?? '', String(pool.blocks), String(pool.share),
                String(pool.avgBlockInterval ?? ''), zatToZecString(pool.totalFeesZat), pool.operator ?? '',
              ]}
            />
          </div>
          <PoolsTable rows={rows} set={set} period={period} loading={rankingLoading} quality={quality} totalBlocks={totalBlocks} />
          {NETWORK === 'mainnet' && (
            <details className="mt-4 border-t border-cipher-border pt-4">
              <summary className="cursor-pointer text-sm font-medium text-primary">All rated mining pools</summary>
              <nav aria-label="Mining pool profiles" className="mt-3 flex flex-wrap gap-x-5 gap-y-2 text-sm">
                {Object.keys(QUALITY_SLUGS).filter(slug => !NOINDEX_POOL_SLUGS.has(slug)).sort().map(slug => (
                  <Link key={slug} href={`/mining/pool/${slug}`} prefetch={false} className="text-secondary hover:underline">
                    {POOL_PAGE_NAMES[slug]}
                  </Link>
                ))}
              </nav>
            </details>
          )}
        </CardBody>
      </Card>
    </section>
  );
}

function MinerBehaviorSection() {
  const { theme } = useTheme();
  const colors = getChartColors(theme);
  const [period, setPeriod] = useUrlState<Period>('behavior', '30d', PERIODS);
  const [series, setSeries] = useState<BehaviorPoint[]>([]);
  const [summary, setSummary] = useState<BehaviorSummary | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [coverage, setCoverage] = useState<{ firstDate: string; lastDate: string; refreshedAt: string | null; freshness: 'current' | 'stale' | 'unknown' } | null>(null);
  const [loading, setLoading] = useState(true);
  const currency = NETWORK === 'mainnet' ? 'ZEC' : 'TAZ';

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setSeries([]);
    setSummary(null);
    setMessage(null);
    setCoverage(null);
    fetch(`${getApiUrl()}/v1/mining/miner-behavior?period=${period}`, { signal: controller.signal })
      .then(async response => {
        if (!response.ok) throw new Error('Miner behavior unavailable');
        return readApiData(response);
      })
      .then(data => {
        if (controller.signal.aborted) return;
        if (!data || !Array.isArray(data.series)) throw new Error('Invalid miner behavior response');
        setSeries(data.series);
        setSummary(data.series.length ? data.summary || null : null);
        setCoverage(data.coverage || null);
        setMessage(data.series.length ? null : data.message || 'No miner reward spending snapshots are available for this period.');
      })
      .catch(() => {
        if (!controller.signal.aborted) setMessage('Miner behavior data is temporarily unavailable. Try again later.');
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [period]);

  const chartData = series.map(p => ({
    date: p.date,
    earned: zatToZec(parseInt(p.earnedZat)),
    spent: zatToZec(parseInt(p.spentZat)),
    held: zatToZec(parseInt(p.heldZat)),
    sellRatio: p.sellRatio * 100,
  }));

  return (
    <section id="behavior" className="scroll-mt-36 mb-12 animate-fade-in-up stagger-5">
      <div className="mb-4">
        <div className="flex items-center justify-between gap-3 flex-wrap">
          <div className="flex items-center gap-2">
            <span className="text-xs text-muted font-mono uppercase tracking-widest opacity-50">{'>'}</span>
            <h2 className="text-lg font-semibold font-sans text-primary">Miner Behavior</h2>
          </div>
          <Link
            href="/zodl"
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-cipher-border bg-glass-3 text-caption font-mono text-secondary hover:text-primary hover:border-cipher-yellow/40 transition"
          >
            ZODL leaderboard
            <span className="opacity-60">→</span>
          </Link>
        </div>
        <p className="text-xs text-secondary mt-1 font-sans">
          Spending of attributed miner payout outputs, grouped by the date the reward was earned. A movement means
          an output was spent; it does not prove a sale. The{' '}
          <Link href="/zodl" className="text-cipher-gold hover:underline">ZODL leaderboard</Link> breaks each pool&apos;s spending down by destination (shielded vs. exchange vs. transparent).
        </p>
      </div>

      {summary && (
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 mb-6">
          <Card>
            <CardBody className="py-3">
              <p className="text-caption font-mono text-muted uppercase mb-1">Total Earned</p>
              <p className="text-lg font-semibold font-mono tabular-nums text-primary">
                {formatZec(summary.totalEarnedZat)} {currency}
              </p>
            </CardBody>
          </Card>
          <Card>
            <CardBody className="py-3">
              <p className="text-caption font-mono text-muted uppercase mb-1">Total Moved</p>
              <p className="text-lg font-semibold font-mono tabular-nums text-cipher-orange">
                {formatZec(summary.totalSpentZat)} {currency}
              </p>
            </CardBody>
          </Card>
          <Card>
            <CardBody className="py-3">
              <p className="text-caption font-mono text-muted uppercase mb-1">Still Held</p>
              <p className="text-lg font-semibold font-mono tabular-nums text-cipher-green">
                {formatZec(summary.totalHeldZat)} {currency}
              </p>
            </CardBody>
          </Card>
          <Card>
            <CardBody className="py-3">
              <p className="text-caption font-mono text-muted uppercase mb-1">Moved Ratio</p>
              <p className="text-lg font-semibold font-mono tabular-nums text-primary">
                {(summary.overallSellRatio * 100).toFixed(1)}%
              </p>
            </CardBody>
          </Card>
        </div>
      )}

      <ChartCard
        title="Miner earned vs moved"
        share={{ title: `Zcash miner rewards earned vs moved (${period})`, fileName: `zecblock-miner-earned-vs-moved-${period}`, csv: () => objectRowsCsv(chartData) }}
        height={320}
        controls={<PeriodSelector value={period} onChange={setPeriod} />}
      >
        {loading ? (
          <ChartSkeleton height={320} />
        ) : message || !chartData.length ? (
          <div className="flex items-center justify-center h-[320px]">
            <div className="text-center">
              <p className="text-sm text-muted font-mono">{message || 'No miner reward spending snapshots are available for this period.'}</p>
            </div>
          </div>
        ) : (
          <ResponsiveContainer initialDimension={{ width: 500, height: 300 }} width="100%" height={320}>
            <BarChart data={chartData}>
              <CartesianGrid vertical={false} stroke={colors.gridStroke} />
              <XAxis tickLine={false} axisLine={false}
                dataKey="date"
                stroke={colors.axis}
                tick={{ fill: colors.axis, fontSize: 12 }}
                minTickGap={32}
                {...miningDateAxis(period, chartData.map(point => point.date))}
              />
              <YAxis tickLine={false} axisLine={false}
                stroke={colors.axis}
                tick={{ fill: colors.axis, fontSize: 12 }}
                tickFormatter={(v: number) => `${v.toFixed(0)}`}
                label={{ value: currency, angle: -90, position: 'insideLeft', fill: colors.axis, fontSize: 12 }}
              />
              <Tooltip
                cursor={{ fill: 'rgba(255,255,255,0.03)' }}
                contentStyle={{
                  backgroundColor: colors.tooltipBg,
                  border: `1px solid ${colors.tooltipBorder}`,
                  borderRadius: 8,
                  fontSize: 12,
                  fontFamily: 'var(--font-geist-mono), monospace',
                }}
                itemStyle={{ color: colors.tooltipText }}
                labelStyle={{ color: colors.tooltipText, marginBottom: 4 }}
                formatter={(value, name) => {
                  const label = name === 'earned' ? 'Earned' : name === 'spent' ? 'Moved' : 'Held';
                  return [`${Number(value).toFixed(2)} ${currency}`, label];
                }}
                labelFormatter={(label) => String(label)}
              />
              <ChartLegend
                formatter={(value) => value === 'earned' ? 'Earned' : value === 'spent' ? 'Moved' : 'Held'}
              />
              <Bar dataKey="earned" fill={colors.gold} fillOpacity={0.3} stroke={colors.gold} />
              <Bar dataKey="spent" fill={colors.deshielding} fillOpacity={0.7} />
              <Bar dataKey="held" fill={colors.orchard} fillOpacity={0.7} />
            </BarChart>
          </ResponsiveContainer>
        )}
      </ChartCard>
      {coverage && series.length > 0 && (
        <p className="text-caption text-muted mt-3">
          Available reward dates: {coverage.firstDate}–{coverage.lastDate}.
          {coverage.refreshedAt && ` Oldest snapshot refresh: ${new Date(coverage.refreshedAt).toLocaleString(undefined, { timeZone: 'UTC' })} UTC.`}
          {coverage.freshness === 'stale' && ' Some snapshots are more than 48 hours old.'}
        </p>
      )}
    </section>
  );
}

export default function MiningPageClient({ quality }: { quality: QualitySnapshot }) {
  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 sm:py-12 overflow-x-hidden">
      <PageHeader
        eyebrow="MINING"
        title="Zcash Mining"
        subtitle="Compare Zcash mining pools by quality, blocks found and orphan rate, and see how hashrate, orphaning and block production are changing across the network."
      />

      <MiningKpiStrip />

      <PageSectionNav sections={SECTIONS} ariaLabel="Mining sections" />

      <PoolsSection quality={quality} />

      <section id="metrics" className="scroll-mt-36 mb-12 space-y-6">
        <NetworkHashrateChart />
        <DifficultyStabilityChart />
      </section>

      <OrphanSummary />
      <ConcentrationSummary />
      <section id="economics" className="scroll-mt-36 mb-12"><MiningMetricsChart /></section>
      <MinerBehaviorSection />

      <section id="methodology" className="scroll-mt-36 mb-8">
        <details className="group rounded-lg border border-cipher-border overflow-hidden"><summary className="list-none p-5 sm:p-6 cursor-pointer hover:bg-glass-3 text-sm font-mono flex justify-between">Mining data &amp; attribution<span aria-hidden="true" className="group-open:rotate-90">›</span></summary><div className="p-5 sm:p-6 border-t border-cipher-border">
          <h2 className="text-sm font-semibold font-mono text-secondary mb-3 lowercase tracking-tight">
            About Mining Pool Data
          </h2>
          <div className="space-y-3 text-sm text-muted leading-relaxed">
            <p>
              Zcash is secured by Equihash proof-of-work mining with a block target set by the active network upgrade.
              Pool attribution uses corroborated coinbase payout addresses and recognized public
              pool tags, cross-checked against ZecMiningPool’s network feed. A pool may use
              multiple addresses or a shielded payout. Software markers do not establish pool
              identity, and unidentified miners remain unattributed.
            </p>
            <p>
              Miner behavior tracks transparent coinbase outputs paid to the tracked miner address.
              Shielded rewards and outputs to other payout addresses are outside this measure.
              It records whether those tracked outputs have been spent or remain unspent.
              This is a moved-versus-unspent measure; destination analysis
              is required before describing a movement as shielding, exchange transfer, or sale.
            </p>
          </div>
        </div></details>
      </section>
      <nav aria-label="Related mining analysis" className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3">{[{href:'/research/zcash-blocks-by-mining-pool',title:'Blocks by mining pool',text:'Find the blocks each pool mined, on the site or the API.'},{href:'/mining/orphans',title:'Orphan rate',text:'Orphans by window, pool and day, and header timing.'},{href:'/mining/concentration',title:'Pool concentration',text:'Operator share over time and mining software.'},...(NETWORK === 'mainnet' ? [{href:'/governance/sapling-pause-miner-poll',title:'Sapling pause miner poll',text:'How pools vote on pausing Sapling withdrawals, block by block.'}] : []),{href:'/zodl',title:'Miner rewards',text:'Observe the first move of mined rewards.'},{href:'/reorgs',title:'Forks & reorgs',text:'Inspect observed reorgs and competing blocks.'}].map(l=><Link key={l.href} href={l.href} className="border border-cipher-border rounded-lg p-4 hover:bg-glass-3"><span className="text-sm font-mono">{l.title} →</span><span className="block mt-2 text-xs text-muted">{l.text}</span></Link>)}</nav>
    </div>
  );
}
