'use client';

import { Area, AreaChart, CartesianGrid, ReferenceLine, ResponsiveContainer, XAxis, YAxis } from 'recharts';
import { ChartTooltip } from '@/components/charts/ChartTooltip';
import { useApiQuery } from '@/hooks/useApiQuery';
import { useTheme } from '@/contexts/ThemeContext';
import { getChartColors } from '@/lib/chart-theme';

interface SharePoint { date: string; totalBlocks: number; pools: Record<string, number> }
interface ShareSeries { period: string; series: SharePoint[] }

function shortDate(date: string) {
  return new Date(`${date}T00:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
}

/** This pool's daily share of canonical blocks (summed over its registry labels), last 30 UTC days. */
export function PoolShareChart({ names, poolName }: { names: string[]; poolName: string }) {
  const { theme } = useTheme();
  const colors = getChartColors(theme);
  const { data, loading, error } = useApiQuery<ShareSeries>('/v1/mining/hashrate-share', { period: '30d' }, { enabled: names.length > 0 });

  if (names.length === 0) {
    return <p className="h-48 flex items-center justify-center text-center text-sm text-muted px-6">{poolName} is not attributed separately in ZecBlock&apos;s block data, so it has no share history of its own.</p>;
  }
  if (loading && !data) return <div className="h-48" role="status" aria-label="Loading block share" />;
  if (!data?.series?.length) {
    return <p className="h-48 flex items-center justify-center text-sm text-muted">{error ? 'Block share is unavailable right now.' : 'No block share history yet.'}</p>;
  }

  const today = new Date().toISOString().slice(0, 10);
  const points = data.series.filter(p => p.totalBlocks > 0).map(p => {
    const blocks = names.reduce((s, n) => s + Math.round((p.pools[n] ?? 0) * p.totalBlocks), 0);
    return { date: p.date, blocks, total: p.totalBlocks, percent: (blocks / p.totalBlocks) * 100, partial: p.date === today };
  });
  const sumBlocks = points.reduce((s, p) => s + p.blocks, 0);
  const sumTotal = points.reduce((s, p) => s + p.total, 0);
  const average = sumTotal > 0 ? (sumBlocks / sumTotal) * 100 : null;

  return (
    <div>
      <div className="h-48" role="img" aria-label={`${poolName} daily share of Zcash blocks over the last 30 UTC days${average !== null ? `, averaging ${average.toFixed(1)} percent` : ''}.`}>
        <ResponsiveContainer width="100%" height="100%" initialDimension={{ width: 560, height: 192 }}>
          <AreaChart data={points} margin={{ top: 16, right: 8, left: 0, bottom: 0 }}>
            <CartesianGrid vertical={false} stroke={colors.gridStroke} />
            <XAxis dataKey="date" minTickGap={40} tickLine={false} axisLine={false} tick={{ fontSize: 12, fill: colors.axis }} tickFormatter={shortDate} />
            <YAxis width={40} tickLine={false} axisLine={false} domain={[0, 'auto']} tick={{ fontSize: 12, fill: colors.axis }} tickFormatter={v => `${Number(v).toFixed(0)}%`} />
            <ChartTooltip
              separator=": "
              itemStyle={{ color: colors.tooltipText }}
              labelFormatter={label => `${shortDate(String(label))} UTC${String(label) === today ? ' · so far today' : ''}`}
              formatter={(_v, _n, item) => {
                const p = item.payload as (typeof points)[number];
                return [`${p.percent.toFixed(1)}% (${p.blocks.toLocaleString()} of ${p.total.toLocaleString()} blocks)`, 'Share'];
              }}
            />
            {average !== null && (
              <ReferenceLine y={average} stroke={colors.axis} strokeDasharray="4 3" ifOverflow="extendDomain"
                label={{ value: `30d avg ${average.toFixed(1)}%`, position: 'insideTopRight', fontSize: 12, fill: colors.axis, dy: -14 }} />
            )}
            <Area type="linear" dataKey="percent" isAnimationActive={false} stroke={colors.gold} strokeWidth={2} fill={colors.gold} fillOpacity={0.15} />
          </AreaChart>
        </ResponsiveContainer>
      </div>
      <p className="mt-2 text-caption text-muted">
        {names.length > 1 ? `${names.join(' + ')} combined. ` : ''}Share of canonical blocks per UTC day; today is partial.
      </p>
    </div>
  );
}
