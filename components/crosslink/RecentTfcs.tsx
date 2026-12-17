'use client';

import Link from 'next/link';
import type { ReactNode } from 'react';
import { DataTable, type DataTableColumn } from '@/components/ui/DataTable';
import { Badge } from '@/components/ui/Badge';
import { useApiQuery } from '@/hooks/useApiQuery';
import { tipDecisionIndex, tipTfcHash, type TfcDecision, type TfcTip } from '@/lib/crosslink-tfc';

const ROWS = 5;
const REFRESH_MS = 15_000;

interface TfcRow {
  hash: string;
  signatures: number;
  /** PoW height that first referenced this TFC; null when no indexed block has yet. */
  firstHeight: number | null;
  powBlocks: number | null;
  isTip: boolean;
}

function shortHash(hash: string, lead = 10, tail = 6) {
  return `${hash.slice(0, lead)}…${hash.slice(-tail)}`;
}

// Below sm the table keeps two columns so it fits a 375 px screen without
// sideways scrolling: a shorter hash, with the signer count under it.

const COLUMNS: DataTableColumn<TfcRow>[] = [
  {
    id: 'tfc',
    header: 'TFC',
    cell: row => (
      <>
        <span className="inline-flex items-center gap-2 min-w-0">
          <code className="font-mono text-sm text-primary" title={row.hash}>
            <span className="sm:hidden">{shortHash(row.hash, 6, 4)}</span>
            <span className="hidden sm:inline">{shortHash(row.hash)}</span>
          </code>
          {row.isTip && <Badge color="gold">Latest</Badge>}
        </span>
        <span className="block sm:hidden font-mono text-caption text-muted tabular-nums">
          {row.signatures} {row.signatures === 1 ? 'signer' : 'signers'}
        </span>
      </>
    ),
    skeletonWidth: 'w-32',
  },
  {
    id: 'block',
    header: <><span className="sm:hidden">Block</span><span className="hidden sm:inline">First in block</span></>,
    cell: row => row.firstHeight === null
      ? <span className="text-xs text-muted">Not indexed<span className="hidden sm:inline"> yet</span></span>
      : (
        <Link href={`/block/${row.firstHeight}`} prefetch={false} className="font-mono text-sm text-primary tabular-nums hover:underline">
          #{row.firstHeight.toLocaleString()}
        </Link>
      ),
  },
  {
    id: 'blocks',
    header: 'Blocks',
    align: 'right',
    className: 'hidden sm:table-cell',
    cell: row => <span className="font-mono text-sm text-muted tabular-nums">{row.powBlocks ?? '—'}</span>,
    skeletonWidth: 'w-8',
  },
  {
    id: 'signers',
    header: 'Signers',
    align: 'right',
    className: 'hidden sm:table-cell',
    cell: row => <span className="font-mono text-sm text-primary tabular-nums">{row.signatures}</span>,
    skeletonWidth: 'w-8',
  },
];

/**
 * Latest Trailing Finality Certificates: the node's current TFC tip plus the
 * TFCs indexed PoW blocks referenced. TFC hashes are matched only with TFC
 * hashes; the block column is where a TFC was first referenced, not the
 * block it finalizes.
 */
export function RecentTfcs({ footer }: { footer?: ReactNode }) {
  const chain = useApiQuery<{ decisions?: TfcDecision[] }>('/v1/crosslink/bft-chain', { limit: ROWS }, { refreshInterval: REFRESH_MS });
  const tip = useApiQuery<TfcTip>('/v1/crosslink/bft-tip', undefined, { refreshInterval: REFRESH_MS });

  const decisions = Array.isArray(chain.data?.decisions) ? chain.data.decisions : [];
  const tipIndex = tipDecisionIndex(tip.data, decisions);
  const tipHash = tipTfcHash(tip.data);

  const rows: TfcRow[] = decisions.map((decision, index) => ({
    hash: decision.referenced_hash,
    signatures: decision.signature_count,
    firstHeight: decision.first_seen_at_pow_height,
    powBlocks: decision.pow_blocks_in_decision,
    isTip: index === tipIndex,
  }));
  // The node's tip can be newer than anything the indexer has stored yet.
  if (tipHash && tipIndex === -1) {
    rows.unshift({
      hash: tipHash,
      signatures: tip.data?.signatureCount ?? tip.data?.signers?.length ?? 0,
      firstHeight: null,
      powBlocks: null,
      isTip: true,
    });
  }

  return (
    <DataTable
      columns={COLUMNS}
      rows={rows.slice(0, ROWS)}
      rowKey={row => row.hash}
      loading={chain.loading && rows.length === 0}
      skeletonRows={ROWS}
      caption="Latest Trailing Finality Certificates"
      empty={(
        <p className="px-4 py-8 text-center text-sm text-muted">
          {chain.error ? 'Finality certificates are unavailable right now.' : 'No finality certificates indexed yet.'}
        </p>
      )}
      footer={footer && <div className="px-4 py-3 border-t border-cipher-border flex items-center justify-center text-center">{footer}</div>}
    />
  );
}
