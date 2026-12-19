'use client';

import { HOME_FEED_CARD_HEIGHT } from '@/lib/home-feed-preferences';
import { memo, useId, useMemo, type ReactNode } from 'react';
import { Area, AreaChart, CartesianGrid, ResponsiveContainer, XAxis } from 'recharts';
import { ChartTooltip as Tooltip } from '@/components/charts/ChartTooltip';
import { ChartWatermark } from '@/components/ChartWatermark';
import { ChartSkeleton, Skeleton } from '@/components/ui/Skeleton';
import { PostQuantumMarkIcon } from '@/components/icons/post-quantum-flow';
import { useTheme } from '@/contexts/ThemeContext';
import { useApiQuery } from '@/hooks/useApiQuery';
import { getChartColors, getChartTooltipStyle } from '@/lib/chart-theme';
import { formatChartDate, tooltipDate } from '@/lib/chart-dates';
import { CURRENCY } from '@/lib/config';
import { BONSAI_REFRESH_MS, formatCompactZec } from '@/lib/quantum-readiness';
import { formatRate } from '@/lib/post-quantum-rate';
import { PostQuantumMeterBar, meterZec, postQuantumPercent } from '@/components/PostQuantumMeter';

// Card height is HOME_FEED_CARD_HEIGHT; this only sizes the loading skeleton.
const CARD_HEIGHT_PX = 336.5;
const PQ = 'rgb(var(--color-pq-rgb))';

interface PostQuantumPoint { date: string; zat: string; zec: number }

interface QuantumNetwork {
  activity?: { today?: { transactions: number; share: number | null } } | null;
  addresses?: { total: number } | null;
}

/** A share of all transactions, never rounded up to 100% or down to 0%. */
function shareLabel(share: number | null | undefined) {
  if (share == null || !Number.isFinite(share)) return null;
  const v = share * 100;
  if (v > 0 && v < 0.1) return '<0.1%';
  if (v > 99.9 && v < 100) return '>99.9%';
  return `${v.toLocaleString('en-US', { maximumFractionDigits: v < 10 ? 1 : 0 })}%`;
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
  const zat = payload?.[0]?.payload?.zat;
  if (!active || typeof zat !== 'string') return null;
  return (
    <div className="rounded-lg border px-3 py-2 text-xs font-mono shadow-lg" style={getChartTooltipStyle(colors)}>
      <p className="mb-1 text-caption uppercase tracking-wider text-muted">{tooltipDate(payload, label)}</p>
      <p className="tabular-nums text-cipher-pq">{formatCompactZec(BigInt(zat))} {CURRENCY}</p>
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
 * Homepage post-quantum (Bonsai) widget: the post-quantum supply as one
 * headline number over its 30-day trend, plus today's Bonsai transactions and
 * the Bonsai address count. One accent colour. The supply series is the same
 * exact per-UTC-day figure as /quantum's supply chart.
 */
export const PostQuantumMiniChart = memo(function PostQuantumMiniChart({ footer }: { footer?: ReactNode } = {}) {
  const { theme } = useTheme();
  const colors = getChartColors(theme);
  const gradientId = `pq-mini-${useId().replace(/:/g, '')}`;
  const { data: history, loading, error } = useApiQuery<{ postQuantum?: PostQuantumPoint[] | null }>(
    '/v1/shielded-pools/history', { period: '30d' }, { refreshInterval: BONSAI_REFRESH_MS });
  const { data: stats } = useApiQuery<{ network?: QuantumNetwork | null }>(
    '/v1/quantum/stats', undefined, { refreshInterval: 60_000 });
  // Same cached request the post-quantum visibility check already makes.
  const { data: overview } = useApiQuery<{ current?: { bonsai?: number | null; transparent?: number | null } }>(
    '/v1/shielded-pools/overview', undefined, { refreshInterval: BONSAI_REFRESH_MS });

  const points = useMemo(() => history?.postQuantum ?? [], [history]);
  const latest = points.at(-1) ?? null;
  // Bonsai coins start at NU8: drop the empty days before the first coin
  // (keeping one zero day as the baseline) so the chart shows the growth,
  // not a flat line with a spike at the end.
  const chartPoints = useMemo(() => {
    const first = points.findIndex((p) => p.zec > 0);
    return first > 0 ? points.slice(first - 1) : points;
  }, [points]);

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

  // A failed request, or a null series (the server could not read it), is not "no coins".
  const unavailable = !!error || !history || history.postQuantum === null;

  if (!latest) {
    return (
      <Shell footer={footer}>
        <div className="flex-1 flex flex-col items-center justify-center gap-3 px-4 text-center">
          <span className="inline-flex text-cipher-pq" aria-hidden="true"><PostQuantumMarkIcon size={32} /></span>
          <p className="text-sm text-secondary font-mono">
            {unavailable ? 'Post-quantum data is temporarily unavailable' : 'No post-quantum coins yet'}
          </p>
        </div>
      </Shell>
    );
  }

  const network = stats?.network ?? null;
  const today = network?.activity?.today ?? null;
  const share = shareLabel(today?.share);
  const addresses = network?.addresses?.total ?? null;
  const asZat = (v: number | null | undefined) => (typeof v === 'number' && Number.isSafeInteger(v) && v >= 0 ? BigInt(v) : null);
  const pct = postQuantumPercent(asZat(overview?.current?.bonsai), asZat(overview?.current?.transparent));

  return (
    <Shell footer={footer}>
      <div className="px-4 pt-4 flex-1 min-h-0 flex flex-col">
        <div className="shrink-0 flex flex-wrap items-end justify-between gap-x-6 gap-y-2 pb-2">
          <div>
            <span className="text-caption font-mono text-muted uppercase tracking-widest">Post-quantum supply</span>
            <div className="mt-0.5 flex items-baseline gap-1.5">
              <span className="text-2xl sm:text-3xl font-semibold font-mono text-cipher-pq tabular-nums">
                {meterZec(BigInt(latest.zat))}
              </span>
              <span className="text-sm text-muted font-mono">{CURRENCY}</span>
            </div>
          </div>
          {pct !== null && (
            <div className="text-right">
              <span className="block text-lg sm:text-xl font-semibold font-mono text-primary tabular-nums">{formatRate(pct)}</span>
              <span className="block text-caption font-mono text-muted">of transparent {CURRENCY}</span>
            </div>
          )}
          {pct !== null && (
            <div className="w-full">
              <PostQuantumMeterBar pct={pct} compact label={`of transparent ${CURRENCY} in Bonsai coins`} />
            </div>
          )}
          {/* One quiet line, not a second stat block: today's activity and adoption. */}
          {(today || addresses !== null) && (
            <p className="w-full text-xs font-mono text-muted tabular-nums">
              {today && <><span className="text-primary">{today.transactions.toLocaleString('en-US')}</span> post-quantum txs today{share && <> ({share})</>}</>}
              {today && addresses !== null && <span className="mx-2 text-cipher-border">·</span>}
              {addresses !== null && <><span className="text-primary">{addresses.toLocaleString('en-US')}</span> address{addresses === 1 ? '' : 'es'}</>}
            </p>
          )}
        </div>
        <div className="flex-1 min-h-0 [&_.recharts-surface]:outline-none [&_.recharts-wrapper]:outline-none">
          <ResponsiveContainer initialDimension={{ width: 500, height: 200 }} width="100%" height="100%">
            <AreaChart data={chartPoints} margin={{ top: 8, right: 8, left: 8, bottom: 0 }}>
              <defs>
                <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor={PQ} stopOpacity={0.25} />
                  <stop offset="100%" stopColor={PQ} stopOpacity={0} />
                </linearGradient>
              </defs>
              <CartesianGrid stroke={colors.gridStroke} vertical={false} />
              <XAxis
                dataKey="date"
                stroke={colors.axis}
                tick={{ fill: colors.axis, fontSize: 12 }}
                tickFormatter={(v) => formatChartDate(String(v))}
                interval="preserveStartEnd"
                minTickGap={32}
                tickLine={false}
                axisLine={false}
              />
              <Tooltip content={<MiniTooltip colors={colors} />} cursor={{ stroke: colors.axis, strokeWidth: 1, strokeDasharray: '2 4' }} />
              <Area type={chartPoints.length < 7 ? 'linear' : 'stepAfter'} dataKey="zec" stroke={PQ} strokeWidth={2} fill={`url(#${gradientId})`} dot={false}
                activeDot={{ r: 3, fill: PQ, strokeWidth: 0 }} isAnimationActive={false} />
            </AreaChart>
          </ResponsiveContainer>
        </div>
        <ChartWatermark className="shrink-0" />
      </div>
    </Shell>
  );
});
