'use client';
import { useEffect, useState } from 'react';
import { AreaChart, Area, LineChart, Line, XAxis, YAxis, CartesianGrid, ResponsiveContainer } from 'recharts';
import { readApiData } from '@/lib/api-client';
import { getApiUrl } from '@/lib/api-config';
import { formatDateLabelUTC } from '@/lib/utils';
import { useTheme } from '@/contexts/ThemeContext';
import { categoryColor } from '@/lib/category-colors';
import { getChartColors } from '@/lib/chart-theme';
import { useUrlState } from '@/lib/use-url-state';
import { ChartSkeleton } from '@/components/ui/Skeleton';
import { ChartTooltip as Tooltip } from '@/components/charts/ChartTooltip';
import { ChartCard } from '@/components/network/ChartCard';
import { objectRowsCsv } from '@/components/charts/PanelShareControl';
import { PERIODS, PeriodSelector, type Period } from './periods';

interface HashratePoint {
  date: string;
  totalBlocks: number;
  pools: Record<string, number>;
}

type ChartMode = 'line' | 'area';

function ChartModeToggle({ mode, onChange }: { mode: ChartMode; onChange: (m: ChartMode) => void }) {
  return (
    <div className="flex items-center gap-1 bg-glass-3 rounded-md p-0.5">
      <button
        onClick={() => onChange('line')}
        className={`px-2.5 py-1 rounded text-caption font-mono uppercase tracking-wider transition ${
          mode === 'line'
            ? 'bg-cipher-elevated text-primary font-semibold'
            : 'text-muted hover:text-secondary'
        }`}
      >
        Line
      </button>
      <button
        onClick={() => onChange('area')}
        className={`px-2.5 py-1 rounded text-caption font-mono uppercase tracking-wider transition ${
          mode === 'area'
            ? 'bg-cipher-elevated text-primary font-semibold'
            : 'text-muted hover:text-secondary'
        }`}
      >
        Area
      </button>
    </div>
  );
}

export function HashrateShareSection() {
  const { theme } = useTheme();
  const colors = getChartColors(theme);
  const [period, setPeriod] = useUrlState<Period>('share', '30d', PERIODS);
  const [chartMode, setChartMode] = useState<ChartMode>('area');
  const [series, setSeries] = useState<HashratePoint[]>([]);
  const [allPools, setAllPools] = useState<string[]>([]);
  const [hiddenPools, setHiddenPools] = useState<Set<string>>(new Set());
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    fetch(`${getApiUrl()}/v1/mining/hashrate-share?period=${period}`)
      .then(r => r.ok ? readApiData(r) : null)
      .then(res => {
        if (cancelled) return;
        if (res?.series) {
          setSeries(res.series);
          setAllPools(res.allPools || []);
        }
        setLoading(false);
      })
      .catch(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [period]);

  const poolOrder = [...allPools].sort((a, b) => {
    const aTotal = series.reduce((s, p) => s + (p.pools[a] || 0), 0);
    const bTotal = series.reduce((s, p) => s + (p.pools[b] || 0), 0);
    return bTotal - aTotal;
  });

  const visiblePools = poolOrder.filter(p => !hiddenPools.has(p));

  const chartData = series.map(point => {
    const entry: Record<string, string | number> = { date: point.date };
    for (const pool of poolOrder) {
      entry[pool] = ((point.pools[pool] || 0) * 100);
    }
    return entry;
  });

  const togglePool = (pool: string) => {
    setHiddenPools(prev => {
      const next = new Set(prev);
      if (next.has(pool)) next.delete(pool);
      else next.add(pool);
      return next;
    });
  };

  const chartControls = (
    <div className="flex items-center gap-1.5 flex-wrap justify-end">
      <ChartModeToggle mode={chartMode} onChange={setChartMode} />
      <PeriodSelector value={period} onChange={setPeriod} labels={{ '24h': 'Today' }} />
    </div>
  );

  const cursorStyle = { fill: 'rgba(255,255,255,0.03)', stroke: 'rgba(255,255,255,0.1)' };

  return (
    <section id="hashrate" className="scroll-mt-36 mb-12 animate-fade-in-up stagger-4">
      <ChartCard
        title="Pool network block share"
        share={{ title: `Zcash mining pool block share (${period})`, fileName: `zecblock-pool-block-share-${period}`, csv: () => objectRowsCsv(chartData) }}
        height={380}
        controls={chartControls}
      >
        {loading ? (
          <ChartSkeleton height={380} />
        ) : chartMode === 'area' ? (
          <ResponsiveContainer initialDimension={{ width: 500, height: 300 }} width="100%" height={380}>
            <AreaChart data={chartData}>
              <CartesianGrid vertical={false} stroke={colors.gridStroke} />
              <XAxis tickLine={false} axisLine={false}
                dataKey="date"
                stroke={colors.axis}
                tick={{ fill: colors.axis, fontSize: 12 }}
                                minTickGap={32}
tickFormatter={formatDateLabelUTC}
              />
              <YAxis tickLine={false} axisLine={false}
                stroke={colors.axis}
                tick={{ fill: colors.axis, fontSize: 12 }}
                tickFormatter={(v: number) => `${v.toFixed(0)}%`}
                domain={[0, 100]}
              />
              <Tooltip
                itemSorter={(item) => -Number(item.value)}
                cursor={cursorStyle}
                contentStyle={{
                  backgroundColor: colors.tooltipBg,
                  border: `1px solid ${colors.tooltipBorder}`,
                  borderRadius: 8,
                  fontSize: 12,
                  fontFamily: 'var(--font-geist-mono), monospace',
                }}
                itemStyle={{ color: colors.tooltipText }}
                labelStyle={{ color: colors.tooltipText, marginBottom: 4 }}
                formatter={(value, name) => [`${Number(value).toFixed(1)}%`, name]}
                labelFormatter={(label) => String(label)}
              />
              {visiblePools.map((pool) => {
                return (
                  <Area
                    key={pool}
                    type="linear"
                    dataKey={pool}
                    stackId="1"
                    fill={categoryColor(pool, theme)}
                    stroke={categoryColor(pool, theme)}
                    fillOpacity={0.7}
                  />
                );
              })}
            </AreaChart>
          </ResponsiveContainer>
        ) : (
          <ResponsiveContainer initialDimension={{ width: 500, height: 300 }} width="100%" height={380}>
            <LineChart data={chartData}>
              <CartesianGrid vertical={false} stroke={colors.gridStroke} />
              <XAxis tickLine={false} axisLine={false}
                dataKey="date"
                stroke={colors.axis}
                tick={{ fill: colors.axis, fontSize: 12 }}
                                minTickGap={32}
tickFormatter={formatDateLabelUTC}
              />
              <YAxis tickLine={false} axisLine={false}
                stroke={colors.axis}
                tick={{ fill: colors.axis, fontSize: 12 }}
                tickFormatter={(v: number) => `${v.toFixed(0)}%`}
                domain={[0, 'auto']}
              />
              <Tooltip
                itemSorter={(item) => -Number(item.value)}
                cursor={cursorStyle}
                contentStyle={{
                  backgroundColor: colors.tooltipBg,
                  border: `1px solid ${colors.tooltipBorder}`,
                  borderRadius: 8,
                  fontSize: 12,
                  fontFamily: 'var(--font-geist-mono), monospace',
                }}
                itemStyle={{ color: colors.tooltipText }}
                labelStyle={{ color: colors.tooltipText, marginBottom: 4 }}
                formatter={(value, name) => [`${Number(value).toFixed(1)}%`, name]}
                labelFormatter={(label) => String(label)}
              />
              {visiblePools.map((pool) => {
                return (
                  <Line
                    key={pool}
                    type="linear"
                    dataKey={pool}
                    stroke={categoryColor(pool, theme)}
                    strokeWidth={2}
                    dot={false}
                    activeDot={{ r: 3 }}
                  />
                );
              })}
            </LineChart>
          </ResponsiveContainer>
        )}

        {/* Clickable legend */}
        <div className="flex flex-wrap gap-x-3 gap-y-1.5 mt-4 px-1">
          {poolOrder.map((pool) => {
            const isHidden = hiddenPools.has(pool);
            return (
              <button
                key={pool}
                onClick={() => togglePool(pool)}
                className={`flex items-center gap-1.5 text-caption font-mono transition-opacity ${
                  isHidden ? 'opacity-30' : 'opacity-100'
                } hover:opacity-80`}
              >
                <span
                  className="w-3 h-[3px] rounded-full inline-block"
                  style={{
                    backgroundColor: categoryColor(pool, theme),
                    opacity: isHidden ? 0.3 : 1,
                  }}
                />
                <span className={isHidden ? 'text-muted line-through' : 'text-secondary'}>
                  {pool}
                </span>
              </button>
            );
          })}
        </div>
      </ChartCard>
    </section>
  );
}
