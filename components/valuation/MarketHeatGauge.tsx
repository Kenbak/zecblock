'use client';
import { useCallback } from 'react';
import { ChartShareControl } from '@/components/charts/ChartShareControl';
import { useTheme } from '@/contexts/ThemeContext';
import { getChartColors } from '@/lib/chart-theme';
import { GAUGE, GAUGE_NEEDLE, GAUGE_SEGMENTS, needleAngle } from '@/lib/heat-gauge';
import { HEAT_BANDS, heatBand, type HeatReading, type MarketHeat } from '@/lib/valuation';

const READINGS: Record<HeatReading['key'], { label: string; format: (value: number) => string }> = {
  costBasis: { label: 'Cost basis', format: v => `${v.toFixed(2)} MVRV, ${v >= 1 ? 'above' : 'below'} modeled basis` },
  trend: { label: 'Trend', format: v => `${v >= 1 ? '+' : ''}${((v - 1) * 100).toFixed(1)}% vs 200-day average` },
  spending: { label: 'Spending', format: v => `${v.toFixed(3)} SOPR, 7-day average` },
};
const day = (value: string) => new Date(`${value}T00:00:00Z`).toLocaleDateString('en-US', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });

/** Shares the live card (/cards/market-heat/image) with a link back to the gauge. */
function MarketHeatShare({ heat }: { heat: MarketHeat | null }) {
  const capture = useCallback(async () => {
    // The shared cache may serve an image up to 11 minutes old; a per-minute URL matches the gauge on screen.
    const response = await fetch(`/cards/market-heat/image?at=${Math.floor(Date.now() / 60_000)}`);
    if (!response.ok) throw new Error('Market heat card unavailable');
    return response.blob();
  }, []);
  return <ChartShareControl title="Zcash market heat" shareUrl="https://zecblock.com/valuation#market-heat" fileName="zecblock-market-heat.png" capture={capture} disabled={!heat}
    shareText={heat ? `Zcash market heat: ${heat.score}/100, ${heat.band.toLowerCase()} against its own past year` : 'Zcash market heat'} />;
}

/** Overall reading: where ZEC sits against its own past year. */
export function MarketHeatGauge({ heat, longHeat, loading }: { heat: MarketHeat | null; longHeat: MarketHeat | null; loading: boolean }) {
  const { theme } = useTheme();
  const c = getChartColors(theme);
  const active = heat ? HEAT_BANDS.indexOf(heat.band) : -1;

  return <div className="grid md:grid-cols-[280px_minmax(0,1fr)] gap-x-12 gap-y-6 items-center">
    <div className="w-full max-w-[280px] mx-auto">
      <svg viewBox={`0 0 ${GAUGE.width} ${GAUGE.height}`} className="block w-full" role="img" aria-label={heat ? `Market heat ${heat.score} out of 100: ${heat.band}` : loading ? 'Market heat loading' : 'Market heat unavailable'}>
        {GAUGE_SEGMENTS.map((arc, i) => <path key={arc.color} d={arc.d} fill={c[arc.color]} opacity={i === active ? 1 : 0.6} />)}
        {heat && <g className="motion-safe:transition-transform motion-safe:duration-700" style={{ transform: `rotate(${needleAngle(heat.score)}deg)`, transformOrigin: `${GAUGE.center}px ${GAUGE.center}px` }}>
          <path d={GAUGE_NEEDLE} fill={c.tooltipText} />
        </g>}
        <circle cx={GAUGE.center} cy={GAUGE.center} r={GAUGE.hub} fill={c.tooltipBg} stroke={heat ? c[GAUGE_SEGMENTS[active].color] : c.grid} strokeWidth="2.5" />
        <text x={GAUGE.center} y={GAUGE.center} textAnchor="middle" dominantBaseline="central" fill={c.tooltipText} fontSize="17" fontWeight="600" className="font-mono tabular-nums">{heat ? heat.score : '—'}</text>
      </svg>
      <div className="flex justify-between text-caption font-mono text-muted mt-1" aria-hidden="true"><span>Cold</span><span>Hot</span></div>
    </div>
    <div className="min-w-0">
      <div className="flex items-center justify-between gap-3 mb-1"><p className="text-caption font-mono text-muted">MARKET HEAT · LAST 365 DAYS</p><MarketHeatShare heat={heat} /></div>
      <h2 className="text-2xl font-semibold text-primary">{heat ? heat.band : loading ? 'Loading…' : 'Unavailable'}</h2>
      <p className="text-sm text-secondary leading-relaxed mt-2">Where ZEC sits against its own past year. Context, not a buy or sell signal.</p>
      {heat && <>
        <dl className="mt-5">{heat.readings.map(r => <div key={r.key} className="grid grid-cols-[1fr_auto] sm:grid-cols-[110px_1fr_auto] gap-x-4 gap-y-1 border-t border-cipher-border py-3 text-xs font-mono">
          <dt className="text-primary">{READINGS[r.key].label}</dt>
          <dd className="text-secondary col-span-2 row-start-2 sm:col-span-1 sm:row-start-auto">{READINGS[r.key].format(r.value)}</dd>
          <dd className="text-primary tabular-nums text-right row-start-1 col-start-2 sm:row-start-auto sm:col-start-auto">{Math.round(r.percentile)}<span className="text-muted"> / 100</span></dd>
        </div>)}</dl>
        <p className="flex justify-between gap-4 border-t border-cipher-border py-3 text-xs font-mono"><span className="text-primary">Today vs last 4 years</span><span className="text-primary tabular-nums">{longHeat ? <><span className="text-secondary">{longHeat.band} · </span>{longHeat.score}<span className="text-muted"> / 100</span></> : <span className="text-muted">Unavailable</span>}</span></p>
        <p className="text-caption text-muted border-t border-cipher-border pt-3">{heat.live ? `Current quote, on-chain data to ${day(heat.date)}` : `Daily data to ${day(heat.date)}`}{heat.monthAgo !== null && ` · 30 days earlier: ${heat.monthAgo}, ${heatBand(heat.monthAgo).toLowerCase()}`}</p>
      </>}
    </div>
  </div>;
}
