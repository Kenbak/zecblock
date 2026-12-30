'use client';

import Link from 'next/link';

export type MissingReason = 'no-record' | 'left-mempool' | 'unavailable';

/** `expired`: the indexed chain is past `height` and holds no record of it. */
export interface TxExpiry { height: number; expired: boolean }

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

/** Copy for a reason, more specific when our node saved the expiry height. */
export function missingCopy(reason: MissingReason, expiry: TxExpiry | null = null): { title: string; body: string } {
  if (!expiry || reason === 'unavailable') return MISSING_COPY[reason];
  const block = `block #${expiry.height.toLocaleString('en-US')}`;
  if (expiry.expired) {
    return {
      title: 'Transaction expired',
      body: `This transaction reached our node but wasn't included in a block before it expired at ${block}. It can no longer confirm on the current chain.`,
    };
  }
  return {
    title: MISSING_COPY['left-mempool'].title,
    body: `This transaction left our node's mempool and we haven't seen it in a block. It can still confirm until ${block}, when it expires.`,
  };
}

export const BEFORE_RESENDING = "Check the transaction ID and your wallet's send status before sending again.";

/** Everything below the heading, shared by the 404 page and the in-page view. */
export function MissingTransactionBody({ reason, expiry }: { reason: MissingReason; expiry?: TxExpiry | null }) {
  return (
    <>
      <p className="text-sm sm:text-base text-secondary leading-relaxed max-w-2xl">{missingCopy(reason, expiry).body}</p>
      <p className="mt-3 text-sm sm:text-base text-primary leading-relaxed max-w-2xl">{BEFORE_RESENDING}</p>
      <div className="mt-6 flex flex-wrap gap-3">
        <button type="button" onClick={() => window.location.reload()} className="btn btn-md btn-primary">Check again</button>
        <Link href="/mempool" className="btn btn-md btn-secondary">View mempool</Link>
      </div>
    </>
  );
}
