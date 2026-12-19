'use client';

import { useMemo, useState } from 'react';
import { Area, AreaChart, CartesianGrid, ResponsiveContainer, XAxis, YAxis } from 'recharts';
import { ChartTooltip } from '@/components/charts/ChartTooltip';
import { useTheme } from '@/contexts/ThemeContext';
import { getChartColors } from '@/lib/chart-theme';
import { poolDateAxis } from '@/lib/pool-display';
import { ChartSkeleton } from '@/components/ui/Skeleton';
import { formatRate, type RatePoint } from '@/lib/post-quantum-rate';

const HEIGHT = 180;

function dayLabel(date: string) {
  return new Date(`${date}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
}

export function RatePanel({ title, caption, color, points, gradientId, empty, loading, showTitle = true, changeLabel = 'since the first day shown' }: {
  title: string; showTitle?: boolean; changeLabel?: string; caption: string; color: string; points: RatePoint[]; gradientId: string; empty: string; loading: boolean;
}) {
  const { theme } = useTheme();
  const colors = getChartColors(theme);
  const [width, setWidth] = useState(400);
  const axis = useMemo(() => poolDateAxis(points.map(p => p.date), width - 60), [points, width]);
  const latest = points.at(-1) ?? null;
  const first = points[0] ?? null;
  const change = latest && first && points.length > 1 ? latest.pct - first.pct : null;
  const top = Math.max(...points.map(p => p.pct), 0);
  return (
    <div className="min-w-0">
      {showTitle && <h3 className="text-sm text-secondary font-sans mb-2">{title}</h3>}
      <p className="type-metric tabular-nums" style={{ color }}>{formatRate(latest?.pct ?? null)}</p>
      <p className="text-caption text-muted mt-1 font-mono">
        {latest ? <>{caption} · {dayLabel(latest.date)}</> : caption}
        {change !== null && Math.abs(change) >= 0.00005 && <> · <span className={change > 0 ? 'text-cipher-green' : 'text-cipher-orange'}>{change > 0 ? '+' : '−'}{formatRate(Math.abs(change)).replace('%', '')} pts</span> {changeLabel}</>}
      </p>
      <div className="mt-4 [&_.recharts-surface]:outline-none [&_.recharts-wrapper]:outline-none">
        {loading && !points.length ? <ChartSkeleton height={HEIGHT} />
          : points.length < 2 ? <p className="flex items-center justify-center text-center text-xs font-mono text-muted px-4" style={{ height: HEIGHT }} role="status">{empty}</p>
          : <ResponsiveContainer width="100%" height={HEIGHT} initialDimension={{ width: 400, height: HEIGHT }} onResize={w => setWidth(w)}>
            <AreaChart data={points} margin={{ top: 8, right: 0, bottom: 0, left: 0 }}>
              <defs>
                <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor={color} stopOpacity={0.25} />
                  <stop offset="100%" stopColor={color} stopOpacity={0} />
                </linearGradient>
              </defs>
              <CartesianGrid vertical={false} stroke={colors.gridStroke} />
              <XAxis dataKey="t" type="number" scale="time" domain={['dataMin', 'dataMax']} ticks={axis.ticks} tickFormatter={axis.format}
                tickLine={false} axisLine={false} tick={{ fill: colors.axis, fontSize: 12 }} minTickGap={32} interval="preserveStartEnd" />
              <YAxis width={56} tickLine={false} axisLine={false} tick={{ fill: colors.axis, fontSize: 12 }} tickCount={4}
                domain={[0, top > 0 ? Math.min(100, top * 1.1) : 1]} tickFormatter={(v: number) => formatRate(v)} />
              <ChartTooltip isAnimationActive={false} cursor={{ stroke: colors.axis, strokeWidth: 1, strokeDasharray: '2 4' }}
                labelFormatter={(_, payload) => dayLabel(String(payload?.[0]?.payload?.date ?? ''))}
                formatter={(v) => [formatRate(Number(v)), title]} />
              <Area type="stepAfter" dataKey="pct" stroke={color} strokeWidth={2} fill={`url(#${gradientId})`} dot={false}
                activeDot={{ r: 3, fill: color, strokeWidth: 0 }} isAnimationActive={false} />
            </AreaChart>
          </ResponsiveContainer>}
      </div>
    </div>
  );
}
