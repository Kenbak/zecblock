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
import { useQuantumShare } from './QuantumShare';
import { PoolFlowSankey } from '@/components/pools/PoolFlowSankey';
import { groupColors, type Group, type PoolSourcesData, type SourceDetail } from '@/components/pools/pool-sources';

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

// The pools page's Sankey, with post-quantum's own sides: value comes into
// Bonsai coins from shielded pools, legacy transparent addresses or mining,
// and leaves to shielded pools, legacy transparent addresses or the fee.
const PQ_IN_GROUPS: Group[] = [
  { key: 'pools', label: 'Shielded pools', categories: ['migration'] },
  { key: 'transparent', label: 'Legacy transparent', categories: ['transparent'] },
  { key: 'mining', label: 'Mining', categories: ['coinbase'] },
];
const PQ_OUT_GROUPS: Group[] = [
  { key: 'pools', label: 'Shielded pools', categories: ['migration'] },
  { key: 'transparent', label: 'Legacy transparent', categories: ['transparent'] },
  { key: 'fees', label: 'Fees', categories: ['fee'] },
];

type SankeyData = Pick<PoolSourcesData, 'sources' | 'destinations' | 'sourceDetails' | 'destinationDetails'>;

function sankeyData(flows: NonNullable<QuantumStats['flows']>): SankeyData {
  const t = flows.totals;
  const pools = (byPool: Record<string, string>): SourceDetail[] => Object.entries(byPool)
    .filter(([, v]) => BigInt(v) > BigInt(0))
    .sort((a, b) => (BigInt(b[1]) > BigInt(a[1]) ? 1 : -1))
    .map(([pool, v]) => ({ category: 'migration', detail: pool, label: POOL_NAMES[pool] ?? pool, amountZat: v, txCount: null }));
  return {
    sources: [
      { category: 'migration', amountZat: t.fromShielded.zat, txCount: t.fromShielded.transactions },
      { category: 'transparent', amountZat: t.fromLegacy.zat, txCount: t.fromLegacy.transactions },
      { category: 'coinbase', amountZat: t.fromMining.zat, txCount: t.fromMining.transactions },
    ],
    destinations: [
      { category: 'migration', amountZat: t.toShielded.zat, txCount: t.toShielded.transactions },
      { category: 'transparent', amountZat: t.toLegacy.zat, txCount: t.toLegacy.transactions },
      { category: 'fee', amountZat: t.toFee?.zat ?? '0', txCount: t.toFee?.transactions ?? 0 },
    ],
    sourceDetails: pools(flows.byPool.fromShielded),
    destinationDetails: pools(flows.byPool.toShielded),
  };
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
  const share = useQuantumShare<HTMLElement>('Flows in and out of post-quantum', 'pq-flows');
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
  const inZat = t ? BigInt(t.fromShielded.zat) + BigInt(t.fromLegacy.zat) + BigInt(t.fromMining.zat) : BigInt(0);
  const outZat = zatOf('toShielded') + zatOf('toLegacy') + zatOf('toFee');
  const sankey = useMemo(() => (flows ? sankeyData(flows) : null), [flows]);
  // Post-quantum is the only accent here: sources and destinations stay gray
  // (their names carry the pool), so the page does not turn into a rainbow.
  const poolColors: Record<string, string> = {};
  const groupColor = Object.fromEntries(Object.keys(groupColors(theme, colors.shielded)).map(k => [k, colors.axis])) as ReturnType<typeof groupColors>;
  const names: Record<string, string> = {
    fromShielded: 'From shielded pools', fromLegacy: 'From legacy transparent', fromMining: 'From mining',
    toShielded: 'Into shielded pools', toLegacy: 'To legacy transparent', toFee: 'Fees paid',
  };

  return (
    <section ref={share.ref} id="pq-flows" className="card card-static flex flex-col scroll-mt-28" aria-labelledby="pq-flows-heading">
      <div className="flex items-start justify-between gap-3"><Eyebrow>POST_QUANTUM_FLOWS</Eyebrow>{share.control}</div>
      <h3 id="pq-flows-heading" className="type-section text-primary font-sans">Where it comes from and goes</h3>
      <p className="mt-2 text-sm text-secondary">
        The supply above changes as {CURRENCY} enters and leaves Bonsai coins. This splits each move by source and destination.
      </p>
      {unavailable ? <p className="mt-6 text-xs font-mono text-muted">Flow data is temporarily unavailable.</p>
        : !t ? (loading ? <ChartSkeleton height={HEIGHT} /> : <p className="mt-6 text-xs font-mono text-muted">Flow data is temporarily unavailable.</p>)
        : inZat === BigInt(0) && outZat === BigInt(0) ? <p className="mt-6 text-xs font-mono text-muted">No post-quantum flows yet. Counting starts with the first Bonsai coin after NU8.</p>
        : <>
          <div className="mt-5">
            <PoolFlowSankey data={sankey!} poolName="post-quantum" poolColor={PQ} poolColors={poolColors}
              groupColor={groupColor} inGroups={PQ_IN_GROUPS} outGroups={PQ_OUT_GROUPS}
              positive={PQ} negative={colors.axis} ink={colors.tooltipText} muted={colors.axis} />
          </div>
          {t.fromLegacy.transactions > 0 && (
            <p className="mt-2 text-caption font-mono text-muted">
              {flows!.legacySourceAddresses.toLocaleString('en-US')} legacy {flows!.legacySourceAddresses === 1 ? 'address' : 'addresses'} upgraded to post-quantum
            </p>
          )}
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
      {share.attribution}
    </section>
  );
}

function useQuantumStats() {
  return useApiQuery<QuantumStats>('/v1/quantum/stats', undefined, { refreshInterval: 60_000 });
}

/** Flows in and out of Bonsai coins (/v1/quantum/stats `flows`). Empty before NU8. */
export function PostQuantumFlowsSection() {
  const { data, loading, error } = useQuantumStats();
  return <PostQuantumFlows flows={data?.flows} loading={loading} unavailable={!loading && (!!error || !data)} />;
}

/**
 * How much recent block space and fees Bonsai transactions take
 * (/v1/quantum/stats `blockSpace`). Shares the cached request with the flows.
 */
export function BlockSpaceSection() {
  const { theme } = useTheme();
  const colors = getChartColors(theme);
  const { data, loading, error } = useQuantumStats();

  const blocks = useMemo(() => (data?.blockSpace.blocks ?? []).map(b => ({
    height: b.height,
    bonsai: b.bonsaiBytes,
    other: b.bytes - b.bonsaiBytes,
  })), [data]);

  const s = data?.blockSpace.totals;
  const spaceShare = useQuantumShare<HTMLElement>('Post-quantum share of block space', 'pq-space');
  const unavailable = !loading && (error || !data);

  return (
      <section ref={spaceShare.ref} id="pq-space" className="card card-static flex flex-col h-full scroll-mt-28" aria-labelledby="pq-space-heading">
        <div className="flex items-start justify-between gap-3"><Eyebrow>BLOCK_SPACE</Eyebrow>{spaceShare.control}</div>
        <h3 id="pq-space-heading" className="type-section text-primary font-sans">Share of block space</h3>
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
        {spaceShare.attribution}
      </section>
  );
}
