'use client';

import Link from 'next/link';
import { useApiQuery } from '@/hooks/useApiQuery';
import { DataTable, HashLink, type DataTableColumn } from '@/components/ui';
import { Badge } from '@/components/ui/Badge';
import { CURRENCY } from '@/lib/config';
import { formatCompactZec } from '@/lib/quantum-readiness';
import { formatRelativeTime } from '@/lib/utils';
import { useQuantumShare } from './QuantumShare';

const LIMIT = 10;

/** One move from /v1/quantum/moves (server/api/lib/post-quantum-moves.js). Amounts are zatoshi strings. */
interface BonsaiMove {
  txid: string;
  height: number;
  time: number;
  zat: string;
  source: 'shielded' | 'transparent' | 'mixed' | null;
  pool: string | null;
  fromExposedZat: string;
  sourceAddresses: number;
  exposedSourceAddresses: number;
}

const POOL_NAMES: Record<string, string> = { sapling: 'Sapling', orchard: 'Orchard', ironwood: 'Ironwood' };

function sourceLabel(m: BonsaiMove): string {
  if (m.source === 'shielded') return m.pool && POOL_NAMES[m.pool] ? `From ${POOL_NAMES[m.pool]}` : 'From shielded';
  if (m.source === 'transparent') return 'From transparent';
  if (m.source === 'mixed') return 'Mixed sources';
  return '—';
}

const zec = (zat: string) => `${formatCompactZec(BigInt(zat))} ${CURRENCY}`;

/**
 * The latest transactions that moved value into post-quantum (Bonsai) coins,
 * with where it came from and whether it left an address whose public key was
 * already on-chain. Hidden on mainnet until the first Bonsai coin exists.
 */
function BonsaiMovesContent() {
  const { data, loading, error } = useApiQuery<{ moves: BonsaiMove[] }>('/v1/quantum/moves', { limit: LIMIT }, { refreshInterval: 60_000 });
  const share = useQuantumShare<HTMLElement>('Latest moves into post-quantum coins', 'bonsai-moves');
  const rows = data?.moves ?? [];

  const columns: DataTableColumn<BonsaiMove>[] = [
    {
      id: 'when', header: 'When', skeletonWidth: 'w-20',
      cell: (m) => (
        <div className="flex flex-col">
          {/* Below sm the transaction column is hidden, so the time links to the transaction. */}
          <span className="text-xs text-secondary tabular-nums hidden sm:inline" title={new Date(m.time * 1000).toISOString()}>{formatRelativeTime(m.time)}</span>
          <Link href={`/tx/${m.txid}`} prefetch={false} className="text-xs text-primary tabular-nums sm:hidden" title={m.txid}>{formatRelativeTime(m.time)}</Link>
          <Link href={`/block/${m.height}`} prefetch={false} className="text-caption text-muted font-mono hover:text-primary">#{m.height.toLocaleString('en-US')}</Link>
        </div>
      ),
    },
    {
      id: 'tx', header: 'Transaction', className: 'hidden sm:table-cell', skeletonWidth: 'w-32',
      cell: (m) => <HashLink value={m.txid} href={`/tx/${m.txid}`} lead={8} tail={6} />,
    },
    {
      id: 'source', header: 'Source', className: 'hidden sm:table-cell', skeletonWidth: 'w-24',
      cell: (m) => (
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-xs text-secondary">{sourceLabel(m)}</span>
          {m.exposedSourceAddresses > 0 && (
            <Badge color="orange" variant="subtle">Exposed key</Badge>
          )}
        </div>
      ),
    },
    {
      id: 'amount', header: 'Moved in', align: 'right', skeletonWidth: 'w-20',
      cell: (m) => (
        <div className="flex flex-col items-end">
          <span className="font-mono text-sm text-cipher-pq font-semibold tabular-nums whitespace-nowrap">{zec(m.zat)}</span>
          {/* Only when part of the move came from exposed keys; the badge covers the whole-move case. */}
          {BigInt(m.fromExposedZat) > BigInt(0) && BigInt(m.fromExposedZat) < BigInt(m.zat) && (
            <span className="text-caption text-muted tabular-nums">{zec(m.fromExposedZat)} from exposed keys</span>
          )}
        </div>
      ),
    },
  ];

  return (
    <section ref={share.ref} id="bonsai-moves" className="card card-static scroll-mt-28" aria-labelledby="bonsai-moves-heading">
      <div className="flex items-start justify-between gap-3"><p className="type-label text-muted uppercase mb-2"><span className="opacity-50" aria-hidden="true">{'>'}</span> POST_QUANTUM_MOVES</p>{share.control}</div>
      <h3 id="bonsai-moves-heading" className="type-section text-primary font-sans">Latest moves into Bonsai</h3>
      <p className="mt-2 text-sm text-secondary max-w-3xl">
        Recent transactions that moved existing {CURRENCY} into Bonsai coins, newest first. &ldquo;Exposed key&rdquo; means a
        source address had already put its public key on-chain before the move.
      </p>
      <div className="mt-4">
        {error && !rows.length ? (
          <p className="text-xs font-mono text-muted">Post-quantum moves are temporarily unavailable.</p>
        ) : (
          <DataTable columns={columns} rows={rows} rowKey={(m) => m.txid} loading={loading && !rows.length}
            skeletonRows={6} caption="Latest transactions moving value into post-quantum coins"
            empty={<p className="py-6 text-center text-xs text-muted">No moves into post-quantum coins among the latest Bonsai transactions.</p>} />
        )}
      </div>
      <div className="mt-4 flex flex-wrap items-baseline justify-between gap-x-6 gap-y-2">
        <p className="text-caption text-muted">
          Canonical blocks only. Block rewards paid to Bonsai addresses, transfers between Bonsai coins and moves out of them are not listed.
        </p>
        <Link href="/txs?type=bonsai" prefetch={false} className="text-caption text-primary hover:underline whitespace-nowrap">All Bonsai transactions →</Link>
      </div>
      {share.attribution}
    </section>
  );
}

/** Shown inside the post-quantum chapters, which are hidden on mainnet until the first Bonsai coin. */
export const BonsaiMoves = BonsaiMovesContent;
