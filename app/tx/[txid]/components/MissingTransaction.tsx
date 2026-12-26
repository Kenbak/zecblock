'use client';

import Link from 'next/link';

export type MissingReason = 'no-record' | 'left-mempool' | 'unavailable';

/**
 * Copy for a transaction we cannot show. It describes the transaction, never
 * the sender's balance: another transaction may have spent the same funds.
 */
export const MISSING_COPY: Record<MissingReason, { title: string; body: string }> = {
  'no-record': {
    title: 'Transaction not found',
    body: "We couldn't find this transaction in our blockchain index or our node's mempool. It may still be spreading, or your wallet may not have broadcast it successfully. A transaction takes effect when included in a block.",
  },
  'left-mempool': {
    title: 'Not confirmed yet',
    body: "This transaction left our node's mempool and we haven't seen it in a block. It could still confirm. A transaction takes effect when included in a block.",
  },
  unavailable: {
    title: 'Status unavailable',
    body: "We can't check this transaction right now. Try again shortly.",
  },
};

export const BEFORE_RESENDING = "Check the transaction ID and your wallet's send status before sending again.";

/** Everything below the heading, shared by the 404 page and the in-page view. */
export function MissingTransactionBody({ reason }: { reason: MissingReason }) {
  return (
    <>
      <p className="text-sm sm:text-base text-secondary leading-relaxed max-w-2xl">{MISSING_COPY[reason].body}</p>
      <p className="mt-3 text-sm sm:text-base text-primary leading-relaxed max-w-2xl">{BEFORE_RESENDING}</p>
      <div className="mt-6 flex flex-wrap gap-3">
        <button type="button" onClick={() => window.location.reload()} className="btn btn-md btn-primary">Check again</button>
        <Link href="/mempool" className="btn btn-md btn-secondary">View mempool</Link>
      </div>
    </>
  );
}
