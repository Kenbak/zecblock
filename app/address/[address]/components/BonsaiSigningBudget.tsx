'use client';

import { bonsaiBudgetView } from '@/lib/bonsai-budget';
import type { BonsaiUsage } from './types';

const BAR_TONE = { ok: 'bg-cipher-pq', warn: 'bg-cipher-orange', danger: 'bg-cipher-coral' } as const;

/**
 * Bonsai keys are stateless hash-based keys with a hard signing budget
 * (Bonsai spec §5): at most 2^21 signatures for a regular key and 2^28 for a
 * high-volume key (called "custody" before Common#860; the API field keeps the
 * old name). The reference signer does not enforce it, so the chain is the
 * only public place to see how close a key is. Both profiles produce the same
 * signature, so the profile cannot be read from the chain: lead with the
 * observed count and label the limit as an assumption (see lib/bonsai-budget).
 */
export function BonsaiSigningBudget({ usage }: { usage: BonsaiUsage }) {
  const view = bonsaiBudgetView(usage);
  const fmt = (n: number) => n.toLocaleString('en-US');
  const limitName = view.basis === 'regular' ? 'regular key' : 'high-volume key';
  return (
    <section aria-label="Bonsai signing budget" className="mb-8 rounded-xl border border-cipher-border bg-cipher-card p-5 sm:p-7">
      <div className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1">
        <p className="text-xs font-mono text-muted uppercase tracking-wider">Signing budget</p>
        <p className="text-xs text-muted">Post-quantum keys can sign a limited number of times</p>
      </div>
      <p className="mt-3 font-mono text-primary">
        <span className="text-xl sm:text-2xl font-semibold">{fmt(view.used)}</span>
        <span className="text-secondary"> signature{view.used === 1 ? '' : 's'} used</span>
      </p>
      <p className="mt-1 text-sm text-secondary">
        <span className="font-mono">{view.pctLabel}</span> of a {limitName}&apos;s limit
        (<span className="font-mono">{fmt(view.limit)}</span>)
      </p>
      <div className="mt-3 h-2 w-full overflow-hidden rounded-full bg-cipher-border" role="img"
        aria-label={`${view.pctLabel} of a ${limitName}'s signing limit used`}>
        <div className={`h-full ${BAR_TONE[view.tone]}`} style={{ width: `${Math.min(100, Math.max(view.share * 100, view.used > 0 ? 0.5 : 0))}%` }} />
      </div>
      {view.pastRegularLimit ? (
        <p className="mt-3 text-sm text-cipher-orange">
          Past the regular-key limit of <span className="font-mono">{fmt(usage.regularKeyLimit)}</span>: this is a
          high-volume key, or a regular key that has signed too many times. If it is a wallet key, move funds to a new
          address now.
        </p>
      ) : (
        <p className="mt-3 text-sm text-secondary">
          High-volume keys allow <span className="font-mono">{fmt(usage.custodyKeyLimit)}</span>. The chain doesn&apos;t
          show which kind this is, so we measure against the smaller limit. Move funds to a new address well before
          a key runs out.
        </p>
      )}
      <p className="mt-2 text-xs text-muted">
        Counts signatures seen on chain, from spends of this address&apos;s {fmt(usage.outputs)} Bonsai outputs; a
        key may have signed more. Each spend uses one signature from every signing key.
      </p>
    </section>
  );
}
