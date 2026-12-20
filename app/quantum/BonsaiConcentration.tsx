'use client';

import Link from 'next/link';
import { CURRENCY } from '@/lib/config';
import { formatRate } from '@/lib/post-quantum-rate';
import { meterZec } from '@/components/PostQuantumMeter';
import { toZat } from '@/lib/quantum-readiness';

type Holder = { address: string; zat: bigint; outputs: number };
/** Percent of `whole`, kept to 0.01 % (bigint first, so large balances stay exact). */
function pctOf(part: bigint, whole: bigint): number {
  return whole > BigInt(0) ? Number((part * BigInt(1_000_000)) / whole) / 10_000 : 0;
}

/** ZEC with exactly two decimals, so the amount column lines up. */
function zec2(zat: bigint): string {
  const cents = (zat + BigInt(500_000)) / BigInt(1_000_000);
  return (Number(cents) / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function shortAddress(address: string): string {
  return address.length > 18 ? `${address.slice(0, 10)}…${address.slice(-6)}` : address;
}

/**
 * Parses the concentration inputs from /v1/transparent/exposed/summary
 * (`bonsai.total_balance`, `bonsai.address_count`, `bonsai.top_addresses`).
 * Total and list come from the same per-tip snapshot. Null when absent.
 */
export function parseBonsaiConcentration(summary: unknown): { totalZat: bigint; addresses: number; top: Holder[] } | null {
  const bonsai = (summary as { bonsai?: Record<string, unknown> } | null)?.bonsai;
  const totalZat = toZat(bonsai?.total_balance);
  const addresses = typeof bonsai?.address_count === 'number' ? bonsai.address_count : null;
  if (totalZat === null || addresses === null || !Array.isArray(bonsai?.top_addresses)) return null;
  const top: Holder[] = [];
  for (const row of bonsai.top_addresses as Array<Record<string, unknown>>) {
    const zat = toZat(row?.balance);
    if (typeof row?.address !== 'string' || zat === null) return null;
    top.push({ address: row.address, zat, outputs: typeof row.output_count === 'number' ? row.output_count : 0 });
  }
  return { totalZat, addresses, top };
}

/**
 * How concentrated the Bonsai balance is, as a ranked list: one row per
 * address among the ten largest (bar, ZEC, share of the Bonsai balance), then
 * every other address as one row. Bars are scaled to the largest row; the
 * share column carries the part-to-whole figure. A sentence above states it.
 */
export function BonsaiConcentration({ summary }: { summary: unknown }) {
  const data = parseBonsaiConcentration(summary);
  if (!data || data.totalZat <= BigInt(0) || data.top.length < 2) return null;

  const { totalZat, addresses, top } = data;
  const topSum = top.reduce((total, holder) => total + holder.zat, BigInt(0));
  // Total and list are one snapshot, so the rest is never negative; clamp anyway.
  const restZat = totalZat > topSum ? totalZat - topSum : BigInt(0);
  const restCount = Math.max(0, addresses - top.length);

  type Row = { key: string; rank: string; name: string; href?: string; zat: bigint; pct: number; tone: string };
  const rows: Row[] = top.map((holder, i) => ({
    key: holder.address,
    rank: String(i + 1),
    name: shortAddress(holder.address),
    href: `/address/${holder.address}`,
    zat: holder.zat,
    pct: pctOf(holder.zat, totalZat),
    tone: i === 0 ? 'bg-cipher-pq' : 'bg-cipher-pq/45',
  }));
  if (restCount > 0 && restZat > BigInt(0)) {
    rows.push({ key: 'rest', rank: '', name: `${restCount.toLocaleString('en-US')} others`, zat: restZat, pct: pctOf(restZat, totalZat), tone: 'bg-cipher-border' });
  }
  const maxPct = Math.max(...rows.map(row => row.pct));
  const topPct = pctOf(topSum, totalZat);

  return (
    <div className="mt-8 pt-6 border-t border-cipher-border" id="pq-concentration">
      <h4 className="text-sm text-secondary font-sans">Who holds it</h4>
      <p className="mt-1 type-prose text-primary">
        One address holds <span className="font-mono tabular-nums text-cipher-pq">{formatRate(rows[0].pct)}</span> of Bonsai {CURRENCY}.
        {' '}The top {top.length} of {addresses.toLocaleString('en-US')} addresses hold <span className="font-mono tabular-nums">{formatRate(topPct)}</span>.
      </p>

      <ol className="mt-4 space-y-1.5" aria-label={`Largest Bonsai addresses by balance, as a share of ${meterZec(totalZat)} ${CURRENCY}`}>
        {rows.map(row => (
          <li key={row.key} className="grid grid-cols-[1.25rem_minmax(0,6.5rem)_minmax(0,1fr)_3.25rem] sm:grid-cols-[1.5rem_11rem_minmax(0,1fr)_6.5rem_3.75rem] items-center gap-x-3 text-caption font-mono tabular-nums">
            <span className="text-muted text-right">{row.rank}</span>
            {row.href
              ? <Link href={row.href} className="truncate text-secondary hover:text-cipher-pq" title={row.key}>{row.name}</Link>
              : <span className="truncate text-muted font-sans">{row.name}</span>}
            <span className="relative h-2.5" aria-hidden="true">
              <span className={`absolute inset-y-0 left-0 rounded-r-[3px] ${row.tone}`} style={{ width: `max(${(row.pct / maxPct) * 100}%, 2px)` }} />
            </span>
            <span className="hidden sm:block text-right text-secondary">{zec2(row.zat)} {CURRENCY}</span>
            <span className="text-right text-primary">{formatRate(row.pct)}</span>
          </li>
        ))}
      </ol>
      <p className="mt-3 text-caption text-muted">By address, not owner: one holder can use several addresses.</p>
    </div>
  );
}
