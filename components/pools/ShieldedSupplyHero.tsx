'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { Area, AreaChart, CartesianGrid, Line, ResponsiveContainer, XAxis, YAxis } from 'recharts';
import { ChartTooltip } from '@/components/charts/ChartTooltip';
import { useTheme } from '@/contexts/ThemeContext';
import { getChartColors } from '@/lib/chart-theme';
import { zatToZec } from '@/lib/format-numbers';
import { formatPoolAmount, poolDateAxis } from '@/lib/pool-display';
import { useApiQuery } from '@/hooks/useApiQuery';
import { useUrlState } from '@/lib/use-url-state';
import { ShareableCard } from '@/components/ShareableCard';
import { ChartSkeleton } from '@/components/ui/Skeleton';
import { PoolCurrencyNote, PoolCurrencyToggle, usePoolCurrency } from './PoolCurrency';
import { PeriodPillTags } from '@/components/ui/PeriodPillTags';
import type { HistoryPoint } from './supply-history';
import { buildSupplyRows, formatSupplyShare, type SupplyRow, type SupplyRowKey } from './supply-rows';
import { MAX_SUPPLY_ZAT, SHIELDED_POOL_KEYS, type ShieldedPoolKey } from './supply-treemap-layout';
import { CURRENCY, isCrosslink } from '@/lib/config';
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
const ROW_LABEL: Record<SupplyRowKey, string> = {
  ...POOL_LABEL, transparent: 'Transparent', pq: 'Post-quantum', shielded: 'Shielded',
  lockboxes: 'Lockboxes', lockbox: 'Dev fund', fdldf: 'FDLDF',
  issued: 'Total issued', unmined: 'Not yet issued',
};
const POOL_ORDER: ShieldedPoolKey[] = [...SHIELDED_POOL_KEYS].reverse();
const CHART_HEIGHT = 280;
const UNISSUED_HATCH = 'repeating-linear-gradient(135deg, var(--color-text-muted) 0 1px, transparent 1px 5px)';
const SUPPLY_GRID = 'grid grid-cols-[minmax(0,1fr)_4.1rem_2.6rem_3.75rem] items-baseline gap-x-1.5 sm:grid-cols-[minmax(0,1fr)_5rem_4rem_5rem] sm:gap-x-3';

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
  const { currency, price, format } = usePoolCurrency();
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
  };
  // The all-time series starts on the day of the first Bonsai coin, so an earlier day held none.
  const weekAgoMs = Date.parse(current.updatedAt) - 7 * 86_400_000;
  const weekAgo = Number.isFinite(weekAgoMs) ? new Date(weekAgoMs).toISOString().slice(0, 10) : null;
  const pqStart = historyRes?.postQuantum?.[0]?.date;
  const pqWeekAgo = weekAgo == null ? undefined
    : pqByDate.get(weekAgo) ?? (range === 'all' && pqStart != null && weekAgo < pqStart ? 0 : undefined);
  const pqWeekDelta = current.bonsai != null && pqWeekAgo != null ? current.bonsai - Math.round(pqWeekAgo * 1e8) : null;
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

  const zat = (zec: number) => Math.round(zec * 1e8);
  const week = (key: string) => data.deltas[key]?.['7d'];
  // The supply table follows the scrubbed day when that snapshot has a verified
  // pool breakdown and consistent totals; otherwise it shows the latest one.
  const dayRows = scrubbed?.hasPoolBreakdown && scrubbed.chainSupply != null ? buildSupplyRows({
    transparent: zat(scrubbed.transparent), shielded: zat(scrubbed.shielded), chainSupply: zat(scrubbed.chainSupply),
    sprout: zat(scrubbed.sprout), sapling: zat(scrubbed.sapling), orchard: zat(scrubbed.orchard), ironwood: zat(scrubbed.ironwood),
    bonsai: scrubbed.postQuantum == null ? null : zat(scrubbed.postQuantum),
  }, {}, POOL_ORDER) : [];
  const showingDay = dayRows.length > 0;
  const supplyRows = showingDay ? dayRows : buildSupplyRows(current, {
    transparent: week('transparent'), shielded: week('shielded'), chainSupply: week('chainSupply'), bonsai: pqWeekDelta,
    sprout: week('sprout'), sapling: week('sapling'), orchard: week('orchard'), ironwood: week('ironwood'),
  }, POOL_ORDER);
  const pqColor = 'rgb(var(--color-pq-rgb))';
  const rowColor = (key: SupplyRowKey) => key === 'pq' ? pqColor
    : key === 'lockboxes' || key === 'lockbox' || key === 'fdldf' ? 'var(--color-text-muted)'
    : key === 'unmined' || key === 'issued' ? UNISSUED_HATCH : colors[key];
  // The bar shows each ZEC once: post-quantum is taken out of transparent.
  const pqRowZat = supplyRows.find(r => r.key === 'pq')?.zat ?? 0;
  const barRows = supplyRows.filter(r => r.key !== 'issued' && (!r.nested || r.key === 'pq'))
    .map(r => r.key === 'transparent' ? { ...r, zat: r.zat - pqRowZat } : r);

  const indexByTime = useMemo(() => new Map(points.map((p, i) => [p.t, i])), [points]);
  const onScrub = useCallback((t: number | null) => {
    const index = t == null ? undefined : indexByTime.get(t);
    setActiveIndex(index ?? null);
  }, [indexByTime]);


  const yFormat = (v: number) => metric === 'share' ? `${v}%` : metric === 'pq' ? v.toLocaleString('en-US', { maximumFractionDigits: 2 }) : format(v, false);
  const shareText = `${share == null ? '—' : share.toFixed(1) + '%'} of issued ZEC is shielded — ${Math.round(live.shielded).toLocaleString('en-US')} ZEC.\n\nhttps://zecblock.com/pools`;

  const rowsFor = (...keys: SupplyRowKey[]) => supplyRows.filter(r => keys.includes(r.key));
  const funds = rowsFor('lockbox', 'fdldf');
  const supplyRow = ({ key, zat: value, pct, delta, nested }: SupplyRow) => {
    const pool = SHIELDED_POOL_KEYS.find(k => k === key) ?? null;
    // Coins that do not exist yet have no market value, so this row stays in ZEC.
    const inZec = key === 'unmined' && currency === 'usd';
    const amount = inZec ? formatPoolAmount(value / 1e8, 'zec', null, CURRENCY) : format(zatToZec(value), false);
    const change = delta == null ? null : inZec ? formatPoolAmount(delta / 1e8, 'zec', null, false) : format(zatToZec(delta), false);
    const signed = change == null || change === '—' ? '—' : `${delta! > 0 ? '+' : ''}${change}`;
    const sum = key === 'issued' || key === 'unmined';
    // Issuance is neither good nor bad news, so the sums stay neutral.
    const tone = !delta || sum ? 'text-muted' : delta > 0 ? 'text-cipher-green' : 'text-cipher-orange';
    return <li key={key} onMouseEnter={() => setFocusPool(pool)} onMouseLeave={() => setFocusPool(null)} className={`${SUPPLY_GRID} py-1.5`}>
      <span className={`flex items-center gap-2 whitespace-nowrap text-sm ${nested ? 'pl-4 text-secondary' : 'text-primary'} ${key === 'issued' ? 'font-semibold' : ''}`}>
        {key !== 'issued' && <span className={`h-2 w-2 shrink-0 rounded-full ${key === 'unmined' ? 'border border-current text-muted' : ''}`} style={key === 'unmined' ? undefined : { background: rowColor(key) }} aria-hidden="true" />}
        {key === 'ironwood' && !isCrosslink ? <a href="/ironwood" className="underline-offset-4 hover:underline">{ROW_LABEL[key]}</a> : ROW_LABEL[key]}
      </span>
      <span className={`whitespace-nowrap text-right font-mono text-xs tabular-nums sm:text-sm ${key === 'issued' ? 'font-semibold' : ''} ${key === 'shielded' ? 'text-cipher-gold' : key === 'pq' ? 'text-cipher-pq' : nested ? 'text-secondary' : 'text-primary'}`}>{amount}</span>
      <span className="text-right font-mono text-caption tabular-nums text-secondary">{formatSupplyShare(pct)}</span>
      <span className={`whitespace-nowrap text-right font-mono text-caption tabular-nums ${tone}`}>{showingDay ? '' : signed}</span>
    </li>;
  };
  const supplyHead = (className = '') => <div className={`${SUPPLY_GRID} pb-1 text-caption font-mono text-muted ${className}`} aria-hidden="true">
    <span /><span className="text-right">{currency === 'usd' ? 'USD' : CURRENCY}</span><span className="text-right">% 21M</span><span className="text-right">{showingDay ? '' : '7d'}</span>
  </div>;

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

    {/* Where every ZEC under the cap sits */}
    <section id="breakdown" aria-labelledby="breakdown-heading" className={`${card} scroll-mt-56 sm:scroll-mt-36`}>
      <div className="mb-4 flex items-baseline justify-between gap-3">
        <h2 id="breakdown-heading" className={cardTitle}>Where all 21M {CURRENCY} sit</h2>
        <span className="text-caption font-mono text-muted">{showingDay ? fullDate(scrubbed!.date) : 'Latest snapshot'}</span>
      </div>
      {supplyRows.length > 0 ? <>
        <div className="mb-3 flex h-2.5 w-full gap-0.5 overflow-hidden rounded-full" role="img"
          aria-label={barRows.map(r => `${ROW_LABEL[r.key]} ${(r.zat / MAX_SUPPLY_ZAT * 100).toFixed(1)}%`).join(', ')}>
          {barRows.map(r => <span key={r.key} style={{ width: `${r.key === 'pq' ? Math.max(r.zat / MAX_SUPPLY_ZAT * 100, 0.4) : r.zat / MAX_SUPPLY_ZAT * 100}%`, background: rowColor(r.key) }} />)}
        </div>
        <div className="grid gap-y-1 lg:grid-cols-2 lg:gap-x-12">
          <div>
            {supplyHead()}
            <ul>
              {rowsFor('transparent', 'pq', 'lockboxes').map(supplyRow)}
              {funds.length > 0 && <li className="pb-1.5 pl-4 text-caption font-mono text-muted">{funds.map(f => `${ROW_LABEL[f.key]} ${format(zatToZec(f.zat), false)}`).join(' · ')}</li>}
            </ul>
          </div>
          <div>
            {supplyHead('hidden lg:grid')}
            <ul>{rowsFor('shielded', ...POOL_ORDER).map(supplyRow)}</ul>
          </div>
        </div>
        <ul className="mt-2 grid border-t border-cipher-border pt-2 lg:grid-cols-2 lg:gap-x-12">{rowsFor('issued', 'unmined').map(supplyRow)}</ul>
      </> : <p className="text-caption text-muted" role="status">Supply totals for this snapshot are missing or inconsistent.</p>}
    </section>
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
    <div className="h-[30rem] lg:h-80 rounded-xl border border-cipher-border bg-cipher-card" />
  </div>;
}
