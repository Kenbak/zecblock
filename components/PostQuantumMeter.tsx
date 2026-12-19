import { formatRate } from '@/lib/post-quantum-rate';
import { formatCompactZec, ZAT_PER_ZEC } from '@/lib/quantum-readiness';

/**
 * Percent of the transparent pool held in Bonsai coins, from exact zatoshis.
 * Kept to 1e-7 % so an early share such as 0.0011% is not truncated (the
 * readiness `share()` helper stops at 1e-4 %). Null when either side is unknown.
 */
export function postQuantumPercent(bonsaiZat: bigint | null, transparentZat: bigint | null): number | null {
  if (bonsaiZat === null || transparentZat === null || transparentZat <= BigInt(0)) return null;
  return Number((bonsaiZat * BigInt(1_000_000_000)) / transparentZat) / 10_000_000;
}

/** Headline ZEC for the meter: two decimals while the balance is under 1K, compact above. */
export function meterZec(zat: bigint): string {
  if (zat >= BigInt(1000) * ZAT_PER_ZEC) return formatCompactZec(zat);
  const zec = Number(zat / ZAT_PER_ZEC) + Number(zat % ZAT_PER_ZEC) / 1e8;
  return zec.toLocaleString('en-US', { maximumFractionDigits: 2 });
}

/**
 * A plain 0–100% bar with a pin at the post-quantum share. The scale is
 * linear on purpose: an early share sits at the left edge, which is the fact
 * the meter shows. The pin keeps it visible at any share above zero.
 */
export function PostQuantumMeterBar({ pct, compact = false, label }: { pct: number; compact?: boolean; label: string }) {
  const pos = Math.min(100, Math.max(0, pct));
  const active = pct > 0;
  return (
    <div>
      <div
        role="meter"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={pos}
        aria-valuetext={`${formatRate(pct)} ${label}`}
        className={`relative ${compact ? 'h-4' : 'h-6'}`}
      >
        <div className={`absolute inset-x-0 top-1/2 -translate-y-1/2 overflow-hidden rounded-full bg-cipher-hover border border-cipher-border ${compact ? 'h-1.5' : 'h-2.5'}`}>
          {active && <div className="absolute inset-y-0 left-0 bg-cipher-pq" style={{ width: `max(${pos}%, 2px)` }} />}
        </div>
        {!compact && [25, 50, 75].map(tick => (
          <span key={tick} aria-hidden="true" className="absolute top-1/2 h-2.5 w-px -translate-y-1/2 bg-cipher-border" style={{ left: `${tick}%` }} />
        ))}
        {active && (
          <span aria-hidden="true" className="absolute inset-y-0 flex flex-col items-center -translate-x-1/2" style={{ left: `max(${pos}%, 3px)` }}>
            <span className={`rounded-full bg-cipher-pq ${compact ? 'h-1.5 w-1.5' : 'h-2 w-2'}`} />
            <span className="w-px flex-1 bg-cipher-pq" />
          </span>
        )}
      </div>
      {!compact && (
        <div className="relative mt-2 h-4 text-caption font-mono text-muted tabular-nums" aria-hidden="true">
          {[0, 25, 50, 75, 100].map(tick => (
            <span key={tick} className={`absolute top-0 ${tick === 0 ? '' : tick === 100 ? '-translate-x-full' : '-translate-x-1/2'} ${tick % 50 ? 'hidden sm:inline' : ''}`} style={{ left: `${tick}%` }}>
              {tick}%
            </span>
          ))}
        </div>
      )}
    </div>
  );
}
