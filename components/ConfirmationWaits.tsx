'use client';

import { useRef } from 'react';
import { ComposedChart, Area, Line, XAxis, YAxis, CartesianGrid, ResponsiveContainer } from 'recharts';
import { ChartTooltip as Tooltip } from '@/components/charts/ChartTooltip';
import { PanelShareControl, objectRowsCsv } from '@/components/charts/PanelShareControl';
import { ChartWatermark } from '@/components/ChartWatermark';
import { Card, CardBody } from '@/components/ui/Card';
import { MetricCard } from '@/components/ui/MetricCard';
import { PeriodPillTags } from '@/components/ui/PeriodPillTags';
import { SectionHeader } from '@/components/ui/SectionHeader';
import { ChartSkeleton } from '@/components/ui/Skeleton';
import { useTheme } from '@/contexts/ThemeContext';
import { useApiQuery } from '@/hooks/useApiQuery';
import { CHART_DATE_AXIS, getChartColors } from '@/lib/chart-theme';
import {
  FEE_BUCKET_LABELS, KIND_LABELS, READY_DAYS, feeEffect, formatWait,
  type ConfirmationWaits as Waits, type WaitStats,
} from '@/lib/confirmation-waits';
import { useUrlState } from '@/lib/use-url-state';
import { formatDateLabelUTC } from '@/lib/utils';

const PERIODS = ['7d', '30d', '90d'] as const;
type Period = typeof PERIODS[number];
const DAYS: Record<Period, number> = { '7d': 7, '30d': 30, '90d': 90 };

/** Shared horizontal scale for the dot-and-whisker rows of one panel. */
function WaitRow({ label, stats, max }: { label: string; stats: WaitStats; max: number }) {
  const { p10, median, p90 } = stats.waitSeconds;
  const pos = (v: number) => `${Math.min(100, (v / max) * 100)}%`;
  return (
    <li className="grid grid-cols-[minmax(0,9rem)_minmax(0,1fr)_3.5rem] items-center gap-3 py-1.5">
      <span className="text-xs text-secondary truncate" title={label}>{label}</span>
      <span className="relative h-3" aria-hidden="true">
        <span className="absolute inset-x-0 top-1/2 h-px bg-cipher-border" />
        {p10 != null && p90 != null && (
          <span className="absolute top-1/2 h-1 -translate-y-1/2 rounded-full bg-muted/40" style={{ left: pos(p10), width: `calc(${pos(p90)} - ${pos(p10)})` }} />
        )}
        {median != null && (
          <span className="absolute top-1/2 w-2.5 h-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-cipher-gold" style={{ left: pos(median) }} />
        )}
      </span>
      <span className="text-xs font-mono tabular-nums text-right text-primary">
        {median != null ? formatWait(median) : <span className="text-muted" title={`${stats.transactions} measured, too few for percentiles`}>few</span>}
      </span>
      <span className="sr-only">
        {median != null ? `${label}: median ${median} seconds, 10th to 90th percentile ${p10} to ${p90} seconds, ${stats.transactions} transactions.` : `${label}: ${stats.transactions} transactions, too few for percentiles.`}
      </span>
    </li>
  );
}

function Breakdown({ title, rows, max }: { title: string; rows: Array<[string, WaitStats]>; max: number }) {
  const shown = rows.filter(([, s]) => s.transactions > 0);
  if (shown.length === 0) return null;
  return (
    <div>
      <div className="text-caption font-mono text-muted tracking-wider uppercase mb-1">{title}</div>
      <ul>{shown.map(([label, stats]) => <WaitRow key={label} label={label} stats={stats} max={max} />)}</ul>
    </div>
  );
}

function ClearanceBar({ overall }: { overall: WaitStats }) {
  const total = overall.nextBlock.denominator;
  if (!total) return null;
  const first = overall.nextBlock.numerator;
  const second = overall.withinTwoBlocks.numerator - first;
  const later = total - overall.withinTwoBlocks.numerator;
  const parts = [
    { label: 'Next block', n: first, cls: 'bg-cipher-green' },
    { label: '2nd block', n: second, cls: 'bg-cipher-yellow' },
    { label: '3rd or later', n: later, cls: 'bg-cipher-orange' },
  ];
  return (
    <div>
      <div className="flex h-2 rounded-full overflow-hidden bg-cipher-border/40" role="img"
        aria-label={parts.map((p) => `${p.label} ${Math.round((p.n / total) * 100)}%`).join(', ')}>
        {parts.map((p) => p.n > 0 && <span key={p.label} className={p.cls} style={{ width: `${(p.n / total) * 100}%` }} />)}
      </div>
      <div className="flex flex-wrap gap-x-4 gap-y-1 text-caption text-muted mt-2">
        {parts.map((p) => (
          <span key={p.label}><span aria-hidden="true" className={`inline-block w-2 h-2 rounded-sm align-middle mr-1.5 ${p.cls}`} />{p.label} {Math.round((p.n / total) * 100)}%</span>
        ))}
      </div>
    </div>
  );
}

function feeCopy(effect: ReturnType<typeof feeEffect>): { value: string; hint: string } {
  if (effect === 'none') return { value: 'None seen', hint: 'Higher fees were not mined sooner' };
  if (effect === 'faster') return { value: 'Faster', hint: 'Higher fees were mined sooner' };
  if (effect === 'unclear') return { value: 'Mixed', hint: 'No clear difference by fee' };
  return { value: '—', hint: 'Too few transactions to compare' };
}

export function ConfirmationWaits() {
  const { theme } = useTheme();
  const colors = getChartColors(theme);
  const panelRef = useRef<HTMLDivElement>(null);
  const [period, setPeriod] = useUrlState<Period>('waits', '7d', PERIODS);
  const { data, loading, error } = useApiQuery<Waits>('/v1/mempool/waits', { days: DAYS[period] }, { refreshInterval: 300_000 });

  const header = (
    <SectionHeader
      card
      label="CONFIRMATION_WAITS"
      // While another period loads, the old data stays on screen: offer no export for it.
      actions={data?.ready && data.window.days === DAYS[period] ? (
        <div className="flex flex-wrap items-center gap-1">
          <PeriodPillTags aria-label="Confirmation wait range" value={period} onChange={setPeriod}
            options={PERIODS.map((value) => ({ key: value, label: value.toUpperCase() }))} />
          <PanelShareControl title={`Zcash confirmation waits (${period})`} fileName={`zecblock-confirmation-waits-${period}`}
            csv={() => objectRowsCsv(data.points.map(({ date, transactions, p10Seconds, medianSeconds, p90Seconds, nextBlockPct }) => ({ date, transactions, p10Seconds, medianSeconds, p90Seconds, nextBlockPct })))}
            panelRef={panelRef} />
        </div>
      ) : undefined}
    />
  );

  if (loading && !data) {
    return <div id="waits"><Card><CardBody>{header}<ChartSkeleton height={228} /></CardBody></Card></div>;
  }
  if (!data) {
    return (
      <div id="waits"><Card><CardBody>{header}
        <p role="status" className="text-sm text-muted">{error ? 'Confirmation waits are unavailable right now.' : 'No confirmation waits yet.'}</p>
      </CardBody></Card></div>
    );
  }
  if (!data.ready) {
    const remaining = Math.max(1, READY_DAYS - data.completeDays);
    return (
      <div id="waits"><Card><CardBody>{header}
        <p className="text-sm text-secondary">How long transactions wait before they are mined, measured by ZecBlock’s own nodes.</p>
        <p role="status" className="text-sm text-muted mt-2">
          {data.recordingSince
            ? `Collecting history: ${data.completeDays} of ${READY_DAYS} days recorded, ready in about ${remaining} ${remaining === 1 ? 'day' : 'days'}.`
            : 'Collecting history. Results appear after seven full days of recording.'}
        </p>
      </CardBody></Card></div>
    );
  }

  const { overall } = data.totals;
  const fee = feeCopy(feeEffect(data.totals));
  const points = data.points.map((p) => ({
    date: p.date,
    median: p.medianSeconds,
    range: p.p10Seconds != null && p.p90Seconds != null ? [p.p10Seconds, p.p90Seconds] : null,
  }));
  const usable = points.some((p) => p.median != null);
  const allStats = [...Object.values(data.totals.byFeePerAction), ...Object.values(data.totals.byKind)];
  const max = Math.max(30, ...allStats.map((s) => s.waitSeconds.p90 ?? 0)) * 1.1;
  const feeRows = (Object.keys(FEE_BUCKET_LABELS) as Array<keyof typeof FEE_BUCKET_LABELS>)
    .map((k) => [FEE_BUCKET_LABELS[k], data.totals.byFeePerAction[k]] as [string, WaitStats]);
  const kindRows = (Object.keys(KIND_LABELS) as Array<keyof typeof KIND_LABELS>)
    .map((k) => [KIND_LABELS[k], data.totals.byKind[k]] as [string, WaitStats]);
  const blocks = data.coverage.blocks;

  return (
    <div ref={panelRef} id="waits">
      <Card><CardBody>
        {header}
        <p className="text-caption text-muted mb-4">
          Time from a transaction reaching ZecBlock’s nodes to its block reaching them · {data.window.days} completed UTC days and today
        </p>
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mb-6">
          <MetricCard size="compact" label="Typical wait" value={formatWait(overall.waitSeconds.median)} hint="Median" />
          <MetricCard size="compact" label="Next block" value={overall.nextBlock.pct == null ? '—' : `${Math.round(overall.nextBlock.pct)}%`}
            hint={overall.withinTwoBlocks.pct == null ? undefined : `${Math.round(overall.withinTwoBlocks.pct)}% within two`} accent="green" />
          <MetricCard size="compact" label="9 in 10 under" value={formatWait(overall.waitSeconds.p90)} hint="90th percentile" />
          <MetricCard size="compact" label="Paying more" value={fee.value} hint={fee.hint} />
        </div>

        {usable && (
          <>
            <ResponsiveContainer width="100%" height={200} initialDimension={{ width: 400, height: 200 }}>
              <ComposedChart data={points} margin={{ top: 12, right: 8, left: 0, bottom: 0 }}>
                <CartesianGrid vertical={false} stroke={colors.gridStroke} />
                <XAxis dataKey="date" tickFormatter={formatDateLabelUTC} {...CHART_DATE_AXIS} tick={{ fill: colors.axis, fontSize: 12 }} tickLine={false} axisLine={false} />
                <YAxis width={44} tickCount={4} tickFormatter={(v) => `${v}s`} tick={{ fill: colors.axis, fontSize: 12 }} tickLine={false} axisLine={false} domain={[0, 'auto']} />
                <Tooltip
                  labelFormatter={(label) => new Date(String(label)).toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric', timeZone: 'UTC' })}
                  contentStyle={{ background: colors.tooltipBg, border: `1px solid ${colors.tooltipBorder}`, color: colors.tooltipText, fontSize: 12 }}
                  formatter={(value, name) => [Array.isArray(value) ? value.map((v) => formatWait(Number(v))).join('–') : formatWait(Number(value)), name]}
                />
                <Area type="linear" dataKey="range" name="P10–P90" stroke="none" fill={colors.transparent} fillOpacity={0.22} connectNulls={false} isAnimationActive={false} />
                <Line type="linear" dataKey="median" name="Median" stroke={colors.gold} strokeWidth={2} dot={points.length === 1} connectNulls={false} isAnimationActive={false} />
              </ComposedChart>
            </ResponsiveContainer>
            <ChartWatermark />
            <div className="flex flex-wrap gap-x-4 gap-y-1 text-caption text-muted mt-2 mb-6">
              <span><span aria-hidden="true" className="inline-block w-3 h-0.5 bg-cipher-gold align-middle mr-1.5" />Daily median</span>
              <span><span aria-hidden="true" className="inline-block w-3 h-2 bg-muted/30 align-middle mr-1.5" />P10–P90</span>
            </div>
          </>
        )}

        <div className="mb-6"><ClearanceBar overall={overall} /></div>

        <div className="grid md:grid-cols-2 gap-6">
          <Breakdown title="By fee" rows={feeRows} max={max} />
          <Breakdown title="By type" rows={kindRows} max={max} />
        </div>
        <p className="text-caption text-muted mt-3">Dot: median · bar: 10th–90th percentile. Fees are per ZIP 317 logical action, estimated.</p>

        <details className="mt-4 text-caption text-muted">
          <summary className="cursor-pointer hover:text-secondary">Method and coverage</summary>
          <p className="mt-2 leading-relaxed">{data.methodology}</p>
          <p className="mt-2">
            {overall.transactions.toLocaleString()} transactions measured in {blocks.covered.toLocaleString()} of {blocks.total.toLocaleString()} blocks.
            {data.coverage.observers.recordingNow > 0 ? ` ${data.coverage.observers.recordingNow} of our nodes recording now.` : ''}
          </p>
        </details>
      </CardBody></Card>
    </div>
  );
}
