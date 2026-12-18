'use client';
import { HOME_FEED_CARD_HEIGHT } from '@/lib/home-feed-preferences';
import { CURRENCY } from '@/lib/config';
import { ChartWatermark } from '@/components/ChartWatermark';
import { ChartSkeleton, Skeleton } from '@/components/ui/Skeleton';

import { memo, useId, useMemo, type ReactNode } from 'react';
import { AreaChart, Area, XAxis, YAxis, CartesianGrid, ResponsiveContainer } from 'recharts';
import { ChartTooltip as Tooltip } from '@/components/charts/ChartTooltip';
import { useTheme } from '@/contexts/ThemeContext';
import { getChartColors, getChartTooltipStyle } from '@/lib/chart-theme';
import { useApiQuery } from '@/hooks/useApiQuery';
import { formatChartDate, tooltipDate } from '@/lib/chart-dates';
import { formatZecCompact, zatToZec } from '@/lib/format-numbers';

interface PoolPoint {
  date: string;
  sapling: number;
  orchard: number;
  ironwood: number;
  sprout: number;
  shielded: number;
  transparent: number;
  shieldedSupplyPct: number | null;
}

interface PoolOverview { deltas?: { shielded?: { '30d'?: number | null } } }

// The card's height is HOME_FEED_CARD_HEIGHT (matched to the table feeds);
// this number only sizes the loading skeleton.
const CARD_HEIGHT_PX = 336.5;

// Largest pool first, as in the /pools breakdown.
const POOLS = [
  { key: 'ironwood', label: 'Ironwood' },
  { key: 'orchard', label: 'Orchard' },
  { key: 'sapling', label: 'Sapling' },
  { key: 'sprout', label: 'Sprout' },
] as const;

function signedCompact(zec: number) {
  const sign = zec > 0 ? '+' : zec < 0 ? '−' : '';
  return `${sign}${formatZecCompact(Math.abs(zec))}`;
}

/** Fits the axis to the window so day-to-day movement is visible; rounds to a readable step. */
function fittedDomain(values: number[]): [number, number] {
  const min = Math.min(...values), max = Math.max(...values);
  const pad = Math.max((max - min) * 0.25, max * 0.002);
  const step = 10 ** Math.floor(Math.log10(Math.max(pad, 1)));
  return [Math.max(0, Math.floor((min - pad) / step) * step), Math.ceil((max + pad) / step) * step];
}

/** Three round values inside the domain, clear of its edges (the bottom edge meets the date labels). */
function innerTicks([lo, hi]: [number, number]) {
  const span = hi - lo;
  const step = 10 ** Math.floor(Math.log10(Math.max(span / 4, 1)));
  return [0.2, 0.5, 0.8].map((f) => Math.round((lo + span * f) / step) * step);
}

function MiniTooltip({
  active,
  payload,
  label,
  colors,
}: {
  active?: boolean;
  payload?: Array<{ value?: number; payload?: Record<string, unknown> }>;
  label?: string;
  colors: ReturnType<typeof getChartColors>;
}) {
  const point = payload?.[0]?.payload as PoolPoint | undefined;
  if (!active || !point) return null;
  return (
    <div className="rounded-lg border px-3 py-2 text-xs font-mono shadow-lg" style={getChartTooltipStyle(colors)}>
      <p className="mb-1.5 text-caption uppercase tracking-wider text-muted">{tooltipDate(payload, label)}</p>
      <p className="mb-1 tabular-nums text-cipher-shielded">
        {formatZecCompact(point.shielded)} {CURRENCY}
        {point.shieldedSupplyPct != null && <span className="text-muted"> · {point.shieldedSupplyPct.toFixed(1)}%</span>}
      </p>
      {POOLS.map(({ key, label: poolLabel }) => (
        <p key={key} className="tabular-nums text-secondary">
          <span style={{ color: colors[key] }}>{poolLabel}</span>: {formatZecCompact(Number(point[key] ?? 0))}
        </p>
      ))}
    </div>
  );
}

function Shell({ footer, children }: { footer?: ReactNode; children: ReactNode }) {
  return (
    <div className="card p-0 overflow-hidden flex flex-col" style={{ height: HOME_FEED_CARD_HEIGHT }}>
      {children}
      {footer && <div className="px-4 py-3 border-t border-cipher-border text-center shrink-0">{footer}</div>}
    </div>
  );
}

/**
 * Homepage shielded-supply widget, built like the post-quantum card beside it:
 * one headline number, one quiet line, one 30-day line. The axis is fitted to
 * the window because the total moves by fractions of a percent; a stacked,
 * zero-based pool chart showed one flat block. Per-pool balances are in the
 * tooltip; /pools has the full breakdown.
 */
export const ShieldedPoolMiniChart = memo(function ShieldedPoolMiniChart({ footer }: { footer?: ReactNode } = {}) {
  const { theme } = useTheme();
  const colors = getChartColors(theme);
  const gradientId = `shielded-mini-${useId().replace(/:/g, '')}`;
  const { data: apiRes, loading, error } = useApiQuery<{ points: PoolPoint[] }>('/v1/shielded-pools/history', { period: '30d' });
  // Same request as the homepage's post-quantum visibility check, so it is shared.
  const { data: overview } = useApiQuery<PoolOverview>('/v1/shielded-pools/overview');
  const points = useMemo(() => (apiRes?.points ?? []).filter((p) => Number.isFinite(p.shielded)), [apiRes]);
  const latest = points.at(-1);
  const domain = useMemo(() => (points.length > 1 ? fittedDomain(points.map((p) => p.shielded)) : null), [points]);
  // First, middle and last day, like the post-quantum card beside it.
  const dateTicks = useMemo(() => (points.length > 2 ? [points[0].date, points[Math.floor((points.length - 1) / 2)].date, points[points.length - 1].date] : undefined), [points]);
  const delta30Zat = overview?.deltas?.shielded?.['30d'];
  const delta30 = delta30Zat != null && Number.isFinite(delta30Zat) ? zatToZec(delta30Zat) : null;

  if (loading) {
    return (
      <Shell footer={footer}>
        <div className="px-4 pt-4 flex-1 min-h-0" aria-busy="true">
          <Skeleton className="h-3 w-32 mb-2" />
          <Skeleton className="h-8 w-40 mb-4" />
          <ChartSkeleton height={CARD_HEIGHT_PX - 160} />
        </div>
      </Shell>
    );
  }

  if (!latest) {
    return (
      <Shell footer={footer}>
        <div className="flex-1 flex items-center justify-center px-4 text-center text-sm text-muted font-mono">
          {error ? 'Shielded supply history is temporarily unavailable' : 'No shielded pool history available'}
        </div>
      </Shell>
    );
  }

  return (
    <Shell footer={footer}>
      <div className="px-4 pt-4 flex-1 min-h-0 flex flex-col">
        <div className="shrink-0 pb-2">
          <span className="text-caption font-mono text-muted uppercase tracking-widest">Shielded supply</span>
          <div className="mt-0.5 flex items-baseline gap-1.5">
            <span className="text-2xl sm:text-3xl font-semibold font-mono text-cipher-shielded tabular-nums">
              {formatZecCompact(latest.shielded)}
            </span>
            <span className="text-sm text-muted font-mono">{CURRENCY}</span>
          </div>
          <p className="mt-1 text-xs font-mono text-muted tabular-nums">
            {latest.shieldedSupplyPct != null && <><span className="text-cipher-shielded">{latest.shieldedSupplyPct.toFixed(1)}%</span> of issued {CURRENCY}</>}
            {latest.shieldedSupplyPct != null && delta30 != null && <span className="mx-2 text-cipher-border">·</span>}
            {delta30 != null && <><span className={delta30 > 0 ? 'text-cipher-green' : delta30 < 0 ? 'text-cipher-orange' : 'text-primary'}>{signedCompact(delta30)}</span> in 30 days</>}
          </p>
        </div>
        <div className="flex-1 min-h-0 [&_.recharts-surface]:outline-none [&_.recharts-wrapper]:outline-none">
          <ResponsiveContainer initialDimension={{ width: 500, height: 200 }} width="100%" height="100%">
            <AreaChart data={points} margin={{ top: 8, right: 0, left: 8, bottom: 0 }}>
              <defs>
                <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor={colors.shielded} stopOpacity={0.25} />
                  <stop offset="100%" stopColor={colors.shielded} stopOpacity={0} />
                </linearGradient>
              </defs>
              <CartesianGrid stroke={colors.gridStroke} vertical={false} />
              <XAxis
                dataKey="date"
                stroke={colors.axis}
                tick={{ fill: colors.axis, fontSize: 12 }}
                tickFormatter={(v) => formatChartDate(String(v))}
                ticks={dateTicks}
                interval="preserveStartEnd"
                minTickGap={32}
                tickLine={false}
                axisLine={false}
              />
              {/* The axis is fitted, not zero-based, so its values are shown. */}
              <YAxis
                orientation="right"
                width={52}
                domain={domain ?? ['auto', 'auto']}
                ticks={domain ? innerTicks(domain) : undefined}
                tick={{ fill: colors.axis, fontSize: 12 }}
                tickFormatter={(v) => formatZecCompact(Number(v))}
                tickLine={false}
                axisLine={false}
              />
              <Tooltip content={<MiniTooltip colors={colors} />} cursor={{ stroke: colors.axis, strokeWidth: 1, strokeDasharray: '2 4' }} />
              <Area type="linear" dataKey="shielded" stroke={colors.shielded} strokeWidth={2} fill={`url(#${gradientId})`} dot={false}
                baseValue={domain ? domain[0] : undefined}
                activeDot={{ r: 3, fill: colors.shielded, strokeWidth: 0 }} isAnimationActive={false} />
            </AreaChart>
          </ResponsiveContainer>
        </div>
        <ChartWatermark className="shrink-0" />
      </div>
    </Shell>
  );
});
