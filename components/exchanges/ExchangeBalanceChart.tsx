'use client';

import { Area, AreaChart, CartesianGrid, ResponsiveContainer, XAxis, YAxis } from 'recharts';
import { ChartTooltip as Tooltip } from '@/components/charts/ChartTooltip';
import { useTheme } from '@/contexts/ThemeContext';
import { getChartColors } from '@/lib/chart-theme';
import type { BalancePoint } from '@/lib/exchange-flows-view';

const compact = (v: number) => (v >= 1e6 ? `${(v / 1e6).toFixed(v >= 1e7 ? 0 : 1)}M` : v >= 1e3 ? `${(v / 1e3).toFixed(v >= 1e4 ? 0 : 1)}K` : v.toFixed(0));

/** ZEC held at labelled wallets at the end of each bucket. Unknown buckets are gaps, not zero. */
export function ExchangeBalanceChart({ points, granularity, subject }: { points: BalancePoint[]; granularity: 'day' | 'week' | 'month'; subject: string }) {
  const { theme } = useTheme();
  const c = getChartColors(theme);
  const unit = granularity === 'day' ? 'End of' : granularity === 'week' ? 'End of week of' : 'End of';
  return (
    <div className="h-[220px] sm:h-[260px]" role="img"
      aria-label={`ZEC held at ${subject} labelled wallets by ${granularity}, ${points[0]?.from ?? ''} to ${points.at(-1)?.from ?? ''}`}>
      <ResponsiveContainer width="100%" height="100%">
        <AreaChart data={points} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
          <defs>
            <linearGradient id="exchange-balance-fill" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="var(--color-cipher-gold)" stopOpacity={0.35} />
              <stop offset="100%" stopColor="var(--color-cipher-gold)" stopOpacity={0.02} />
            </linearGradient>
          </defs>
          <CartesianGrid stroke={c.gridStroke} vertical={false} />
          <XAxis dataKey="label" tick={{ fill: c.axis, fontSize: 12 }} tickLine={false} axisLine={{ stroke: c.grid }} minTickGap={24} />
          <YAxis tickFormatter={compact} tick={{ fill: c.axis, fontSize: 12 }} tickLine={false} axisLine={false} width={52} domain={['auto', 'auto']} />
          <Tooltip
            labelFormatter={(label, payload) => {
              const p = payload?.[0]?.payload as BalancePoint | undefined;
              return p?.partial ? `${p.from} (so far)` : `${unit} ${p?.from ?? label}`;
            }}
            formatter={value => [typeof value === 'number' ? `${value.toLocaleString('en-US', { maximumFractionDigits: 0 })} ZEC` : 'Unknown', 'Held']}
          />
          <Area dataKey="zec" name="Held" type="monotone" stroke="var(--color-cipher-gold)" strokeWidth={1.75} fill="url(#exchange-balance-fill)"
            connectNulls={false} isAnimationActive={false} />
        </AreaChart>
      </ResponsiveContainer>
    </div>
  );
}
