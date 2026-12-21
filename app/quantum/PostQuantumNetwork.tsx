'use client';

import { useMemo, type ReactNode } from 'react';
import { Bar, BarChart, ResponsiveContainer } from 'recharts';
import { ChartTooltip } from '@/components/charts/ChartTooltip';
import { useTheme } from '@/contexts/ThemeContext';
import { getChartColors } from '@/lib/chart-theme';
import { useApiQuery } from '@/hooks/useApiQuery';
import { LoadingRegion, Skeleton } from '@/components/ui/Skeleton';
import { CURRENCY } from '@/lib/config';
import { formatCompactZec } from '@/lib/quantum-readiness';
import { useQuantumShare } from './QuantumShare';

const PQ = 'rgb(var(--color-pq-rgb))';
const SPARK_HEIGHT = 40;

/** `network` from /v1/quantum/stats (server/api/lib/post-quantum-network.js). Each part may be null. */
interface PostQuantumNetworkData {
  exposedMoved: { movedZat: string; fromExposedKeysZat: string; sourceAddresses: number; exposedSourceAddresses: number } | null;
  signingBudget: {
    keyLimit: number; addresses: number; maxSignaturesUsed: number;
    buckets: { under1pct: number; from1to50pct: number; from50to90pct: number; over90pct: number };
  } | null;
  addresses: { total: number; newToday: number; daily: { date: string; newAddresses: number }[] } | null;
  cost: {
    windowDays: number;
    bonsai: CostSide | null;
    legacyTransparent: CostSide | null;
    spendCohorts?: SpendCohorts | null;
  } | null;
}

interface CostSide { transactions: number; avgSizeBytes: number; avgFeeZat: string }

interface Spread<T> { p10: T; median: T; p90: T }
interface CohortSide {
  transactions: number;
  unknownFee: number;
  sizeBytes: Spread<number> | null;
  feeZat: Spread<string> | null;
  feePerByteZat: number | null;
}
/** Like-for-like spends: 1 input, 1–2 outputs, transparent only, since NU8. */
interface SpendCohorts {
  windowDays: number;
  from: string;
  fromHeight: number | null;
  minSample: number;
  postQuantum: CohortSide;
  legacy: CohortSide;
}

const count = (n: number) => n.toLocaleString('en-US');
const plural = (n: number, one: string, many: string) => `${count(n)} ${n === 1 ? one : many}`;
const zec = (zat: string) => `${formatCompactZec(BigInt(zat))} ${CURRENCY}`;

function bytesLabel(bytes: number) {
  if (bytes >= 1e3) return `${(bytes / 1e3).toLocaleString('en-US', { maximumFractionDigits: bytes < 1e4 ? 2 : 1 })} KB`;
  return `${count(bytes)} B`;
}

function Tile({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="rounded-lg border border-cipher-border p-4 flex flex-col">
      <h3 className="text-sm text-secondary font-sans">{title}</h3>
      <div className="mt-3 flex-1 flex flex-col">{children}</div>
    </div>
  );
}

function Headline({ children, className = 'text-primary' }: { children: ReactNode; className?: string }) {
  return <p className={`type-metric tabular-nums ${className}`}>{children}</p>;
}

function Note({ children }: { children: ReactNode }) {
  return <p className="text-caption text-muted mt-1">{children}</p>;
}

function Pending({ children }: { children: ReactNode }) {
  return <p className="text-xs font-mono text-muted" role="status">{children}</p>;
}

function ExposedMoved({ data }: { data: PostQuantumNetworkData['exposedMoved'] }) {
  if (!data) return <Pending>Being calculated</Pending>;
  if (data.sourceAddresses === 0) return <Pending>No legacy transparent {CURRENCY} has moved to post-quantum yet.</Pending>;
  return (
    <>
      <Headline className="text-primary">{formatCompactZec(BigInt(data.fromExposedKeysZat))} <span className="text-muted text-base">{CURRENCY}</span></Headline>
      <Note>
        From {plural(data.exposedSourceAddresses, 'address', 'addresses')} whose public key was on-chain before the move,
        of {zec(data.movedZat)} moved from {plural(data.sourceAddresses, 'legacy address', 'legacy addresses')}.
      </Note>
    </>
  );
}

const BUCKETS = [
  { key: 'under1pct', label: 'Under 1%', className: 'bg-cipher-pq' },
  { key: 'from1to50pct', label: '1–50%', className: 'bg-cipher-pq/50' },
  { key: 'from50to90pct', label: '50–90%', className: 'bg-cipher-orange' },
  { key: 'over90pct', label: 'Over 90%', className: 'bg-cipher-coral' },
] as const;

function SigningBudget({ data }: { data: PostQuantumNetworkData['signingBudget'] }) {
  if (!data) return <Pending>Temporarily unavailable</Pending>;
  if (data.addresses === 0) return <Pending>No Bonsai addresses yet.</Pending>;
  const share = data.maxSignaturesUsed / data.keyLimit;
  const tone = share >= 0.9 ? 'text-cipher-coral' : share >= 0.5 ? 'text-cipher-orange' : 'text-cipher-pq';
  const shown = BUCKETS.filter(b => data.buckets[b.key] > 0);
  return (
    <>
      <Headline className={tone}>{count(data.maxSignaturesUsed)}</Headline>
      <Note>of {count(data.keyLimit)} signatures used by the busiest address</Note>
      <div className="mt-3 flex h-1.5 w-full overflow-hidden rounded-full bg-cipher-border" role="img"
        aria-label={`Bonsai addresses by signing budget used: ${shown.map(b => `${b.label}, ${plural(data.buckets[b.key], 'address', 'addresses')}`).join('; ')}`}>
        {shown.map(b => <div key={b.key} className={`h-full ${b.className}`} style={{ width: `${(data.buckets[b.key] / data.addresses) * 100}%` }} />)}
      </div>
      <ul className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-caption text-muted" aria-hidden="true">
        {shown.map(b => <li key={b.key} className="inline-flex items-center gap-1.5"><span className={`w-2 h-2 rounded-full ${b.className}`} />{b.label} · {count(data.buckets[b.key])}</li>)}
      </ul>
      <p className="mt-auto pt-3 text-caption text-muted">Each Bonsai key can sign a limited number of times.</p>
    </>
  );
}

/** The last 30 UTC days ending today, zero-filled so bars keep even spacing. */
function last30Days(daily: { date: string; newAddresses: number }[]) {
  const byDate = new Map(daily.map(d => [d.date, d.newAddresses]));
  const now = new Date();
  const today = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  return Array.from({ length: 30 }, (_, i) => {
    const date = new Date(today - (29 - i) * 86_400_000).toISOString().slice(0, 10);
    return { date, newAddresses: byDate.get(date) ?? 0 };
  });
}

function Addresses({ data }: { data: PostQuantumNetworkData['addresses'] }) {
  const { theme } = useTheme();
  const colors = getChartColors(theme);
  const days = useMemo(() => (data && data.daily.length >= 2 ? last30Days(data.daily) : null), [data]);
  if (!data) return <Pending>Temporarily unavailable</Pending>;
  return (
    <>
      <Headline>{count(data.total)}</Headline>
      <Note>{data.newToday > 0 ? `+${count(data.newToday)} new today (UTC)` : 'None new today (UTC)'}</Note>
      {days && (
        <div className="mt-auto pt-3 [&_.recharts-surface]:outline-none">
          <ResponsiveContainer width="100%" height={SPARK_HEIGHT} initialDimension={{ width: 240, height: SPARK_HEIGHT }}>
            <BarChart data={days} margin={{ top: 0, right: 0, bottom: 0, left: 0 }} barCategoryGap={1}>
              <ChartTooltip cursor={{ fill: colors.gridStroke }} isAnimationActive={false}
                labelFormatter={(_, payload) => String(payload?.[0]?.payload?.date ?? '')}
                formatter={(v) => [count(Number(v)), 'New addresses']} />
              <Bar dataKey="newAddresses" fill={PQ} isAnimationActive={false} />
            </BarChart>
          </ResponsiveContainer>
          <p className="mt-1 text-caption text-muted">New per UTC day, last 30 days</p>
        </div>
      )}
    </>
  );
}

function ratioLabel(ratio: number) {
  return `${ratio.toLocaleString('en-US', { maximumFractionDigits: ratio < 10 ? 1 : 0 })}×`;
}

const perByte = (zat: number) => `${zat.toLocaleString('en-US', { maximumFractionDigits: zat < 10 ? 1 : 0 })} zat/B`;

function CohortCost({ c }: { c: SpendCohorts }) {
  const { postQuantum: pq, legacy } = c;
  const scope = `1 input and 1–2 outputs, transparent only, ${c.fromHeight != null ? 'since NU8 ' : ''}(last ${c.windowDays} days)`;
  if (!pq.sizeBytes) {
    return (
      <Pending>
        {pq.transactions === 0
          ? `No post-quantum spends with ${scope} yet.`
          : `${plural(pq.transactions, 'post-quantum spend', 'post-quantum spends')} with ${scope} so far; the comparison starts at ${c.minSample}.`}
      </Pending>
    );
  }
  const unknown = pq.unknownFee + legacy.unknownFee;
  const both = Boolean(legacy.sizeBytes);
  const fee = pq.feeZat && (!both || legacy.feeZat)
    ? `fee ${zec(pq.feeZat.median)}${both ? ` vs ${zec(legacy.feeZat!.median)}` : ''}`
    : null;
  const rate = pq.feePerByteZat != null && (!both || legacy.feePerByteZat != null)
    ? ` (${perByte(pq.feePerByteZat)}${both ? ` vs ${perByte(legacy.feePerByteZat!)}` : ''})`
    : '';
  return (
    <>
      {both
        ? <Headline>{ratioLabel(pq.sizeBytes.median / legacy.sizeBytes!.median)} <span className="text-muted text-base">larger</span></Headline>
        : <Headline>{bytesLabel(pq.sizeBytes.median)}</Headline>}
      <Note>
        Median {bytesLabel(pq.sizeBytes.median)}{both ? ` vs ${bytesLabel(legacy.sizeBytes!.median)}` : ''}{fee ? `; ${fee}${rate}` : ''}.
        ZIP 317 charges per action, not per byte.
      </Note>
      <Note>
        {both ? `${count(pq.transactions)} vs ${count(legacy.transactions)} spends` : plural(pq.transactions, 'post-quantum spend', 'post-quantum spends')} with {scope}.
        {unknown > 0 ? ` ${plural(unknown, 'fee', 'fees')} unknown, left out.` : ''}
      </Note>
    </>
  );
}

function Cost({ data }: { data: PostQuantumNetworkData['cost'] }) {
  if (!data) return <Pending>Temporarily unavailable</Pending>;
  if (data.spendCohorts) return <CohortCost c={data.spendCohorts} />;
  const { bonsai, legacyTransparent: legacy, windowDays } = data;
  const period = `last ${windowDays} UTC days`;
  if (!bonsai) return <Pending>No post-quantum transactions in the {period}.</Pending>;
  if (!legacy || !(legacy.avgSizeBytes > 0)) {
    return (
      <>
        <Headline>{bytesLabel(bonsai.avgSizeBytes)}</Headline>
        <Note>Average post-quantum transaction size, fee {zec(bonsai.avgFeeZat)}, {period}.</Note>
      </>
    );
  }
  return (
    <>
      <Headline>{ratioLabel(bonsai.avgSizeBytes / legacy.avgSizeBytes)} <span className="text-muted text-base">larger</span></Headline>
      <Note>
        {bytesLabel(bonsai.avgSizeBytes)} vs {bytesLabel(legacy.avgSizeBytes)} average size; fee {zec(bonsai.avgFeeZat)} vs {zec(legacy.avgFeeZat)}. Transparent-only transactions, {period}.
      </Note>
    </>
  );
}

function TileSkeleton() {
  return (
    <div className="rounded-lg border border-cipher-border p-4">
      <Skeleton className="h-4 w-32" />
      <Skeleton className="h-8 w-24 mt-3" />
      <Skeleton className="h-3 w-40 mt-2" />
    </div>
  );
}

type TileKind = 'exposedMoved' | 'addresses' | 'cost' | 'signingBudget';

const TILES: Record<TileKind, { title: string; render: (n: PostQuantumNetworkData) => ReactNode }> = {
  exposedMoved: { title: 'Moved from previously exposed keys', render: n => <ExposedMoved data={n.exposedMoved} /> },
  addresses: { title: 'Addresses that have held Bonsai coins', render: n => <Addresses data={n.addresses} /> },
  cost: { title: 'Cost of a post-quantum signature', render: n => <Cost data={n.cost} /> },
  signingBudget: { title: 'How often Bonsai keys are used', render: n => <SigningBudget data={n.signingBudget} /> },
};

/**
 * A card of post-quantum (Bonsai) network figures from /v1/quantum/stats
 * `network`, stacked so it can sit beside a chart. The page shows two: adoption
 * (exposed ZEC moved, addresses) and cost (transaction cost, signing budget).
 * Shares the cached request with the flows and block-space sections.
 */
export function PostQuantumTiles({ id, eyebrow, title, tiles }: { id: string; eyebrow: string; title: string; tiles: readonly TileKind[] }) {
  const { data, loading, error } = useApiQuery<{ network?: PostQuantumNetworkData | null }>(
    '/v1/quantum/stats', undefined, { refreshInterval: 60_000 });
  const network = data?.network ?? null;
  const unavailable = !loading && (error || !network);
  const share = useQuantumShare<HTMLElement>(title, id);

  return (
    <section ref={share.ref} id={id} className="card card-static flex flex-col h-full scroll-mt-28" aria-labelledby={`${id}-heading`}>
      <div className="flex items-start justify-between gap-3"><p className="type-label text-muted uppercase mb-2"><span className="opacity-50" aria-hidden="true">{'>'}</span> {eyebrow}</p>{share.control}</div>
      <h3 id={`${id}-heading`} className="type-section text-primary font-sans">{title}</h3>
      {unavailable ? <p className="mt-6 text-xs font-mono text-muted">Post-quantum network data is temporarily unavailable.</p>
        : !network ? (
          <LoadingRegion label="Loading post-quantum network data" className="mt-5 grid gap-4 flex-1">
            {tiles.map(t => <TileSkeleton key={t} />)}
          </LoadingRegion>
        ) : (
          <div className="mt-5 grid gap-4 flex-1">
            {tiles.map(t => <Tile key={t} title={TILES[t].title}>{TILES[t].render(network)}</Tile>)}
          </div>
        )}
      <p className="mt-4 text-caption text-muted">Canonical blocks only; days are UTC days of the block.</p>
      {share.attribution}
    </section>
  );
}
