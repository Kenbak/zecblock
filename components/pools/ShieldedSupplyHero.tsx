'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { Area, AreaChart, CartesianGrid, Line, ResponsiveContainer, XAxis, YAxis } from 'recharts';
import { ChartTooltip } from '@/components/charts/ChartTooltip';
import { useTheme } from '@/contexts/ThemeContext';
import { getChartColors } from '@/lib/chart-theme';
import { zatToZec } from '@/lib/format-numbers';
import { poolDateAxis } from '@/lib/pool-display';
import { useApiQuery } from '@/hooks/useApiQuery';
import { useUrlState } from '@/lib/use-url-state';
import { ShareableCard } from '@/components/ShareableCard';
import { ChartSkeleton } from '@/components/ui/Skeleton';
import { PoolCurrencyNote, PoolCurrencyToggle, usePoolCurrency } from './PoolCurrency';
import { PeriodPillTags } from '@/components/ui/PeriodPillTags';
import type { HistoryPoint } from './supply-history';
import { buildTopLevelSegments, MAX_SUPPLY_ZAT, SHIELDED_POOL_KEYS, type ShieldedPoolKey } from './supply-treemap-layout';
import { CURRENCY } from '@/lib/config';
import type { PoolOverviewData } from './PoolOverviewHero';

type Range = '7d' | '30d' | '90d' | '1y' | 'all';
type Metric = 'total' | 'pools' | 'public' | 'share' | 'pq';

const RANGES: Range[] = ['7d', '30d', '90d', '1y', 'all'];
const METRICS: { key: Metric; label: string }[] = [
  { key: 'total', label: 'Total' },
  { key: 'pools', label: 'By pool' },
  { key: 'public', label: 'vs public' },
  { key: 'share', label: '% shielded' },
];
const POOL_LABEL: Record<ShieldedPoolKey, string> = { sprout: 'Sprout', sapling: 'Sapling', orchard: 'Orchard', ironwood: 'Ironwood' };
const POOL_ORDER: ShieldedPoolKey[] = [...SHIELDED_POOL_KEYS].reverse();
const CHART_HEIGHT = 280;

interface Point extends HistoryPoint { shieldedSupplyPct: number | null; postQuantum?: number | null }
interface PostQuantumPoint { date: string; zat: string; zec: number }

/** Rounds an axis top up to a round step (2.5 -> 3, 1,234 -> 2,000). */
function niceCeil(max: number) {
  if (!(max > 0)) return 1;
  const step = 10 ** Math.floor(Math.log10(max));
  return Math.ceil(max / step) * step;
}

function fullDate(value: string, time = false) {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return 'Date unavailable';
  return date.toLocaleString('en-GB', {
    day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC',
    ...(time ? { hour: '2-digit', minute: '2-digit' } as const : {}),
  }) + (time ? ' UTC' : '');
}

/** Reports the hovered x value; the page headline is the tooltip. */
function ScrubReporter({ active, label, onScrub }: { active?: boolean; label?: number | string; onScrub: (t: number | null) => void }) {
  const t = active && label != null ? Number(label) : null;
  useEffect(() => { onScrub(Number.isFinite(t) ? t : null); }, [t, onScrub]);
  return null;
}

export function ShieldedSupplyHero({ data }: { data: PoolOverviewData }) {
  const { theme } = useTheme();
  const colors = getChartColors(theme);
  const { currency, price, format, formatSupplySegment } = usePoolCurrency();
  const [range, setRange] = useUrlState<Range>('range', 'all', RANGES);
  const [metricChoice, setMetric] = useState<Metric>('total');
  const [activeIndex, setActiveIndex] = useState<number | null>(null);
  const [focusPool, setFocusPool] = useState<ShieldedPoolKey | null>(null);
  const [chartWidth, setChartWidth] = useState(800);

  const { data: historyRes, loading, error } = useApiQuery<{ points: Point[]; postQuantum?: PostQuantumPoint[] | null }>('/v1/shielded-pools/history', { period: range }, { refreshInterval: 300_000 });
  // Post-quantum (Bonsai) supply is exact per UTC day; join it by date so the
  // vs-public view can show it beside transparent. Absent before NU8.
  const pqByDate = useMemo(() => new Map((historyRes?.postQuantum ?? []).map(p => [p.date, p.zec])), [historyRes]);
  const hasPq = useMemo(() => [...pqByDate.values()].some(v => v > 0), [pqByDate]);
  // Post-quantum gets its own view, on its own scale: early on it is far too
  // small to see beside transparent. Offered only once a Bonsai coin exists.
  const metric: Metric = metricChoice === 'pq' && !hasPq ? 'total' : metricChoice;
  const metrics = hasPq ? [...METRICS, { key: 'pq' as const, label: 'Post-quantum' }] : METRICS;
  const poolPoints = useMemo(() => (historyRes?.points ?? []).filter(p => Number.isFinite(p.shielded) && Number.isFinite(Date.parse(p.date)))
    .map(p => ({ ...p, t: Date.parse(p.date), postQuantum: pqByDate.get(String(p.date).slice(0, 10)) ?? null })), [historyRes, pqByDate]);
  // The post-quantum view draws its own exact daily series, so it does not
  // depend on a pool snapshot existing for each day. Only `date`, `t` and
  // `postQuantum` are read in that view.
  const pqPoints = useMemo(() => (historyRes?.postQuantum ?? []).filter(p => Number.isFinite(Date.parse(p.date)))
    .map(p => ({ date: p.date, t: Date.parse(p.date), postQuantum: p.zec }) as unknown as (typeof poolPoints)[number]), [historyRes]);
  const points = metric === 'pq' ? pqPoints : poolPoints;
  const axis = useMemo(() => poolDateAxis(points.map(p => p.date), chartWidth - 80), [points, chartWidth]);
  // Short ranges fit the axis to the period so day-to-day changes are visible.
  // ALL keeps a zero baseline; comparisons of very different series (by pool,
  // vs public) stay zero-based too.
  const fittedY = useMemo(() => {
    if (metric !== 'total' || range === 'all' || points.length < 2) return null;
    const values = points.map(p => p.shielded);
    const min = Math.min(...values), max = Math.max(...values);
    const pad = Math.max((max - min) * 0.3, max * 0.002);
    const step = 10 ** Math.floor(Math.log10(Math.max(pad, 1)));
    return { lo: Math.max(0, Math.floor((min - pad) / step) * step), hi: Math.ceil((max + pad) / step) * step };
  }, [metric, range, points]);

  const scrubbed = activeIndex != null ? points[activeIndex] : null;
  const current = data.current;
  const live = {
    shielded: zatToZec(current.shielded),
    chainSupply: zatToZec(current.chainSupply),
    sprout: zatToZec(current.sprout), sapling: zatToZec(current.sapling),
    orchard: zatToZec(current.orchard), ironwood: zatToZec(current.ironwood),
  };
  // Pool rows follow the scrubbed day only when that snapshot has a verified pool breakdown.
  const poolSource = scrubbed?.hasPoolBreakdown ? scrubbed : live;
  const shielded = scrubbed ? scrubbed.shielded : live.shielded;
  const share = scrubbed
    ? scrubbed.shieldedSupplyPct
    : live.chainSupply > 0 ? live.shielded / live.chainSupply * 100 : null;
  const weekDelta = data.deltas.shielded?.['7d'];
  const usdBlocked = currency === 'usd' && price == null;

  const pqLive = zatToZec(current.bonsai ?? 0);
  const pqShown = scrubbed ? scrubbed.postQuantum ?? null : pqLive;
  const headline = metric === 'pq'
    ? pqShown == null ? '—' : usdBlocked ? '—'
      : currency === 'usd' ? new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 }).format(pqShown * price!)
      : pqShown.toLocaleString('en-US', { maximumFractionDigits: pqShown < 100 ? 2 : 0 })
    : metric === 'share'
    ? share == null ? '—' : `${share.toFixed(2)}%`
    : usdBlocked ? '—'
    : currency === 'usd'
      ? new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 }).format(shielded * price!)
      : Math.round(shielded).toLocaleString('en-US');

  const topLevel = buildTopLevelSegments({
    transparent: current.transparent, shielded: current.shielded, chainSupply: current.chainSupply,
    colors: { transparent: colors.transparent, shielded: colors.shielded, unmined: colors.transparent },
  });
  // Post-quantum (Bonsai, NU8) coins are part of public supply. Split them out
  // of it in the 21M card so they show at a glance, not only in a footnote.
  const pqZat = current.bonsai ?? 0;
  const pqRow = { key: 'pq', label: 'Post-quantum', zat: pqZat, color: 'rgb(var(--color-pq-rgb))' };
  const showPq = pqZat > 0 && topLevel.some(s => s.key === 'public' && s.zat >= pqZat);
  // The bar splits public into legacy-key and post-quantum parts; the list
  // keeps the public total and nests post-quantum under it.
  const capRows = showPq
    ? topLevel.flatMap(s => s.key === 'public' ? [{ ...s, zat: s.zat - pqZat }, pqRow] : [s])
    : topLevel;
  // The lockbox (deferred dev fund) is issued but not held by anyone yet; list
  // it under public like post-quantum, from the node's value pool.
  // From NU8 the Future Dev and Legal Defense Fund (ZIP 1018) is a second
  // lockbox with its own value pool; it appears only once it holds value.
  const lockboxZat = current.lockbox ?? 0;
  const fdldfZat = current.fdldf ?? 0;
  const publicZat = topLevel.find(s => s.key === 'public')?.zat ?? 0;
  const showLockbox = lockboxZat > 0 && publicZat >= lockboxZat + (showPq ? pqZat : 0);
  const showFdldf = fdldfZat > 0 && publicZat >= fdldfZat + (showLockbox ? lockboxZat : 0) + (showPq ? pqZat : 0);
  const lockboxRow = { key: 'lockbox', label: showFdldf ? 'Dev fund lockbox' : 'Lockbox', zat: lockboxZat, color: 'var(--color-text-muted)' };
  const fdldfRow = { key: 'fdldf', label: 'FDLDF lockbox', zat: fdldfZat, color: 'var(--color-text-muted)' };
  const nestedRows = [...(showPq ? [pqRow] : []), ...(showLockbox ? [lockboxRow] : []), ...(showFdldf ? [fdldfRow] : [])];
  const listRows = topLevel.flatMap(s => s.key === 'public' ? [s, ...nestedRows] : [s]);
  const nsmBurnedZat = current.nsmBurned ?? 0;

  const indexByTime = useMemo(() => new Map(points.map((p, i) => [p.t, i])), [points]);
  const onScrub = useCallback((t: number | null) => {
    const index = t == null ? undefined : indexByTime.get(t);
    setActiveIndex(index ?? null);
  }, [indexByTime]);


  const yFormat = (v: number) => metric === 'share' ? `${v}%` : metric === 'pq' ? v.toLocaleString('en-US', { maximumFractionDigits: 2 }) : format(v, false);
  const shareText = `${share == null ? '—' : share.toFixed(1) + '%'} of issued ZEC is shielded — ${Math.round(live.shielded).toLocaleString('en-US')} ZEC.\n\nhttps://zecblock.com/pools`;

  const card = 'rounded-xl border border-cipher-border bg-cipher-card p-4 sm:p-6';
  const cardTitle = 'text-sm font-semibold leading-snug text-primary';

  return <div className="space-y-4">
    <ShareableCard title={metric === 'pq' ? 'Post-quantum supply' : 'Shielded supply'} className="" sharePath="/pools" shareText={shareText} fileName="zecblock-shielded-supply.png"
      footerNote={scrubbed ? `Daily snapshot · ${fullDate(scrubbed.date)}` : `Latest snapshot · ${fullDate(current.updatedAt, true)}`}>
      <div className="flex flex-col gap-5 lg:flex-row lg:items-end lg:justify-between">
        <div>
          <p className="flex items-baseline gap-2 font-light tabular-nums text-primary" aria-live="polite">
            <span className="text-4xl sm:text-6xl tracking-tight" style={metric === 'pq' ? { color: 'rgb(var(--color-pq-rgb))' } : undefined}>{headline}</span>
            {metric !== 'share' && currency === 'zec' && <span className="text-lg sm:text-xl text-muted">{CURRENCY}</span>}
          </p>
          <p className="mt-2 min-h-5 text-xs font-mono text-muted">
            {metric === 'pq' ? <>{scrubbed && <><span className="text-secondary">{fullDate(scrubbed.date)}</span><span className="mx-2 opacity-40">·</span></>}<span>in post-quantum Bonsai coins, part of transparent supply</span></> : scrubbed ? <><span className="text-secondary">{fullDate(scrubbed.date)}</span>{metric !== 'share' && share != null && <><span className="mx-2 opacity-40">·</span><span className="text-cipher-gold">{share.toFixed(1)}%</span> of issued ZEC</>}</> : <>
              {metric === 'share'
                ? <span>{format(live.shielded)} in shielded pools</span>
                : <span><span className="text-cipher-gold">{share == null ? '—' : `${share.toFixed(1)}%`}</span> of issued {CURRENCY}</span>}
              {weekDelta != null && Number.isFinite(weekDelta) && <>
                <span className="mx-2 opacity-40">·</span>
                <span className={weekDelta >= 0 ? 'text-cipher-green' : 'text-cipher-orange'}>{weekDelta >= 0 && !usdBlocked ? '+' : ''}{format(zatToZec(weekDelta))}</span> this week
              </>}
            </>}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2" data-html2canvas-ignore="true">
          <PeriodPillTags options={metrics.map(m => ({ key: m.key, label: m.label }))} value={metric} onChange={setMetric} aria-label="Chart metric" />
          <PeriodPillTags options={RANGES.map(r => ({ key: r, label: r === 'all' ? 'All' : r.toUpperCase() }))} value={range} onChange={r => { setRange(r); setActiveIndex(null); }} aria-label="Time range" />
          <PoolCurrencyToggle />
        </div>
      </div>

      <div className="mt-6 [&_.recharts-surface]:outline-none [&_.recharts-wrapper]:outline-none" onMouseLeave={() => setActiveIndex(null)}>
        {loading && !points.length ? <ChartSkeleton height={CHART_HEIGHT} />
          : !points.length ? <p className="flex items-center justify-center text-xs font-mono text-muted" style={{ height: CHART_HEIGHT }} role="status">{error ? 'Supply history is temporarily unavailable.' : 'No supply history for this range.'}</p>
          : usdBlocked && metric !== 'share' ? <p className="flex items-center justify-center text-xs font-mono text-muted" style={{ height: CHART_HEIGHT }} role="status">A fresh quote is needed to display USD. Switch to ZEC.</p>
          : <ResponsiveContainer width="100%" height={CHART_HEIGHT} initialDimension={{ width: 800, height: CHART_HEIGHT }} onResize={w => setChartWidth(w)}>
            <AreaChart data={points} margin={{ top: 8, right: 0, bottom: 0, left: 0 }} onMouseLeave={() => setActiveIndex(null)}>
              <defs>
                <linearGradient id="shieldedFade" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor={colors.shielded} stopOpacity={0.2} />
                  <stop offset="100%" stopColor={colors.shielded} stopOpacity={0} />
                </linearGradient>
              </defs>
              <CartesianGrid vertical={false} stroke={colors.gridStroke} />
              <XAxis dataKey="t" type="number" scale="time" domain={['dataMin', 'dataMax']} ticks={axis.ticks} tickFormatter={axis.format}
                tickLine={false} axisLine={false} tick={{ fill: colors.axis, fontSize: 12 }} minTickGap={32} interval="preserveStartEnd" />
              <YAxis width={56} tickLine={false} axisLine={false} tick={{ fill: colors.axis, fontSize: 12 }} tickCount={4}
                tickFormatter={yFormat} domain={fittedY ? [fittedY.lo, fittedY.hi] : metric === 'share' ? ['auto', 'auto'] : metric === 'pq' ? [0, niceCeil] : [0, 'auto']} />
              <ChartTooltip content={<ScrubReporter onScrub={onScrub} />} cursor={{ stroke: colors.axis, strokeWidth: 1, strokeDasharray: '2 4' }} isAnimationActive={false} />
              {metric === 'total' && <Area type="linear" dataKey="shielded" stroke={colors.shielded} strokeWidth={2} fill="url(#shieldedFade)" dot={false}
                baseValue={fittedY ? fittedY.lo : undefined}
                activeDot={{ r: 3, fill: colors.shielded, strokeWidth: 0 }} isAnimationActive={false} />}
              {metric === 'share' && <Line type="linear" dataKey="shieldedSupplyPct" stroke={colors.shielded} strokeWidth={2} dot={false}
                activeDot={{ r: 3, fill: colors.shielded, strokeWidth: 0 }} isAnimationActive={false} connectNulls={false} />}
              {metric === 'public' && <Line type="linear" dataKey="transparent" stroke={colors.transparent} strokeWidth={2} dot={false}
                activeDot={{ r: 3, fill: colors.transparent, strokeWidth: 0 }} isAnimationActive={false} />}
              {metric === 'pq' && <Area type="stepAfter" dataKey="postQuantum" stroke="rgb(var(--color-pq-rgb))" strokeWidth={2} fill="rgb(var(--color-pq-rgb) / 0.12)" dot={false}
                activeDot={{ r: 3, fill: 'rgb(var(--color-pq-rgb))', strokeWidth: 0 }} isAnimationActive={false} connectNulls={false} />}
              {metric === 'public' && <Area type="linear" dataKey="shielded" stroke={colors.shielded} strokeWidth={2} fill="url(#shieldedFade)" dot={false}
                activeDot={{ r: 3, fill: colors.shielded, strokeWidth: 0 }} isAnimationActive={false} />}
              {metric === 'pools' && POOL_ORDER.map(key => <Line key={key} type="linear" dataKey={key} stroke={colors[key]} dot={false}
                strokeWidth={focusPool === key ? 2.25 : 1.5} strokeOpacity={focusPool && focusPool !== key ? 0.2 : 1}
                activeDot={{ r: 3, fill: colors[key], strokeWidth: 0 }} isAnimationActive={false} />)}
            </AreaChart>
          </ResponsiveContainer>}
        {fittedY && points.length > 0 && <p className="mt-2 text-caption font-mono text-muted">Scaled to this range · axis starts at {format(fittedY.lo, false)}</p>}
        {(metric === 'public' || metric === 'pools') && points.length > 0 && <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-caption text-muted" aria-label="Chart legend">
          {(metric === 'public' ? [['shielded', 'Shielded'], ['transparent', 'Transparent']] as const : POOL_ORDER.map(k => [k, POOL_LABEL[k]] as const)).map(([key, label]) =>
            <span key={key} className="flex items-center gap-2 py-1"><span className="h-2 w-2 rounded-sm" style={{ background: colors[key] }} />{label}</span>)}
        </div>}
      </div>
      <PoolCurrencyNote />
    </ShareableCard>

    <div className="grid gap-4 lg:grid-cols-5">
      {/* Pools */}
      <section aria-labelledby="pools-heading" className={`${card} lg:col-span-3`}>
        <div className="mb-2 flex items-baseline justify-between gap-3">
          <h2 id="pools-heading" className={cardTitle}>Inside shielded</h2>
          <span className="text-caption font-mono text-muted">{scrubbed?.hasPoolBreakdown ? fullDate(scrubbed.date) : 'Share of shielded · 7d change'}</span>
        </div>
        <ul>
          {POOL_ORDER.map(key => {
            const value = poolSource[key];
            const denominator = scrubbed?.hasPoolBreakdown ? scrubbed.shielded : live.shielded;
            const pct = denominator > 0 ? value / denominator * 100 : 0;
            const delta = data.deltas[key]?.['7d'];
            const showDelta = !scrubbed?.hasPoolBreakdown && delta != null && Number.isFinite(delta);
            return <li key={key} onMouseEnter={() => setFocusPool(key)} onMouseLeave={() => setFocusPool(null)}
              className="grid grid-cols-[1fr_auto] items-center gap-x-4 gap-y-2 border-b border-cipher-border/60 py-3 last:border-0 sm:grid-cols-[7rem_1fr_6.5rem_5rem]">
              <span className="flex items-center gap-2.5 text-sm text-primary">
                <span className="h-2 w-2 rounded-full" style={{ background: colors[key] }} aria-hidden="true" />
                {key === 'ironwood' ? <a href="/ironwood" className="underline-offset-4 hover:underline">{POOL_LABEL[key]}</a> : POOL_LABEL[key]}
              </span>
              <span className="text-right text-sm font-mono tabular-nums text-primary sm:order-3">{format(value)}</span>
              <span className="col-span-2 flex items-center gap-3 sm:order-2 sm:col-span-1">
                <span className="h-1 flex-1 overflow-hidden rounded-full bg-glass-6">
                  <span className="block h-full rounded-full" style={{ width: `${Math.max(pct, value > 0 ? 0.6 : 0)}%`, background: colors[key] }} />
                </span>
                <span className="w-12 text-right text-caption font-mono tabular-nums text-secondary">{pct.toFixed(1)}%</span>
              </span>
              <span className={`hidden text-right text-caption font-mono tabular-nums sm:order-4 sm:block ${!showDelta ? 'text-muted' : delta! > 0 ? 'text-cipher-green' : delta! < 0 ? 'text-cipher-orange' : 'text-muted'}`}>
                {showDelta ? `${delta! > 0 && !usdBlocked ? '+' : ''}${format(zatToZec(delta!))}` : '—'}
              </span>
            </li>;
          })}
        </ul>
      </section>

      {/* 21M cap */}
      <section aria-labelledby="cap-heading" className={`${card} lg:col-span-2 flex flex-col`}>
        <div className="mb-5 flex items-baseline justify-between gap-3">
          <h2 id="cap-heading" className={cardTitle}>Where all 21M {CURRENCY} sit</h2>
        </div>
        {topLevel.length > 0 ? <>
          <div className="flex h-2.5 w-full gap-0.5 overflow-hidden rounded-full" role="img"
            aria-label={capRows.map(s => `${s.label} ${(s.zat / MAX_SUPPLY_ZAT * 100).toFixed(1)}%`).join(', ')}>
            {capRows.map(s => <span key={s.key} style={{ width: `${s.key === 'pq' ? Math.max(s.zat / MAX_SUPPLY_ZAT * 100, 0.6) : s.zat / MAX_SUPPLY_ZAT * 100}%`, background: s.key === 'unmined' ? 'var(--color-glass-6)' : s.color, opacity: s.key === 'public' ? 0.55 : 1 }} />)}
          </div>
          <dl className="mt-5 space-y-3">
            {listRows.map(s => <div key={s.key} className={`flex items-baseline justify-between gap-3${s.key === 'pq' || s.key === 'lockbox' || s.key === 'fdldf' ? ' -mt-1.5 pl-4' : ''}`}>
              <dt className="flex items-center gap-2 text-caption font-mono text-muted">
                <span className="h-2 w-2 rounded-full" style={{ background: s.key === 'unmined' ? 'var(--color-glass-6)' : s.color, opacity: s.key === 'public' ? 0.55 : 1 }} aria-hidden="true" />
                {s.key === 'public' ? 'Public' : s.key === 'pq' ? 'Post-quantum' : s.key === 'lockbox' || s.key === 'fdldf' ? s.label : s.key === 'unmined' ? 'Not yet issued' : 'Shielded'}
              </dt>
              <dd className="text-sm font-mono tabular-nums">
                <span className={s.key === 'shielded' ? 'text-cipher-gold' : s.key === 'pq' ? 'text-cipher-pq' : 'text-primary'}>{formatSupplySegment(s)}</span>
                <span className="ml-3 inline-block w-12 text-right text-caption text-muted">{(s.zat / MAX_SUPPLY_ZAT * 100).toFixed(1)}%</span>
              </dd>
            </div>)}
          </dl>
          <p className="mt-auto pt-5 text-caption leading-relaxed text-muted">Public includes transparent balances and other issued value such as the lockbox{showLockbox ? ', the deferred development fund held by the protocol' : ''}{showFdldf ? <>. Since NU8 a second lockbox, the Future Dev and Legal Defense Fund (<a href="https://zips.z.cash/zip-1018" className="underline underline-offset-4 hover:text-primary" rel="noopener noreferrer">ZIP 1018</a>), receives the 8% that funded Zcash Community Grants; neither lockbox can be spent until a future upgrade defines how</> : null}{showPq ? '. Post-quantum is the part of it in Bonsai coins, locked to hash-based keys' : ''}.{nsmBurnedZat > 0 ? <> The Network Sustainability Mechanism (ZIP 233) has removed {formatSupplySegment({ key: 'nsm', zat: nsmBurnedZat })} from circulation; it goes back to the unissued supply, so it counts as not yet issued.</> : null} Latest snapshot.</p>
        </> : <p className="text-caption text-muted" role="status">Supply totals for this snapshot are missing or inconsistent.</p>}
      </section>
    </div>
  </div>;
}

export function ShieldedSupplySkeleton() {
  return <div aria-busy="true" aria-label="Loading shielded supply" className="space-y-4 animate-pulse">
    <div className="rounded-xl border border-cipher-border bg-cipher-card p-4 sm:p-6">
      <div className="h-4 w-32 rounded bg-glass-4" />
      <div className="mt-6 h-12 sm:h-14 w-72 rounded-lg bg-glass-4" />
      <div className="mt-3 h-4 w-56 rounded bg-glass-4" />
      <div className="mt-6 rounded-lg bg-glass-3" style={{ height: CHART_HEIGHT }} />
    </div>
    <div className="grid gap-4 lg:grid-cols-5">
      <div className="h-64 rounded-xl border border-cipher-border bg-cipher-card lg:col-span-3" />
      <div className="h-64 rounded-xl border border-cipher-border bg-cipher-card lg:col-span-2" />
    </div>
  </div>;
}
