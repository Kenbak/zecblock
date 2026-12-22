'use client';

import Link from 'next/link';
import type { RiskyTransaction } from '@/components/privacy/types';
import { Badge } from '@/components/ui/Badge';
import { RoundTripFlow } from '@/components/privacy/RoundTripFlow';
import { Evidence } from '@/components/privacy/RiskEvidence';

function seen(count: number | null | undefined) {
  if (count == null) return 'Unavailable';
  return count <= 1 ? 'Only this deposit' : `${count.toLocaleString()} deposits`;
}
function rivals(count: number | null | undefined) {
  if (count == null) return 'Unavailable';
  return count === 0 ? 'None' : count.toLocaleString();
}

export function RiskyTxCard({ tx }: { tx: RiskyTransaction }) {
  const cardId = `risk-${tx.shieldTxid.slice(0, 8)}-${tx.deshieldTxid.slice(0, 8)}`;
  return <article id={cardId} className="rounded-xl border border-cipher-border bg-cipher-card p-4 sm:p-5 scroll-mt-24">
    <header className="flex flex-wrap items-center justify-between gap-3 mb-4">
      <h3 className="text-sm font-medium text-primary">Likely round trip</h3>
      {tx.evidence?.sharedAddress && <Badge color="danger">Back to a funding address</Badge>}
    </header>
    <RoundTripFlow tx={tx} />
    <Evidence rows={[
      { label: 'Same amount shielded in the 30 days before', value: seen(tx.evidence?.sameAmountSeen) },
      { label: 'Other deposits that fit', value: rivals(tx.evidence?.rivalSources) },
      { label: 'Other withdrawals that fit', value: rivals(tx.evidence?.rivalExits) },
      { label: 'Address on both sides', value: tx.evidence?.sharedAddress == null ? 'Unavailable' : tx.evidence.sharedAddress ? 'Yes' : 'No' },
    ]}>
      <p className="text-xs text-muted">Amounts describe each event’s public pool flow, not a verified payment between the listed addresses.</p>
      <div className="flex flex-wrap gap-4 text-xs text-secondary"><Link className="underline underline-offset-4" href={`/block/${tx.shieldHeight}`} prefetch={false}>Shielding block {tx.shieldHeight.toLocaleString()}</Link><Link className="underline underline-offset-4" href={`/block/${tx.deshieldHeight}`} prefetch={false}>Deshielding block {tx.deshieldHeight.toLocaleString()}</Link></div>
    </Evidence>
  </article>;
}
