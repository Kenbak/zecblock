'use client';

import { useEffect, useMemo, useState } from 'react';
import { Area, AreaChart, CartesianGrid, ResponsiveContainer, XAxis, YAxis } from 'recharts';
import { ChartTooltip } from '@/components/charts/ChartTooltip';
import { useTheme } from '@/contexts/ThemeContext';
import { getChartColors } from '@/lib/chart-theme';
import { poolDateAxis } from '@/lib/pool-display';
import { useApiQuery } from '@/hooks/useApiQuery';
import { ChartSkeleton } from '@/components/ui/Skeleton';
import { CURRENCY } from '@/lib/config';
import { BONSAI_REFRESH_MS, formatCompactZec } from '@/lib/quantum-readiness';
import { buildExposedMoves, type ExposedMovesDay, type ExposedMovesPoint } from '@/lib/post-quantum-exposed-moves';
import { useQuantumShare } from './QuantumShare';

const HEIGHT = 220;
const PQ = 'rgb(var(--color-pq-rgb))';
const EXPOSED = 'rgb(var(--color-orange-rgb))';

/** Rounds the axis top up to a round step (2.5 -> 3, 1,234 -> 2,000). */
function niceCeil(max: number) {
  if (!(max > 0)) return 1;
  const step = 10 ** Math.floor(Math.log10(max));
  return Math.ceil(max / step) * step;
}

function dayLabel(date: string) {
  return new Date(`${date}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
}

const zec = (zat: string) => `${formatCompactZec(BigInt(zat))} ${CURRENCY}`;

/** Reports the hovered day to the headline instead of drawing a tooltip box. */
function Scrub({ active, payload, onScrub }: { active?: boolean; payload?: Array<{ payload?: ExposedMovesPoint }>; onScrub: (date: string | null) => void }) {
  const date = active ? payload?.[0]?.payload?.date ?? null : null;
  useEffect(() => { onScrub(date); }, [date, onScrub]);
  return null;
}

function Key({ color, label }: { color: string; label: string }) {
  return (
    <span className="inline-flex items-center gap-1.5">
      <span aria-hidden="true" className="h-2.5 w-2.5 rounded-sm" style={{ background: color }} />
      {label}
    </span>
  );
}

/**
 * Running total of legacy transparent ZEC moved into post-quantum Bonsai coins,
 * split into the part from addresses whose public key was already on-chain and
 * the rest. Shown inside the Bonsai adoption chapter.
 */
export function ExposedToBonsaiChart() {
  const { theme } = useTheme();
  const colors = getChartColors(theme);
  const [hoveredDate, setHoveredDate] = useState<string | null>(null);
  const [width, setWidth] = useState(700);
  const { data, loading, error } = useApiQuery<{ exposedMoves?: ExposedMovesDay[] | null }>('/v1/quantum/daily', undefined, { refreshInterval: BONSAI_REFRESH_MS });
  const share = useQuantumShare<HTMLElement>('Exposed ZEC moved to post-quantum', 'pq-exposed-moves');

  const points = useMemo(() => buildExposedMoves(data?.exposedMoves), [data]);
  // Points sit at day boundaries (see buildExposedMoves), so the axis is built from `t`.
  const axis = useMemo(() => poolDateAxis(points.map(p => new Date(p.t).toISOString().slice(0, 10)), width - 70), [points, width]);
  const hovered = hoveredDate ? points.find(p => p.date === hoveredDate) ?? null : null;
  const shown = hovered ?? points.at(-1) ?? null;
  // null: older rows are still being rebuilt with their amounts.
  const unavailable = (!loading && !!error && !data) || data?.exposedMoves === null;

  // An API without the series (the frontend can deploy first) would otherwise read as "nothing moved yet".
  if (data && data.exposedMoves === undefined) return null;

  return (
    <section ref={share.ref} id="pq-exposed-moves" className="card card-static scroll-mt-28" aria-labelledby="pq-exposed-moves-heading">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <p className="type-label text-muted uppercase mb-2"><span className="opacity-50" aria-hidden="true">{'>'}</span> EXPOSED_TO_POST_QUANTUM</p>
          <h3 id="pq-exposed-moves-heading" className="type-section text-primary font-sans">Exposed {CURRENCY} moved to post-quantum</h3>
          <p className="mt-2 text-sm text-secondary max-w-2xl">
            Transparent {CURRENCY} moved into Bonsai coins from addresses whose public key was already on-chain, added up day by day.
          </p>
          <p className="mt-3 type-metric tabular-nums" style={{ color: EXPOSED }}>
            {shown ? formatCompactZec(BigInt(shown.exposedZat)) : '—'} <span className="text-muted text-base">{CURRENCY}</span>
          </p>
          <p className="text-caption text-muted mt-1 font-mono">
            {shown
              ? <>from exposed keys, of {zec(shown.movedZat)} moved from legacy addresses · {hovered ? <>{dayLabel(shown.date)}: +{zec(shown.dayExposedZat)} exposed</> : <>to {dayLabel(shown.date)}</>}</>
              : 'Nothing moved yet'}
          </p>
        </div>
        {share.control}
      </div>

      <div className="mt-5 [&_.recharts-surface]:outline-none [&_.recharts-wrapper]:outline-none" onMouseLeave={() => setHoveredDate(null)}>
        {unavailable ? <p className="flex items-center justify-center text-xs font-mono text-muted" style={{ height: HEIGHT }} role="status">Post-quantum moves are temporarily unavailable.</p>
          : loading && !points.length ? <ChartSkeleton height={HEIGHT} />
          : !points.length ? <p className="flex items-center justify-center text-center text-xs font-mono text-muted px-4" style={{ height: HEIGHT }} role="status">
            No transparent {CURRENCY} has moved into Bonsai coins yet. The chart starts with the first move.
          </p>
          : <ResponsiveContainer width="100%" height={HEIGHT} initialDimension={{ width: 700, height: HEIGHT }} onResize={w => setWidth(w)}>
            <AreaChart data={points} margin={{ top: 8, right: 0, bottom: 0, left: 0 }}>
              <CartesianGrid vertical={false} stroke={colors.gridStroke} />
              <XAxis dataKey="t" type="number" scale="time" domain={['dataMin', 'dataMax']} ticks={axis.ticks} tickFormatter={axis.format}
                tickLine={false} axisLine={false} tick={{ fill: colors.axis, fontSize: 12 }} minTickGap={32} interval="preserveStartEnd" />
              <YAxis width={52} tickLine={false} axisLine={false} tick={{ fill: colors.axis, fontSize: 12 }} tickCount={4} domain={[0, niceCeil]}
                tickFormatter={(v: number) => formatCompactZec(BigInt(Math.round(v * 1e8)))} />
              <ChartTooltip content={<Scrub onScrub={setHoveredDate} />} cursor={{ stroke: colors.axis, strokeWidth: 1, strokeDasharray: '2 4' }} isAnimationActive={false} />
              <Area type="stepBefore" dataKey="exposed" stackId="moved" stroke={EXPOSED} strokeWidth={2} fill={EXPOSED} fillOpacity={0.2} dot={false}
                activeDot={{ r: 3, fill: EXPOSED, strokeWidth: 0 }} isAnimationActive={false} />
              <Area type="stepBefore" dataKey="hidden" stackId="moved" stroke={PQ} strokeWidth={1.5} fill={PQ} fillOpacity={0.08} dot={false}
                activeDot={{ r: 3, fill: PQ, strokeWidth: 0 }} isAnimationActive={false} />
            </AreaChart>
          </ResponsiveContainer>}
      </div>
      {!unavailable && points.length > 0 && (
        <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-caption text-secondary">
          <Key color={EXPOSED} label="From keys already on-chain" />
          <Key color={PQ} label="From keys still hidden" />
        </div>
      )}
      <p className="mt-3 text-caption text-muted">
        Running total at the end of each UTC day of the block, canonical blocks only. A key counts as exposed if the address had spent in an earlier block, or its key had appeared in an earlier output script. Value from shielded pools or mining is not included. The latest day may still be in progress.
      </p>
      {share.attribution}
    </section>
  );
}
