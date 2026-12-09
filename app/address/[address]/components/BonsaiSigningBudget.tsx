'use client';

import type { BonsaiUsage } from './types';

/**
 * Bonsai keys are stateless hash-based keys with a hard signing budget
 * (Bonsai spec §5): at most 2^21 signatures for a regular key and 2^28 for a
 * high-volume key (called "custody" before Common#860; the API field keeps the
 * old name). The reference signer does not enforce it, so the chain is the
 * only public place to see how close a key is. Both profiles produce the same
 * signature, so the profile cannot be read from the chain; show both.
 */
export function BonsaiSigningBudget({ usage }: { usage: BonsaiUsage }) {
  const used = usage.signaturesUsed;
  const share = used / usage.regularKeyLimit;
  const pct = share * 100;
  const tone = share >= 0.9 ? 'bg-cipher-coral' : share >= 0.5 ? 'bg-cipher-orange' : 'bg-cipher-pq';
  const pctLabel = pct === 0 ? '0%' : pct < 0.01 ? '<0.01%' : `${pct.toLocaleString('en-US', { maximumFractionDigits: pct < 1 ? 2 : 1 })}%`;
  return (
    <section aria-label="Bonsai signing budget" className="mb-8 rounded-xl border border-cipher-border bg-cipher-card p-5 sm:p-7">
      <div className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1">
        <p className="text-xs font-mono text-muted uppercase tracking-wider">Signing budget</p>
        <p className="text-xs text-muted">Post-quantum keys can sign a limited number of times</p>
      </div>
      <p className="mt-3 font-mono text-primary">
        <span className="text-xl sm:text-2xl font-semibold">{used.toLocaleString('en-US')}</span>
        <span className="text-secondary"> of {usage.regularKeyLimit.toLocaleString('en-US')} signatures used</span>
        <span className="ml-2 text-sm text-muted">({pctLabel})</span>
      </p>
      <div className="mt-3 h-2 w-full overflow-hidden rounded-full bg-cipher-border" role="img"
        aria-label={`${pctLabel} of a regular key's signing budget used`}>
        <div className={`h-full ${tone}`} style={{ width: `${Math.min(100, Math.max(pct, used > 0 ? 0.5 : 0))}%` }} />
      </div>
      <p className="mt-3 text-sm text-secondary">
        Measured against a regular (wallet) key. A high-volume key allows{' '}
        <span className="font-mono">{usage.custodyKeyLimit.toLocaleString('en-US')}</span> signatures; the chain
        does not show which profile a key uses. A key must never sign past its budget, so move funds to a new
        address well before it runs out.
      </p>
      <p className="mt-2 text-xs text-muted">
        Counts spends of this address’s {usage.outputs.toLocaleString('en-US')} Bonsai outputs. Each spend uses one
        signature from every signing key.
      </p>
    </section>
  );
}
