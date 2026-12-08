'use client';

import { useMemo } from 'react';
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, XAxis, YAxis } from 'recharts';
import { ChartTooltip } from '@/components/charts/ChartTooltip';
import { useTheme } from '@/contexts/ThemeContext';
import { getChartColors } from '@/lib/chart-theme';
import { useApiQuery } from '@/hooks/useApiQuery';
import { usePostQuantumVisible } from '@/hooks/usePostQuantumVisible';
import { ChartSkeleton } from '@/components/ui/Skeleton';
import { CURRENCY } from '@/lib/config';
import { formatCompactZec } from '@/lib/quantum-readiness';

const PQ = 'rgb(var(--color-pq-rgb))';
const HEIGHT = 200;

type FlowKind = 'fromShielded' | 'fromLegacy' | 'fromMining' | 'toShielded' | 'toLegacy' | 'toFee';

interface QuantumStats {
  flows?: {
    totals: Record<FlowKind, { zat: string; transactions: number }>;
    byPool: { fromShielded: Record<string, string>; toShielded: Record<string, string> };
    legacySourceAddresses: number;
    daily: ({ date: string } & Record<FlowKind, string>)[];
  };
  migration?: {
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

const POOL_NAMES: Record<string, string> = { sapling: 'Sapling', orchard: 'Orchard', ironwood: 'Ironwood', mixed: 'several pools' };

function zec(zat: string | bigint) {
  return `${formatCompactZec(BigInt(zat))} ${CURRENCY}`;
}

function poolBreakdown(byPool: Record<string, string>) {
  const parts = Object.entries(byPool).filter(([, v]) => v !== '0').sort((a, b) => (BigInt(b[1]) > BigInt(a[1]) ? 1 : -1));
  return parts.length ? parts.map(([p, v]) => `${POOL_NAMES[p] ?? p} ${zec(v)}`).join(' · ') : undefined;
}

function FlowRow({ label, zat, max, color, detail, dir }: { label: string; zat: string; max: bigint; color: string; detail?: string; dir: 'in' | 'out' }) {
  const v = BigInt(zat);
  const width = max > BigInt(0) ? Math.max(v > BigInt(0) ? 2 : 0, Number((v * BigInt(1000)) / max) / 10) : 0;
  return (
    <li>
      <div className="flex items-baseline justify-between gap-3 text-sm">
        <span className="text-secondary">{label}</span>
        <span className="tabular-nums text-primary font-mono">{dir === 'in' ? '+' : '−'}{zec(v)}</span>
      </div>
      <div className="mt-1 h-1.5 rounded-full bg-cipher-border overflow-hidden" aria-hidden="true">
        <div className="h-full rounded-full" style={{ width: `${width}%`, background: color }} />
      </div>
      {detail && <p className="mt-1 text-caption text-muted font-mono">{detail}</p>}
    </li>
  );
}

/**
 * Where post-quantum (Bonsai) value comes from and goes: shielded pools,
 * legacy transparent addresses and mining, per the attribution rule in
 * server/api/lib/post-quantum-flows.js. Empty before NU8.
 */
function PostQuantumFlows({ flows, loading, unavailable }: { flows?: QuantumStats['flows']; loading: boolean; unavailable: boolean }) {
  const { theme } = useTheme();
  const colors = getChartColors(theme);
  const t = flows?.totals;
  const daily = useMemo(() => (flows?.daily ?? []).map(d => ({
    date: d.date,
    fromShielded: Number(d.fromShielded) / 1e8,
    fromLegacy: Number(d.fromLegacy) / 1e8,
    fromMining: Number(d.fromMining) / 1e8,
    toShielded: -Number(d.toShielded) / 1e8,
    toLegacy: -Number(d.toLegacy) / 1e8,
    toFee: -Number(d.toFee ?? 0) / 1e8,
  })), [flows]);
  const zatOf = (k: FlowKind) => BigInt(t?.[k]?.zat ?? 0);
  const max = t ? (['fromShielded', 'fromLegacy', 'fromMining', 'toShielded', 'toLegacy', 'toFee'] as FlowKind[])
    .reduce((m, k) => (zatOf(k) > m ? zatOf(k) : m), BigInt(0)) : BigInt(0);
  const inZat = t ? BigInt(t.fromShielded.zat) + BigInt(t.fromLegacy.zat) + BigInt(t.fromMining.zat) : BigInt(0);
  const outZat = zatOf('toShielded') + zatOf('toLegacy') + zatOf('toFee');
  const net = inZat - outZat;
  const names: Record<string, string> = {
    fromShielded: 'From shielded pools', fromLegacy: 'From legacy transparent', fromMining: 'From mining',
    toShielded: 'Into shielded pools', toLegacy: 'To legacy transparent', toFee: 'Fees paid',
  };

  return (
    <section className="card card-static flex flex-col" aria-labelledby="pq-flows-heading">
      <Eyebrow>POST_QUANTUM_FLOWS</Eyebrow>
      <h2 id="pq-flows-heading" className="type-section text-primary font-sans">Flows in and out of post-quantum</h2>
      <p className="mt-2 text-sm text-secondary">
        Where {CURRENCY} entering post-quantum Bonsai coins came from, and where it went when it left.
      </p>
      {unavailable ? <p className="mt-6 text-xs font-mono text-muted">Flow data is temporarily unavailable.</p>
        : !t ? (loading ? <ChartSkeleton height={HEIGHT} /> : <p className="mt-6 text-xs font-mono text-muted">Flow data is temporarily unavailable.</p>)
        : inZat === BigInt(0) && outZat === BigInt(0) ? <p className="mt-6 text-xs font-mono text-muted">No post-quantum flows yet. Counting starts with the first Bonsai coin after NU8.</p>
        : <>
          <div className="mt-5 grid gap-6 sm:grid-cols-2">
            <div>
              <p className="type-label text-muted uppercase mb-3">In · {zec(inZat)}</p>
              <ul className="space-y-3">
                <FlowRow dir="in" label={names.fromShielded} zat={t.fromShielded.zat} max={max} color={colors.shielded} detail={poolBreakdown(flows!.byPool.fromShielded)} />
                <FlowRow dir="in" label={names.fromLegacy} zat={t.fromLegacy.zat} max={max} color={colors.transparent}
                  detail={t.fromLegacy.transactions ? `${flows!.legacySourceAddresses.toLocaleString('en-US')} legacy ${flows!.legacySourceAddresses === 1 ? 'address' : 'addresses'} upgraded` : undefined} />
                {BigInt(t.fromMining.zat) > BigInt(0) && <FlowRow dir="in" label={names.fromMining} zat={t.fromMining.zat} max={max} color={colors.coinbase} />}
              </ul>
            </div>
            <div>
              <p className="type-label text-muted uppercase mb-3">Out · {zec(outZat)}</p>
              <ul className="space-y-3">
                <FlowRow dir="out" label={names.toShielded} zat={t.toShielded.zat} max={max} color={colors.shielded} detail={poolBreakdown(flows!.byPool.toShielded)} />
                <FlowRow dir="out" label={names.toLegacy} zat={t.toLegacy.zat} max={max} color={colors.transparent} />
                {zatOf('toFee') > BigInt(0) && <FlowRow dir="out" label={names.toFee} zat={zatOf('toFee').toString()} max={max} color={colors.axis} />}
              </ul>
            </div>
          </div>
          <p className="mt-4 text-sm text-secondary">
            {net === BigInt(0)
              ? <>Net change <span className="font-mono tabular-nums">0 {CURRENCY}</span>: everything that entered post-quantum has left again.</>
              : <>Net <span className="font-mono tabular-nums" style={{ color: net > BigInt(0) ? PQ : undefined }}>{net > BigInt(0) ? '+' : '−'}{zec(net > BigInt(0) ? net : -net)}</span> into post-quantum.</>}
          </p>
          {daily.length > 1 && (
            <div className="mt-4 [&_.recharts-surface]:outline-none">
              <ResponsiveContainer width="100%" height={HEIGHT} initialDimension={{ width: 500, height: HEIGHT }}>
                <BarChart data={daily} margin={{ top: 8, right: 0, bottom: 0, left: 0 }} stackOffset="sign">
                  <CartesianGrid vertical={false} stroke={colors.gridStroke} />
                  <XAxis dataKey="date" tickLine={false} axisLine={false} tick={{ fill: colors.axis, fontSize: 12 }} minTickGap={24} />
                  <YAxis width={52} tickLine={false} axisLine={false} tick={{ fill: colors.axis, fontSize: 12 }} tickCount={5}
                    tickFormatter={(v: number) => `${v < 0 ? '−' : ''}${formatCompactZec(BigInt(Math.round(Math.abs(v) * 1e8)))}`} />
                  <ChartTooltip cursor={{ fill: colors.gridStroke }} isAnimationActive={false}
                    formatter={(v, name) => [zec(BigInt(Math.round(Math.abs(Number(v)) * 1e8))), names[String(name)] ?? String(name)]} />
                  <Bar dataKey="fromShielded" stackId="f" fill={colors.shielded} isAnimationActive={false} />
                  <Bar dataKey="fromLegacy" stackId="f" fill={colors.transparent} isAnimationActive={false} />
                  <Bar dataKey="fromMining" stackId="f" fill={colors.coinbase} isAnimationActive={false} />
                  <Bar dataKey="toShielded" stackId="f" fill={colors.shielded} fillOpacity={0.55} isAnimationActive={false} />
                  <Bar dataKey="toLegacy" stackId="f" fill={colors.transparent} fillOpacity={0.55} isAnimationActive={false} />
                  <Bar dataKey="toFee" stackId="f" fill={colors.axis} fillOpacity={0.55} isAnimationActive={false} />
                </BarChart>
              </ResponsiveContainer>
              <p className="mt-2 text-caption text-muted">Per UTC day of the block: in above the line, out below.</p>
            </div>
          )}
        </>}
      <p className="mt-auto pt-4 text-caption text-muted">
        Each transaction&apos;s net change in Bonsai coins is attributed first to shielded pools, then to legacy transparent addresses, then to mining (in) or the fee (out), so the net equals the change in unspent Bonsai value. Bonsai-to-Bonsai transfers only lose their fee.
      </p>
    </section>
  );
}

/**
 * Post-quantum views from /v1/quantum/stats: flows in and out of Bonsai coins,
 * and how much recent block space and fees Bonsai transactions take. Both are
 * empty before NU8.
 */
function QuantumStatsContent() {
  const { theme } = useTheme();
  const colors = getChartColors(theme);
  const { data, loading, error } = useApiQuery<QuantumStats>('/v1/quantum/stats', undefined, { refreshInterval: 60_000 });

  const blocks = useMemo(() => (data?.blockSpace.blocks ?? []).map(b => ({
    height: b.height,
    bonsai: b.bonsaiBytes,
    other: b.bytes - b.bonsaiBytes,
  })), [data]);

  const s = data?.blockSpace.totals;
  const unavailable = !loading && (error || !data);

  return (
    <div className="grid gap-6 lg:grid-cols-2 mb-8">
      <PostQuantumFlows flows={data?.flows} loading={loading} unavailable={!!unavailable} />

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
              <Stat value={pct(Number(s.bonsaiFeesZat), Number(s.feesZat))} label={`of fees (${zec(s.bonsaiFeesZat)})`} />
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
                      tickFormatter={(v: number) => bytesLabel(v)} />
                    <ChartTooltip cursor={{ fill: colors.gridStroke }} isAnimationActive={false}
                      labelFormatter={(h) => `Block #${Number(h).toLocaleString('en-US')}`}
                      formatter={(v, name) => [bytesLabel(Number(v)), name === 'bonsai' ? 'Post-quantum' : 'Other']} />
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

/** Hidden on mainnet until the first Bonsai coin exists (see usePostQuantumVisible). */
export function QuantumStats() {
  return usePostQuantumVisible() ? <QuantumStatsContent /> : null;
}
