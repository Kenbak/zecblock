'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect } from 'react';
import { ExportButton } from '@/components/ExportButton';
import { Badge, StatusBadge } from '@/components/ui/Badge';
import { NetworkIcon } from '@/components/icons/common';
import { getNetworkLabel } from '@/lib/network';
import { CURRENCY, isCrosslink } from '@/lib/config';
import { ZATOSHI_PER_ZEC, zatToZec } from '@/lib/format-numbers';
import { knownAmountZat, transactionCounts } from './transaction-summary';
import type { BlockData } from './types';

function csvAmount(zat: number | null): string {
  if (zat === null) return '';
  const whole = Math.floor(zat / ZATOSHI_PER_ZEC);
  const fraction = String(zat % ZATOSHI_PER_ZEC).padStart(8, '0');
  return `${whole}.${fraction}`;
}

/** Crosslink finality states from the API, as readers say them. Unknown values pass through. */
const FINALITY_LABELS: Record<string, string> = {
  Finalized: 'Finalized',
  NotYetFinalized: 'Pending finality',
};
function formatFinality(value: string): string {
  return FINALITY_LABELS[value] ?? value;
}

const ClockIcon = () => (
  <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z" />
  </svg>
);

/** Target of a ←/→ press that already owns arrow keys (text entry, tabs, sliders, menus, maps). */
const ARROW_KEY_OWNERS =
  'input, textarea, select, [contenteditable=""], [contenteditable="true"], [role="tab"], [role="slider"], [role="listbox"], [role="menu"], [role="menubar"], [role="grid"], [role="radiogroup"], canvas';

/**
 * Previous/next block buttons on the title row — the first thing someone
 * stepping through the chain reaches for, so they sit at title height
 * (40px, styled like Export) rather than as small pills on the badge row.
 * ←/→ on the keyboard do the same, except where the focused element uses
 * arrow keys itself.
 */
function BlockNavButtons({ data, hasNext }: { data: BlockData; hasNext?: boolean }) {
  const router = useRouter();
  const prev = data.previousBlockHash ? data.height - 1 : null;
  const next = (hasNext ?? Boolean(data.nextBlockHash)) ? data.height + 1 : null;

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
      if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
      const target = event.target;
      if (target instanceof Element && target.closest(ARROW_KEY_OWNERS)) return;
      const height = event.key === 'ArrowLeft' ? prev : next;
      if (height === null) return;
      event.preventDefault();
      router.push(`/block/${height}`);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [prev, next, router]);

  const navButton = (direction: 'prev' | 'next', height: number) => {
    const label = direction === 'prev' ? 'Previous' : 'Next';
    const enabled = direction === 'prev' ? prev !== null : next !== null;
    const className = `inline-flex items-center gap-1.5 h-10 px-3 shrink-0 rounded-md border border-cipher-border text-sm font-mono tabular-nums transition-colors ${
      direction === 'next' ? 'flex-row-reverse' : ''
    }`;
    const content = (
      <>
        <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d={direction === 'prev' ? 'M15 19l-7-7 7-7' : 'M9 5l7 7-7 7'} />
        </svg>
        #{height.toLocaleString()}
      </>
    );
    if (!enabled) {
      return (
        <span aria-hidden="true" className={`${className} text-muted opacity-40`}>
          {content}
        </span>
      );
    }
    return (
      <Link
        href={`/block/${height}`}
        prefetch={false}
        aria-label={`${label} block #${height.toLocaleString()}`}
        aria-keyshortcuts={direction === 'prev' ? 'ArrowLeft' : 'ArrowRight'}
        title={`${label} block (${direction === 'prev' ? '←' : '→'})`}
        className={`${className} text-secondary hover:text-primary hover:bg-cipher-hover`}
      >
        {content}
      </Link>
    );
  };

  return (
    <nav aria-label="Adjacent blocks" className="flex items-center gap-2 shrink-0">
      {navButton('prev', data.height - 1)}
      {navButton('next', data.height + 1)}
    </nav>
  );
}

export function BlockPageHeader({
  data,
  hasNext,
}: {
  data: BlockData;
  /** Whether a next block exists, for callers whose data has no next-block hash. */
  hasNext?: boolean;
}) {
  const isDeepOrFinalized = data.finality ? data.finality === 'Finalized' : data.confirmations > 6;
  const transactions = data.isOrphaned ? undefined : data.transactions?.map(tx => ({
    txid: tx.txid,
    type: tx.vin?.[0]?.coinbase ? 'coinbase' : tx.hasShieldedActivity || tx.has_sprout ? 'shielded' : 'regular',
    ...transactionCounts(tx),
    amountZat: knownAmountZat(tx),
  }));

  return (
    <div className="mb-6 animate-fade-in-up">
      <span className="text-caption font-mono text-muted tracking-wider">&gt; BLOCK_DETAILS</span>

      {/* Title (left) + prev/next block buttons (right, above Export so the
          header's right edge reads as one control column). 40px tall so they
          carry the heading's weight; on narrow screens they wrap under the
          title, left-aligned, rather than squeezing it. */}
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3 mt-1">
        <h1
          className={`type-page font-mono ${data.isOrphaned ? 'text-cipher-orange' : 'text-primary'}`}
        >
          {data.isOrphaned ? 'Orphaned Zcash Block' : 'Zcash Block'} #{data.height.toLocaleString()}
        </h1>
        {!data.isOrphaned && <BlockNavButtons data={data} hasNext={hasNext} />}
      </div>

      {/* Facts (left) + Export (right), one row directly above the facts
          card — nothing between the badges and the card they describe. */}
      <div className="flex flex-wrap items-center justify-between gap-3 mt-3">
        <div className="flex flex-wrap items-center gap-2">
          <Badge color="muted" icon={<NetworkIcon />} variant="subtle">
            {getNetworkLabel()}
          </Badge>
          <StatusBadge status={data.isOrphaned ? 'orphan' : 'canonical'} variant="subtle" />
          {!data.isOrphaned && (
            <Badge color={isDeepOrFinalized ? 'green' : 'orange'} icon={<ClockIcon />} variant="subtle">
              {data.finality
                ? formatFinality(data.finality)
                : `${data.confirmations.toLocaleString()} CONFIRMATION${data.confirmations !== 1 ? 'S' : ''}`}
            </Badge>
          )}
        </div>

        {!data.isOrphaned && (
          <div className="flex items-center gap-2">
            <ExportButton
              data={{
                height: data.height,
                hash: data.hash,
                timestamp: data.timestamp,
                transactionCount: data.transactionCount,
                size: data.size,
                difficulty: data.difficulty,
                confirmations: data.confirmations,
                previousBlockHash: data.previousBlockHash,
                nextBlockHash: data.nextBlockHash,
                version: data.version,
                merkleRoot: data.merkleRoot,
                finalSaplingRoot: data.finalSaplingRoot,
                bits: data.bits,
                nonce: data.nonce,
                solution: data.solution,
                totalFees: data.totalFees,
                minerAddress: data.minerAddress,
                transactions: transactions?.map(({ amountZat, ...tx }) => ({
                  ...tx,
                  amount: amountZat === null ? null : zatToZec(amountZat),
                }))
              }}
              csvData={transactions}
              filename={`block-${data.height}`}
              type="both"
              label="Export"
              csvHeaders={['TXID', 'Type', 'Inputs', 'Outputs', `Amount (${isCrosslink ? CURRENCY : 'ZEC'})`, 'Shielded inputs', 'Shielded outputs']}
              csvMapper={(tx) => [
                tx.txid,
                tx.type === 'coinbase' ? 'Coinbase' : tx.type === 'shielded' ? 'Shielded' : 'Regular',
                String(tx.inputs),
                String(tx.outputs),
                csvAmount(tx.amountZat),
                String(tx.shieldedInputs),
                String(tx.shieldedOutputs),
              ]}
            />
          </div>
        )}
      </div>
    </div>
  );
}
