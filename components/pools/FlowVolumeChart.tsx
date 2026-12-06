'use client';
import { ChartSkeleton } from '@/components/ui/Skeleton';

import { useMemo, useState } from 'react';
import {
  ComposedChart,
  Bar,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  ResponsiveContainer,
  ReferenceLine,
} from 'recharts';
import { ChartLegend } from '@/components/charts/ChartLegend';
import { ChartTooltip as Tooltip } from '@/components/charts/ChartTooltip';
import { useTheme } from '@/contexts/ThemeContext';
import { getChartColors, getChartTooltipStyle } from '@/lib/chart-theme';
import { formatChartDate } from '@/lib/chart-dates';
import { getFlowColors } from '@/lib/flow-colors';
import { formatZecCompact } from '@/lib/format-numbers';
import { useApiQuery } from '@/hooks/useApiQuery';
import { ShareableCard } from '@/components/ShareableCard';
import { PeriodPillTags } from '@/components/ui/PeriodPillTags';
import { useUrlState } from '@/lib/use-url-state';
import { CURRENCY } from '@/lib/config';

type Period = 'today' | '7d' | '30d' | '90d' | '1y' | 'all';
type PoolFilter = 'all' | 'ironwood' | 'sapling' | 'orchard';

interface FlowPoint {
  date: string;
  shield: number;
  deshield: number;
  net: number;
}

const CHART_HEIGHT = 320;

const POOL_OPTIONS: { key: PoolFilter; label: string }[] = [
  { key: 'all', label: 'All' },
  { key: 'ironwood', label: 'Ironwood' },
  { key: 'orchard', label: 'Orchard' },
  { key: 'sapling', label: 'Sapling' },
];

const PERIOD_OPTIONS: { key: Period; label: string }[] = [
  { key: 'today', label: 'Today' },
  { key: '7d', label: '7D' },
  { key: '30d', label: '30D' },
  { key: '90d', label: '90D' },
  { key: '1y', label: '1Y' },
  { key: 'all', label: 'ALL' },
];

/** Hourly windows: Today and 7D. Windows are UTC days; Today is since 00:00 UTC. */
const isHourly = (period: Period) => period === 'today' || period === '7d';

/** Bucket labels: daily keys are YYYY-MM-DD, hourly keys are ISO timestamps (UTC hours). */
function bucketLabel(key: string): string {
  if (!key.includes('T')) return formatChartDate(key);
  return `${formatChartDate(key.slice(0, 10))} · ${key.slice(11, 13)}:00 UTC`;
}
function axisLabel(key: string, period: Period): string {
  if (!key.includes('T')) return formatChartDate(key);
  return period === 'today' ? `${key.slice(11, 13)}:00` : formatChartDate(key.slice(0, 10));
}

function FlowTooltip({
  active,
  payload,
  label,
  colors,
}: {
  active?: boolean;
  payload?: Array<{ name?: string; value?: number; color?: string; payload?: Record<string, unknown> }>;
  label?: string;
  colors: ReturnType<typeof getChartColors>;
}) {
  if (!active || !payload?.length) return null;

  const row = payload[0]?.payload as FlowPoint | undefined;
  const dateStr = row?.date ?? String(label ?? '');

  return (
    <div
      className="rounded-lg border px-3 py-2 text-xs font-mono shadow-lg"
      style={getChartTooltipStyle(colors)}
    >
      <p className="mb-2 text-caption uppercase tracking-wider text-muted">{bucketLabel(dateStr)}</p>
      {payload.map((entry) => {
        const key = String(entry.name ?? '');
        const value = Number(entry.value ?? 0);
        const isNet = key !== 'deshield' && key !== 'shield';
        const entryLabel =
          key === 'deshield' ? 'Deshielded' : key === 'shield' ? 'Shielded' : 'Net Flow';
        // Bars are magnitudes; net keeps its sign (negative = net deshielding).
        const shown = isNet
          ? `${value > 0 ? '+' : value < 0 ? '−' : ''}${Math.abs(value).toFixed(2)}`
          : Math.abs(value).toFixed(2);
        return (
          <p key={key} className="tabular-nums text-secondary">
            <span style={{ color: entry.color }}>{entryLabel}</span>
            {': '}
            {shown} {CURRENCY}
          </p>
        );
      })}
    </div>
  );
}

export function FlowVolumeChart() {
  const { theme } = useTheme();
  const colors = getChartColors(theme);
  const flowColors = getFlowColors(theme);
  const [period, setPeriod] = useUrlState<Period>('flows', '30d', PERIOD_OPTIONS.map((option) => option.key));
  const [poolFilter, setPoolFilter] = useState<PoolFilter>('all');
  const [hiddenSeries, setHiddenSeries] = useState<Set<string>>(new Set());

  const hourly = isHourly(period);
  const { data: apiRes, loading } = useApiQuery<{ points: FlowPoint[] }>(
    '/v1/shielded-pools/flows',
    { period, pool: poolFilter, granularity: hourly ? 'hourly' : 'daily' },
    { refreshInterval: hourly ? 120_000 : 600_000 },
  );
  const points = useMemo(
    () => (apiRes?.points ?? []).map((p) => ({ ...p, deshield: -Math.abs(p.deshield) })),
    [apiRes],
  );

  const poolLabel = POOL_OPTIONS.find((p) => p.key === poolFilter)?.label ?? 'All';
  const periodLabel = PERIOD_OPTIONS.find((p) => p.key === period)?.label ?? period;
  const shareText = `Zcash shielding and deshielding flow (${poolLabel}, ${periodLabel}) on ZecBlock.\n\nhttps://zecblock.com/pools#flows`;

  const barSize = useMemo(
    () => Math.max(4, Math.floor(600 / Math.max(points.length, 1))),
    [points.length],
  );

  const controls = (
    <div className="mb-4 flex flex-wrap items-center justify-end gap-2" data-html2canvas-ignore="true">
      <PeriodPillTags
        options={POOL_OPTIONS}
        value={poolFilter}
        onChange={setPoolFilter}
        aria-label="Pool filter"
      />
      <PeriodPillTags
        options={PERIOD_OPTIONS}
        value={period}
        onChange={setPeriod}
        aria-label="Flow chart period"
      />
    </div>
  );

  const chartBody = loading ? (
    <ChartSkeleton height={CHART_HEIGHT} />
  ) : points.length === 0 ? (
    <div
      className="flex items-center justify-center text-xs font-mono text-muted"
      style={{ height: CHART_HEIGHT }}
    >
      {period === 'today' ? 'No public flows yet today (UTC).' : 'No flow data available'}
    </div>
  ) : (
    <ResponsiveContainer initialDimension={{ width: 500, height: 300 }} width="100%" height={CHART_HEIGHT}>
      <ComposedChart data={points} barSize={barSize} barGap={-barSize}>
        <CartesianGrid vertical={false} stroke={colors.gridStroke} />
        <XAxis tickLine={false} axisLine={false}
          dataKey="date"
          stroke={colors.axis}
          tick={{ fill: colors.axis, fontSize: 12 }}
          tickFormatter={(v) => axisLabel(String(v), period)}
          // 7D hourly: one tick per UTC day, at 00:00.
          ticks={period === '7d' && hourly ? points.filter((p) => p.date.slice(11, 13) === '00').map((p) => p.date) : undefined}
          minTickGap={32}
        />
        <YAxis tickLine={false} axisLine={false}
          stroke={colors.axis}
          tick={{ fill: colors.axis, fontSize: 12 }}
          tickFormatter={(v) => (Number(v) === 0 ? '0' : formatZecCompact(Math.abs(v)))}
          width={54}
        />
        <Tooltip content={<FlowTooltip colors={colors} />} />
        <ChartLegend wrapperStyle={{ cursor: 'pointer' }}
          onClick={(data) => {
            const key = String(data.dataKey ?? '');
            if (!key) return;
            setHiddenSeries((prev) => {
              const next = new Set(prev);
              if (next.has(key)) next.delete(key);
              else next.add(key);
              return next;
            });
          }}
          formatter={(value) => {
            const label =
              value === 'shield' ? 'Shielded' : value === 'deshield' ? 'Deshielded' : 'Net Flow';
            const hidden = hiddenSeries.has(String(value));
            return (
              <span
                style={{
                  opacity: hidden ? 0.35 : 1,
                  textDecoration: hidden ? 'line-through' : 'none',
                }}
              >
                {label}
              </span>
            );
          }}
        />
        <ReferenceLine y={0} stroke={colors.grid} strokeDasharray="2 6" />
        <Bar
          dataKey="shield"
          fill={flowColors.shielding}
          fillOpacity={0.7}
          radius={[2, 2, 0, 0]}
          name="shield"
          hide={hiddenSeries.has('shield')}
        />
        <Bar
          dataKey="deshield"
          fill={flowColors.deshielding}
          fillOpacity={0.55}
          radius={[0, 0, 2, 2]}
          name="deshield"
          hide={hiddenSeries.has('deshield')}
        />
        <Line
          type="linear"
          dataKey="net"
          stroke={colors.tooltipText}
          strokeWidth={2}
          strokeDasharray="4 3"
          dot={false}
          name="net"
          hide={hiddenSeries.has('net')}
        />
      </ComposedChart>
    </ResponsiveContainer>
  );

  return (
    <ShareableCard
      title="Public flows into and out of pools"
      sourceHeight={0}
      isLive={false}
      shareText={shareText}
      fileName="zecblock-flow-volume.png"
      watermark
      className=""
      footerNote={`${poolLabel} · ${periodLabel}${hourly ? ' · hourly' : ''} · UTC days`}
    >
      <p className="mb-4 max-w-2xl text-xs leading-relaxed text-secondary font-sans">
        Shielding means moving ZEC into a private pool. Deshielding means moving it back to a public address. Bars up
        = into privacy. Bars down = out of privacy.
      </p>
      {controls}
      {chartBody}
    </ShareableCard>
  );
}
