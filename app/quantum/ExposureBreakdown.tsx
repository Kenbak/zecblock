'use client';

import { useApiQuery } from '@/hooks/useApiQuery';
import { CURRENCY } from '@/lib/config';
import { formatCompactZec } from '@/lib/quantum-readiness';
import { useQuantumShare } from './QuantumShare';

interface Bucket { key: string; addresses: number; outputs: number; coins?: number; zat: string }
interface Breakdown { asOf: string; totalZat: string; byEntity: Bucket[]; byIdle: Bucket[] }
interface Snapshot { date: string; exposedZat: string }

function dayLabel(date: string) {
  return new Date(`${date}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
}

/** Change in the exposed total since daily snapshots began (needs two days). */
function ExposureTrend() {
  const { data } = useApiQuery<{ exposure?: Snapshot[] }>('/v1/quantum/daily', undefined, { refreshInterval: 600_000 });
  const days = data?.exposure ?? [];
  if (days.length < 2) return null;
  const first = days[0];
  const last = days[days.length - 1];
  const delta = BigInt(last.exposedZat) - BigInt(first.exposedZat);
  const abs = delta < BigInt(0) ? -delta : delta;
  return (
    <p className="mt-2 text-sm text-secondary">
      The exposed total is {delta === BigInt(0) ? <>unchanged</> : <>
        <span className={delta < BigInt(0) ? 'text-cipher-green' : 'text-cipher-orange'}>{delta < BigInt(0) ? 'down' : 'up'} {formatCompactZec(abs)} {CURRENCY}</span>
      </>} since daily tracking began on {dayLabel(first.date)}.
    </p>
  );
}

// Exposed ZEC is gold across /quantum (the transparent-pool squares use it too).
const EXPOSED_RGB = 'var(--color-gold-rgb)';
// One hue, darker = longer idle / less likely to move: sequential, not categorical.
const IDLE: Record<string, { label: string; opacity: number }> = {
  lt1y: { label: 'Under 1 year', opacity: 0.3 },
  '1to3y': { label: '1–3 years', opacity: 0.5 },
  '3to5y': { label: '3–5 years', opacity: 0.75 },
  '5yPlus': { label: '5+ years', opacity: 1 },
  unknown: { label: 'Unknown', opacity: 0.12 },
};
const ENTITY: Record<string, { label: string; color: string }> = {
  exchange: { label: 'Exchanges', color: `rgb(${EXPOSED_RGB})` },
  mining: { label: 'Mining pools', color: `rgb(${EXPOSED_RGB} / 0.6)` },
  other: { label: 'Other services', color: `rgb(${EXPOSED_RGB} / 0.35)` },
  unlabelled: { label: 'Unlabelled', color: 'rgb(var(--color-border-rgb))' },
};

function pct(zat: string, total: bigint): number {
  return total > BigInt(0) ? Number((BigInt(zat) * BigInt(10_000)) / total) / 100 : 0;
}
function formatPct(p: number) {
  return p > 0 && p < 1 ? '<1%' : `${Math.round(p)}%`;
}

function StackedBar({ title, rows, total }: { title: string; rows: Array<{ key: string; label: string; color: string; zat: string; count: string }>; total: bigint }) {
  const shown = rows.filter((r) => r.zat !== '0');
  return (
    <div className="min-w-0">
      <h4 className="text-sm text-secondary font-sans">{title}</h4>
      <div className="mt-3 flex h-3 w-full overflow-hidden rounded-full bg-cipher-border/40" role="img"
        aria-label={shown.map((r) => `${r.label} ${formatPct(pct(r.zat, total))}`).join(', ')}>
        {shown.map((r) => <span key={r.key} style={{ width: `${pct(r.zat, total)}%`, background: r.color }} />)}
      </div>
      <ul className="mt-4 space-y-2">
        {rows.map((r) => (
          <li key={r.key} className="flex items-baseline gap-3 text-sm">
            <span className="h-2.5 w-2.5 shrink-0 rounded-sm translate-y-px" style={{ background: r.color }} aria-hidden="true" />
            <span className="min-w-0 flex-1 truncate text-secondary">{r.label}<span className="hidden sm:inline text-muted text-xs"> · {r.count}</span></span>
            <span className="font-mono tabular-nums text-primary whitespace-nowrap">{formatCompactZec(BigInt(r.zat))} <span className="text-muted text-xs">{CURRENCY}</span></span>
            <span className="w-10 text-right font-mono tabular-nums text-muted text-xs">{formatPct(pct(r.zat, total))}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function countLabel(b: Bucket) {
  const parts = [];
  if (b.addresses) parts.push(`${b.addresses.toLocaleString('en-US')} address${b.addresses === 1 ? '' : 'es'}`);
  if (b.coins) parts.push(`${b.coins.toLocaleString('en-US')} coin${b.coins === 1 ? '' : 's'}`);
  if (b.outputs) parts.push(`${b.outputs.toLocaleString('en-US')} key-in-script output${b.outputs === 1 ? '' : 's'}`);
  return parts.join(' + ') || 'none';
}

/**
 * Who holds the exposed transparent balance and how long it has sat still.
 * Long-idle exposed coins are the ones least likely to ever move to
 * post-quantum coins, and the first a quantum attacker would go after.
 */
export function ExposureBreakdown() {
  const { data, loading, error } = useApiQuery<Breakdown>('/v1/quantum/exposure', undefined, { refreshInterval: 600_000 });
  const share = useQuantumShare<HTMLElement>('Who holds the exposed coins', 'exposure-breakdown');
  const total = BigInt(data?.totalZat ?? 0);
  const idle5 = data?.byIdle.find((b) => b.key === '5yPlus');
  const exchange = data?.byEntity.find((b) => b.key === 'exchange');

  return (
    <section ref={share.ref} id="exposure-breakdown" className="card card-static mb-6 scroll-mt-28" aria-labelledby="exposure-breakdown-heading">
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0">
          <p className="type-label text-muted uppercase mb-2"><span className="opacity-50" aria-hidden="true">{'>'}</span> EXPOSED_BREAKDOWN</p>
          <h3 id="exposure-breakdown-heading" className="type-section text-primary font-sans">Who holds the exposed coins</h3>
          <p className="mt-2 text-sm text-secondary max-w-2xl">
            Coins behind an on-chain public key, by holder and by how long since they last moved. Long-idle coins are the least likely to ever move to post-quantum coins.
          </p>
        </div>
        {share.control}
      </div>

      {!data ? (
        <p className="mt-6 text-xs font-mono text-muted" role="status">
          {loading ? 'Loading…' : error ? 'The exposure breakdown is temporarily unavailable.' : 'No exposed coins.'}
        </p>
      ) : (
        <>
          <ExposureTrend />
          {exchange && exchange.zat !== '0' ? (
            <p className="mt-6 text-lg sm:text-xl font-sans text-primary">
              <span className="font-mono tabular-nums" style={{ color: `rgb(${EXPOSED_RGB})` }}>{formatCompactZec(BigInt(exchange.zat))} {CURRENCY}</span>
              {' '}({formatPct(pct(exchange.zat, total))} of exposed coins) sits on {exchange.addresses.toLocaleString('en-US')} labelled exchange address{exchange.addresses === 1 ? '' : 'es'}.
            </p>
          ) : idle5 && idle5.zat !== '0' && (
            <p className="mt-6 text-lg sm:text-xl font-sans text-primary">
              <span className="font-mono tabular-nums" style={{ color: `rgb(${EXPOSED_RGB})` }}>{formatCompactZec(BigInt(idle5.zat))} {CURRENCY}</span>
              {' '}({formatPct(pct(idle5.zat, total))} of exposed coins) has not moved in five years or more.
            </p>
          )}
          <div className="mt-6 grid gap-8 lg:grid-cols-2">
            <StackedBar title="By holder" total={total} rows={data.byEntity.map((b) => ({
              key: b.key, label: ENTITY[b.key]?.label ?? b.key, color: ENTITY[b.key]?.color ?? ENTITY.unlabelled.color, zat: b.zat, count: countLabel(b),
            }))} />
            <StackedBar title="By time since the coins last moved" total={total} rows={data.byIdle.map((b) => ({
              key: b.key, label: IDLE[b.key]?.label ?? b.key, color: `rgb(${EXPOSED_RGB} / ${IDLE[b.key]?.opacity ?? 0.12})`, zat: b.zat, count: countLabel(b),
            }))} />
          </div>
          <p className="mt-4 text-caption text-muted">
            Labels identify a known service, not proof of who owns an address; exchange wallets ZecBlock has not labelled count as unlabelled, so the exchange share is a minimum. Idle time is each unspent coin&apos;s age: how long since it was received. As of {new Date(data.asOf).toUTCString().replace(' GMT', ' UTC')}.
          </p>
        </>
      )}
      {share.attribution}
    </section>
  );
}
