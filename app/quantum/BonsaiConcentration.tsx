'use client';

import Link from 'next/link';
import { useState } from 'react';
import { CURRENCY } from '@/lib/config';
import { formatRate } from '@/lib/post-quantum-rate';
import { meterZec } from '@/components/PostQuantumMeter';
import { toZat } from '@/lib/quantum-readiness';

type Holder = { address: string; zat: bigint; outputs: number };
type Segment = { key: string; label: string; zat: bigint; pct: number; href?: string; tone: 'top' | 'next' | 'rest' };

/** Percent of `whole`, kept to 0.01 % (bigint first, so large balances stay exact). */
function pctOf(part: bigint, whole: bigint): number {
  return whole > BigInt(0) ? Number((part * BigInt(1_000_000)) / whole) / 10_000 : 0;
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

const TONE_CLASS: Record<Segment['tone'], string> = {
  top: 'bg-cipher-pq',
  next: 'bg-cipher-pq/40',
  rest: 'bg-cipher-border',
};

/**
 * How concentrated the Bonsai balance is: the largest address's share, the
 * top 10's share and the address count, over one segmented bar (largest
 * address, each of the next nine, then every other address as one block).
 * Hover or focus a block for its address and amount.
 */
export function BonsaiConcentration({ summary }: { summary: unknown }) {
  const [active, setActive] = useState<number | null>(null);
  const data = parseBonsaiConcentration(summary);
  if (!data || data.totalZat <= BigInt(0) || data.top.length < 2) return null;

  const { totalZat, addresses, top } = data;
  const topSum = top.reduce((total, holder) => total + holder.zat, BigInt(0));
  // Total and list are one snapshot, so the rest is never negative; clamp anyway.
  const restZat = totalZat > topSum ? totalZat - topSum : BigInt(0);
  const restCount = Math.max(0, addresses - top.length);

  const segments: Segment[] = top.map((holder, i) => ({
    key: holder.address,
    label: i === 0 ? 'Largest address' : `#${i + 1} address`,
    zat: holder.zat,
    pct: pctOf(holder.zat, totalZat),
    href: `/address/${holder.address}`,
    tone: i === 0 ? 'top' : 'next',
  }));
  if (restZat > BigInt(0) && restCount > 0) {
    segments.push({ key: 'rest', label: `Other ${restCount.toLocaleString('en-US')} addresses`, zat: restZat, pct: pctOf(restZat, totalZat), tone: 'rest' });
  }

  const largestPct = segments[0].pct;
  const topPct = pctOf(topSum, totalZat);
  const shown = segments[active ?? 0];

  return (
    <div className="mt-8 pt-6 border-t border-cipher-border" id="pq-concentration">
      <h4 className="text-sm text-secondary font-sans">Who holds it <span className="text-muted">· share of the Bonsai balance by address</span></h4>

      <dl className="mt-4 grid grid-cols-3 gap-3 sm:gap-6 tabular-nums">
        <div>
          <dt className="text-caption text-muted">Largest<span className="hidden sm:inline"> address</span></dt>
          <dd className="mt-0.5 font-mono text-lg sm:text-2xl font-semibold text-primary">{formatRate(largestPct)}</dd>
        </div>
        <div>
          <dt className="text-caption text-muted">Top {top.length}</dt>
          <dd className="mt-0.5 font-mono text-lg sm:text-2xl font-semibold text-primary">{formatRate(topPct)}</dd>
        </div>
        <div>
          <dt className="text-caption text-muted">Addresses</dt>
          <dd className="mt-0.5 font-mono text-lg sm:text-2xl font-semibold text-primary">{addresses.toLocaleString('en-US')}</dd>
        </div>
      </dl>

      <div
        className="mt-5 flex h-3 w-full gap-0.5"
        role="list"
        aria-label={`Bonsai balance by address: largest ${formatRate(largestPct)}, top ${top.length} ${formatRate(topPct)}, ${addresses} addresses`}
        onMouseLeave={() => setActive(null)}
      >
        {segments.map((segment, i) => {
          const className = `block h-full rounded-[3px] transition-opacity ${TONE_CLASS[segment.tone]} ${active !== null && active !== i ? 'opacity-50' : ''}`;
          const style = { flexGrow: segment.pct, flexBasis: 0, minWidth: '2px' };
          const name = `${segment.label}: ${meterZec(segment.zat)} ${CURRENCY}, ${formatRate(segment.pct)}`;
          return segment.href ? (
            <Link
              key={segment.key}
              href={segment.href}
              role="listitem"
              aria-label={`${name}, ${segment.key}`}
              className={`${className} focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cipher-pq`}
              style={style}
              onMouseEnter={() => setActive(i)}
              onFocus={() => setActive(i)}
              onBlur={() => setActive(null)}
            />
          ) : (
            <span key={segment.key} role="listitem" aria-label={name} className={className} style={style} onMouseEnter={() => setActive(i)} />
          );
        })}
      </div>

      {/* Readout: the hovered or focused block, else the largest address. */}
      <p className="mt-3 min-h-5 text-caption font-mono text-secondary tabular-nums" aria-live="polite">
        <span className="text-muted">{shown.label}</span>
        {shown.href ? <> · <Link href={shown.href} className="text-primary hover:text-cipher-pq">{shortAddress(shown.key)}</Link></> : null}
        {' · '}{meterZec(shown.zat)} {CURRENCY} · {formatRate(shown.pct)}
      </p>

      <ul className="mt-3 flex flex-wrap gap-x-5 gap-y-1 text-caption text-muted" aria-hidden="true">
        <li className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-[2px] bg-cipher-pq" />Largest address</li>
        <li className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-[2px] bg-cipher-pq/40" />Next {top.length - 1}</li>
        {restCount > 0 && <li className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-[2px] bg-cipher-border" />Other {restCount.toLocaleString('en-US')}</li>}
      </ul>
    </div>
  );
}
