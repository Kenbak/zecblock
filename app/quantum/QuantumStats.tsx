'use client';

import { useMemo } from 'react';
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, XAxis, YAxis } from 'recharts';
import { ChartTooltip } from '@/components/charts/ChartTooltip';
import { useTheme } from '@/contexts/ThemeContext';
import { getChartColors } from '@/lib/chart-theme';
import { useApiQuery } from '@/hooks/useApiQuery';
import { ChartSkeleton } from '@/components/ui/Skeleton';
import { CURRENCY } from '@/lib/config';
import { formatCompactZec } from '@/lib/quantum-readiness';

const PQ = 'rgb(var(--color-pq-rgb))';
const HEIGHT = 200;

interface QuantumStats {
  migration: {
    upgradedZat: string;
    transactions: number;
    sourceAddresses: number;
    daily: { date: string; zat: string; transactions: number }[];
  };
  blockSpace: {
    window: number;
    totals: {
      blocks: number; transactions: number; bonsaiTransactions: number;
      bytes: number; bonsaiBytes: number; feesZat: string; bonsaiFeesZat: string;
    };
    blocks: { height: number; transactions: number; bonsaiTransactions: number; bytes: number; bonsaiBytes: number }[];
  };
}

function pct(part: number, whole: number) {
  if (!(whole > 0)) return '—';
  const v = (part / whole) * 100;
  // Never round a partial share up to 100% (or down to 0%).
  const digits = v < 10 || (v > 99.5 && v < 100) ? 1 : 0;
  const shown = v > 99.9 && v < 100 ? '>99.9' : v > 0 && v < 0.1 ? '<0.1' : v.toLocaleString('en-US', { maximumFractionDigits: digits });
  return `${shown}%`;
}

function bytesLabel(bytes: number) {
  if (bytes >= 1e6) return `${(bytes / 1e6).toLocaleString('en-US', { maximumFractionDigits: 1 })} MB`;
  if (bytes >= 1e3) return `${(bytes / 1e3).toLocaleString('en-US', { maximumFractionDigits: 1 })} KB`;
  return `${bytes} B`;
}

function Stat({ value, label }: { value: string; label: string }) {
  return (
    <div>
      <p className="type-metric tabular-nums text-primary">{value}</p>
      <p className="text-caption text-muted mt-1">{label}</p>
    </div>
  );
}

function Eyebrow({ children }: { children: string }) {
  return <p className="type-label text-muted uppercase mb-2"><span className="opacity-50" aria-hidden="true">{'>'}</span> {children}</p>;
}

/**
 * Two post-quantum views from /v1/quantum/stats: how much ZEC has moved from
 * legacy transparent addresses into Bonsai coins, and how much recent block
 * space and fees Bonsai transactions take. Both are empty before NU8.
 */
export function QuantumStats() {
  const { theme } = useTheme();
  const colors = getChartColors(theme);
  const { data, loading, error } = useApiQuery<QuantumStats>('/v1/quantum/stats', undefined, { refreshInterval: 60_000 });

  const daily = useMemo(() => (data?.migration.daily ?? []).map(d => ({ ...d, zec: Number(d.zat) / 1e8 })), [data]);
  const blocks = useMemo(() => (data?.blockSpace.blocks ?? []).map(b => ({
    height: b.height,
    bonsai: b.bonsaiBytes / 1e6,
    other: (b.bytes - b.bonsaiBytes) / 1e6,
  })), [data]);

  const m = data?.migration;
  const s = data?.blockSpace.totals;
  const unavailable = !loading && (error || !data);

  return (
    <div className="grid gap-6 lg:grid-cols-2 mb-8">
      <section className="card card-static flex flex-col" aria-labelledby="pq-migration-heading">
        <Eyebrow>MOVING_TO_POST_QUANTUM</Eyebrow>
        <h2 id="pq-migration-heading" className="type-section text-primary font-sans">Upgrades from legacy transparent</h2>
        <p className="mt-2 text-sm text-secondary">
          {CURRENCY} sent from ordinary transparent addresses into post-quantum Bonsai coins.
        </p>
        {unavailable ? <p className="mt-6 text-xs font-mono text-muted">Upgrade data is temporarily unavailable.</p>
          : !m ? <ChartSkeleton height={HEIGHT} />
          : m.transactions === 0 ? <p className="mt-6 text-xs font-mono text-muted">No upgrades yet. Counting starts with the first Bonsai coin after NU8.</p>
          : <>
            <div className="mt-5 grid grid-cols-3 gap-4">
              <Stat value={`${formatCompactZec(BigInt(m.upgradedZat))} ${CURRENCY}`} label="moved into Bonsai" />
              <Stat value={m.transactions.toLocaleString('en-US')} label="upgrade transactions" />
              <Stat value={m.sourceAddresses.toLocaleString('en-US')} label="legacy addresses upgraded" />
            </div>
            {daily.length > 1 && (
              <div className="mt-5 [&_.recharts-surface]:outline-none">
                <ResponsiveContainer width="100%" height={HEIGHT} initialDimension={{ width: 500, height: HEIGHT }}>
                  <BarChart data={daily} margin={{ top: 8, right: 0, bottom: 0, left: 0 }}>
                    <CartesianGrid vertical={false} stroke={colors.gridStroke} />
                    <XAxis dataKey="date" tickLine={false} axisLine={false} tick={{ fill: colors.axis, fontSize: 12 }} minTickGap={24} />
                    <YAxis width={48} tickLine={false} axisLine={false} tick={{ fill: colors.axis, fontSize: 12 }} tickCount={4}
                      tickFormatter={(v: number) => formatCompactZec(BigInt(Math.round(v * 1e8)))} />
                    <ChartTooltip cursor={{ fill: colors.gridStroke }} isAnimationActive={false}
                      formatter={(v) => [`${formatCompactZec(BigInt(Math.round(Number(v) * 1e8)))} ${CURRENCY}`, 'Moved into Bonsai']} />
                    <Bar dataKey="zec" fill={PQ} radius={[2, 2, 0, 0]} isAnimationActive={false} />
                  </BarChart>
                </ResponsiveContainer>
                <p className="mt-2 text-caption text-muted">Per UTC day of the block.</p>
              </div>
            )}
          </>}
        <p className="mt-auto pt-4 text-caption text-muted">
          Counts the Bonsai outputs of transactions that spend at least one legacy transparent input. Change returned to a legacy address is not counted.
        </p>
      </section>

      <section className="card card-static flex flex-col" aria-labelledby="pq-space-heading">
        <Eyebrow>BLOCK_SPACE</Eyebrow>
        <h2 id="pq-space-heading" className="type-section text-primary font-sans">Post-quantum share of block space</h2>
        <p className="mt-2 text-sm text-secondary">
          Bonsai signatures are about 7.8 KB, so post-quantum transactions take far more space than ordinary ones.
        </p>
        {unavailable ? <p className="mt-6 text-xs font-mono text-muted">Block space data is temporarily unavailable.</p>
          : !s ? <ChartSkeleton height={HEIGHT} />
          : <>
            <div className="mt-5 grid grid-cols-3 gap-4">
              <Stat value={pct(s.bonsaiBytes, s.bytes)} label={`of bytes (${bytesLabel(s.bonsaiBytes)})`} />
              <Stat value={pct(Number(s.bonsaiFeesZat), Number(s.feesZat))} label={`of fees (${formatCompactZec(BigInt(s.bonsaiFeesZat))} ${CURRENCY})`} />
              <Stat value={pct(s.bonsaiTransactions, s.transactions)} label={`of transactions (${s.bonsaiTransactions.toLocaleString('en-US')})`} />
            </div>
            {blocks.length > 1 && (
              <div className="mt-5 [&_.recharts-surface]:outline-none">
                <ResponsiveContainer width="100%" height={HEIGHT} initialDimension={{ width: 500, height: HEIGHT }}>
                  <BarChart data={blocks} margin={{ top: 8, right: 0, bottom: 0, left: 0 }} barCategoryGap={0}>
                    <CartesianGrid vertical={false} stroke={colors.gridStroke} />
                    <XAxis dataKey="height" tickLine={false} axisLine={false} tick={{ fill: colors.axis, fontSize: 12 }} minTickGap={40}
                      tickFormatter={(h: number) => `#${h.toLocaleString('en-US')}`} />
                    <YAxis width={60} tickLine={false} axisLine={false} tick={{ fill: colors.axis, fontSize: 12 }} tickCount={4}
                      tickFormatter={(v: number) => `${v.toLocaleString('en-US', { maximumFractionDigits: 1 })} MB`} />
                    <ChartTooltip cursor={{ fill: colors.gridStroke }} isAnimationActive={false}
                      labelFormatter={(h) => `Block #${Number(h).toLocaleString('en-US')}`}
                      formatter={(v, name) => [bytesLabel(Math.round(Number(v) * 1e6)), name === 'bonsai' ? 'Post-quantum' : 'Other']} />
                    <Bar dataKey="other" stackId="b" fill={colors.axis} fillOpacity={0.35} isAnimationActive={false} />
                    <Bar dataKey="bonsai" stackId="b" fill={PQ} isAnimationActive={false} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            )}
          </>}
        <p className="mt-auto pt-4 text-caption text-muted">
          The last {data?.blockSpace.window ?? 200} blocks by height. Fees exclude coinbase transactions.
        </p>
      </section>
    </div>
  );
}
