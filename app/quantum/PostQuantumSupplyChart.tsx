'use client';

import { useEffect, useMemo, useState } from 'react';
import { Area, AreaChart, CartesianGrid, ResponsiveContainer, XAxis, YAxis } from 'recharts';
import { ChartTooltip } from '@/components/charts/ChartTooltip';
import { useTheme } from '@/contexts/ThemeContext';
import { getChartColors } from '@/lib/chart-theme';
import { poolDateAxis } from '@/lib/pool-display';
import { useApiQuery } from '@/hooks/useApiQuery';
import { ChartSkeleton } from '@/components/ui/Skeleton';
import { PeriodPillTags } from '@/components/ui/PeriodPillTags';
import { CURRENCY } from '@/lib/config';
import { BONSAI_REFRESH_MS, formatCompactZec } from '@/lib/quantum-readiness';
import { useQuantumShare } from './QuantumShare';

type Range = '30d' | '90d' | '1y' | 'all';
const RANGES: Range[] = ['30d', '90d', '1y', 'all'];
const HEIGHT = 220;
const PQ = 'rgb(var(--color-pq-rgb))';

interface PostQuantumPoint { date: string; zat: string; zec: number }

/** Rounds the axis top up to a round step (2.5 -> 3, 1,234 -> 2,000). */
function niceCeil(max: number) {
  if (!(max > 0)) return 1;
  const step = 10 ** Math.floor(Math.log10(max));
  return Math.ceil(max / step) * step;
}

function dayLabel(date: string) {
  return new Date(`${date}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
}

/** Reports the hovered day to the headline instead of drawing a tooltip box. */
function Scrub({ active, payload, onScrub }: { active?: boolean; payload?: Array<{ payload?: PostQuantumPoint }>; onScrub: (date: string | null) => void }) {
  const date = active ? payload?.[0]?.payload?.date ?? null : null;
  useEffect(() => { onScrub(date); }, [date, onScrub]);
  return null;
}

/**
 * Daily post-quantum (Bonsai) supply: exact per UTC day from indexed Bonsai
 * outputs (created minus spent), served with the pool history. Before the
 * first Bonsai coin there is no series and the card says so.
 */
function PostQuantumSupplyChartContent({ embedded = false }: { embedded?: boolean }) {
  const { theme } = useTheme();
  const colors = getChartColors(theme);
  const [range, setRange] = useState<Range>('90d');
  const [hoveredDate, setHoveredDate] = useState<string | null>(null);
  const [width, setWidth] = useState(700);
  const { data, loading, error } = useApiQuery<{ postQuantum?: PostQuantumPoint[] | null }>(
    '/v1/shielded-pools/history', { period: range }, { refreshInterval: BONSAI_REFRESH_MS });

  // Bonsai coins start at NU8: drop the empty days before the first coin
  // (keeping one zero day as the baseline) so the chart shows the growth.
  const points = useMemo(() => {
    const all = (data?.postQuantum ?? []).map(p => ({ ...p, t: Date.parse(`${p.date}T00:00:00Z`) }));
    const first = all.findIndex(p => p.zec > 0);
    return first > 0 ? all.slice(first - 1) : all;
  }, [data]);
  const axis = useMemo(() => poolDateAxis(points.map(p => p.date), width - 70), [points, width]);
  const hovered = hoveredDate ? points.find(p => p.date === hoveredDate) ?? null : null;
  const latest = points.at(-1) ?? null;
  const shown = hovered ?? latest;
  const first = points[0] ?? null;
  const change = latest && first ? BigInt(latest.zat) - BigInt(first.zat) : null;
  const share = useQuantumShare<HTMLElement>('Post-quantum supply over time', 'pq-supply');
  const pills = <PeriodPillTags options={RANGES.map(r => ({ key: r, label: r === 'all' ? 'All' : r.toUpperCase() }))} value={range}
    onChange={r => { setRange(r); setHoveredDate(null); }} aria-label="Time range" />;
  const chart = (
    <>
      <div className="mt-5 [&_.recharts-surface]:outline-none [&_.recharts-wrapper]:outline-none" onMouseLeave={() => setHoveredDate(null)}>
          {loading && !points.length ? <ChartSkeleton height={HEIGHT} />
            : !points.length ? <p className="flex items-center justify-center text-xs font-mono text-muted" style={{ height: HEIGHT }} role="status">
              {error ? 'Post-quantum history is temporarily unavailable.' : 'No post-quantum coins yet. The chart starts with the first Bonsai coin after NU8.'}
            </p>
            : <ResponsiveContainer width="100%" height={HEIGHT} initialDimension={{ width: 700, height: HEIGHT }} onResize={w => setWidth(w)}>
              <AreaChart data={points} margin={{ top: 8, right: 0, bottom: 0, left: 0 }}>
                <defs>
                  <linearGradient id="pqFade" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor={PQ} stopOpacity={0.25} />
                    <stop offset="100%" stopColor={PQ} stopOpacity={0} />
                  </linearGradient>
                </defs>
                <CartesianGrid vertical={false} stroke={colors.gridStroke} />
                <XAxis dataKey="t" type="number" scale="time" domain={['dataMin', 'dataMax']} ticks={axis.ticks} tickFormatter={axis.format}
                  tickLine={false} axisLine={false} tick={{ fill: colors.axis, fontSize: 12 }} minTickGap={32} interval="preserveStartEnd" />
                <YAxis width={52} tickLine={false} axisLine={false} tick={{ fill: colors.axis, fontSize: 12 }} tickCount={4} domain={[0, niceCeil]}
                  tickFormatter={(v: number) => formatCompactZec(BigInt(Math.round(v * 1e8)))} />
                <ChartTooltip content={<Scrub onScrub={setHoveredDate} />} cursor={{ stroke: colors.axis, strokeWidth: 1, strokeDasharray: '2 4' }} isAnimationActive={false} />
                <Area type="stepAfter" dataKey="zec" stroke={PQ} strokeWidth={2} fill="url(#pqFade)" dot={false}
                  activeDot={{ r: 3, fill: PQ, strokeWidth: 0 }} isAnimationActive={false} />
              </AreaChart>
            </ResponsiveContainer>}
        </div>
        <p className="mt-3 text-caption text-muted">
          Unspent {CURRENCY} in post-quantum Bonsai coins at the end of each UTC day, from indexed chain data. Bonsai coins are part of the transparent pool and stay public.
        </p>
    </>
  );

  // Inside the migration meter card: the history only, under the meter's headline.
  if (embedded) {
    return (
      <div id="pq-supply" className="scroll-mt-28">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-sm text-secondary font-sans">
            {hovered ? <><span className="font-mono tabular-nums text-cipher-pq">{formatCompactZec(BigInt(hovered.zat))} {CURRENCY}</span> <span className="text-muted">on {dayLabel(hovered.date)}</span></> : 'Over time'}
          </p>
          {pills}
        </div>
        {chart}
      </div>
    );
  }

  return (
    <section ref={share.ref} id="pq-supply" className="card card-static h-full scroll-mt-28" aria-labelledby="pq-supply-heading">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="type-label text-muted uppercase mb-2"><span className="opacity-50" aria-hidden="true">{'>'}</span> POST_QUANTUM_SUPPLY</p>
          <h3 id="pq-supply-heading" className="type-section text-primary font-sans">How much {CURRENCY} is in Bonsai coins</h3>
          <p className="mt-3 type-metric tabular-nums" style={{ color: PQ }}>
            {shown ? formatCompactZec(BigInt(shown.zat)) : '—'} <span className="text-muted text-base">{CURRENCY}</span>
          </p>
          <p className="text-caption text-muted mt-1 font-mono">
            {shown ? (hovered ? dayLabel(shown.date) : `in Bonsai coins · ${dayLabel(shown.date)}`) : 'No post-quantum coins yet'}
            {!hovered && change !== null && change !== BigInt(0) && <> · <span className={change > BigInt(0) ? 'text-cipher-green' : 'text-cipher-orange'}>{change > BigInt(0) ? '+' : '−'}{formatCompactZec(change > BigInt(0) ? change : -change)}</span> this range</>}
          </p>
        </div>
        <div className="flex items-center gap-2">
          {pills}
          {share.control}
        </div>
      </div>

      {chart}
      {share.attribution}
    </section>
  );
}

/** Shown inside the post-quantum chapters, which are hidden on mainnet until the first Bonsai coin. */
export const PostQuantumSupplyChart = PostQuantumSupplyChartContent;
