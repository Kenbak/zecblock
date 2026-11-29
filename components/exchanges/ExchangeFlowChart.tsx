'use client';

import { Bar, CartesianGrid, Line, ComposedChart, ReferenceLine, ResponsiveContainer, XAxis, YAxis } from 'recharts';
import { ChartTooltip as Tooltip } from '@/components/charts/ChartTooltip';
import { useTheme } from '@/contexts/ThemeContext';
import { getChartColors } from '@/lib/chart-theme';
import type { ChartBucket } from '@/lib/exchange-flows-view';

const compact = (v: number) => {
  const a = Math.abs(v);
  const s = a >= 1e6 ? `${(a / 1e6).toFixed(a >= 1e7 ? 0 : 1)}M` : a >= 1e3 ? `${(a / 1e3).toFixed(a >= 1e4 ? 0 : 1)}K` : a.toFixed(0);
  return `${v < 0 ? '−' : v > 0 ? '+' : ''}${s}`;
};
const full = (v: number) => `${Math.abs(v).toLocaleString('en-US', { maximumFractionDigits: 0 })} ZEC`;

/** Withdrawals above zero, deposits below (holder's view), net as a line. Unknown buckets are gaps, not zero. */
export function ExchangeFlowChart({ buckets, granularity }: { buckets: ChartBucket[]; granularity: 'day' | 'week' | 'month' }) {
  const { theme } = useTheme();
  const c = getChartColors(theme);
  const unit = granularity === 'day' ? 'Day' : granularity === 'week' ? 'Week of' : 'Month';
  return (
    <>
    <ul className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted mb-3" aria-hidden="true">
      <li><span style={{ color: "var(--color-cipher-green)" }}>■</span> Withdrawn</li>
      <li><span style={{ color: "var(--color-cipher-orange)" }}>■</span> Deposited</li>
      <li><span style={{ color: c.axis }}>—</span> Net withdrawn</li>
    </ul>
    <div className="h-[280px] sm:h-[320px]" role="img"
      aria-label={`ZEC withdrawn from and deposited to labelled exchanges by ${granularity}, ${buckets[0]?.from ?? ''} to ${buckets.at(-1)?.from ?? ''}`}>
      <ResponsiveContainer width="100%" height="100%">
        <ComposedChart data={buckets} stackOffset="sign" margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
          <CartesianGrid stroke={c.gridStroke} vertical={false} />
          <XAxis dataKey="label" tick={{ fill: c.axis, fontSize: 11 }} tickLine={false} axisLine={{ stroke: c.grid }} minTickGap={24} />
          <YAxis tickFormatter={compact} tick={{ fill: c.axis, fontSize: 11 }} tickLine={false} axisLine={false} width={52} />
          <ReferenceLine y={0} stroke={c.referenceLine} />
          <Tooltip
            labelFormatter={(label, payload) => {
              const b = payload?.[0]?.payload as ChartBucket | undefined;
              return `${unit} ${b?.from ?? label}${b?.partial ? ' (so far)' : ''}`;
            }}
            formatter={(value, name) => [typeof value === 'number' ? (name === 'Net withdrawn' ? `${value >= 0 ? '+' : '−'}${full(value)}` : full(value)) : 'Unknown', name]}
          />
          <Bar dataKey="outZec" name="Withdrawn" stackId="flow" fill="var(--color-cipher-green)" isAnimationActive={false} />
          <Bar dataKey="inZec" name="Deposited" stackId="flow" fill="var(--color-cipher-orange)" isAnimationActive={false} />
          <Line dataKey="netZec" name="Net withdrawn" stroke={c.axis} strokeWidth={1.5} dot={false} connectNulls={false} isAnimationActive={false} />
        </ComposedChart>
      </ResponsiveContainer>
    </div>
    </>
  );
}
