'use client';

import { Card, CardBody } from '@/components/ui/Card';
import { missingCopy, MissingTransactionBody, type MissingReason } from './MissingTransaction';
import type { LookupState } from './types';
import { useTxExpiry } from './useTxExpiry';

interface TxNotFoundViewProps {
  txid: string;
  lookupState: LookupState;
  blockFallbackChecked: boolean;
  mempoolChecked: boolean;
  hubChecked: boolean;
  /** Seen in our node's mempool on this visit, then gone without a block. */
  leftMempool: boolean;
}

/** Shown under the layout's heading, which already carries the full transaction ID. */
export function TxNotFoundView({
  txid,
  lookupState,
  blockFallbackChecked,
  mempoolChecked,
  hubChecked,
  leftMempool,
}: TxNotFoundViewProps) {
  const lookupRunning =
    !leftMempool && lookupState === 'missing' && (!blockFallbackChecked || !mempoolChecked || !hubChecked);
  const reason: MissingReason = leftMempool
    ? 'left-mempool'
    : lookupState === 'unavailable' ? 'unavailable' : 'no-record';
  const expiry = useTxExpiry(lookupRunning || reason === 'unavailable' ? undefined : txid);
  const isChecking = lookupRunning || expiry === undefined;

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pt-4 pb-6 sm:pt-6 sm:pb-12 animate-fade-in">
      <Card role="status" ariaLive="polite">
        <CardBody>
          {isChecking ? (
            <div className="text-center py-12">
              <div className="animate-spin rounded-full h-10 w-10 border-2 border-cipher-gold border-t-transparent mx-auto mb-5" aria-hidden="true"></div>
              <p className="text-sm text-secondary font-mono">Looking up transaction...</p>
            </div>
          ) : (
            <>
              <h2 className="text-lg font-semibold text-primary mb-2">{missingCopy(reason, expiry).title}</h2>
              <MissingTransactionBody reason={reason} expiry={expiry} />
            </>
          )}
        </CardBody>
      </Card>
    </div>
  );
}
