'use client';

import Link from 'next/link';
import { useApiQuery } from '@/hooks/useApiQuery';
import { usePostQuantumVisible } from '@/hooks/usePostQuantumVisible';
import { DataTable, HashLink, type DataTableColumn } from '@/components/ui';
import { Badge } from '@/components/ui/Badge';
import { CURRENCY } from '@/lib/config';
import { formatCompactZec } from '@/lib/quantum-readiness';
import { formatRelativeTime } from '@/lib/utils';
import { useQuantumShare } from './QuantumShare';

const LIMIT = 20;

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
          <span className="text-xs text-secondary tabular-nums" title={new Date(m.time * 1000).toISOString()}>{formatRelativeTime(m.time)}</span>
          <Link href={`/block/${m.height}`} prefetch={false} className="text-caption text-muted font-mono hover:text-primary">#{m.height.toLocaleString('en-US')}</Link>
        </div>
      ),
    },
    {
      id: 'tx', header: 'Transaction', skeletonWidth: 'w-32',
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
          <span className="font-mono text-sm text-cipher-pq font-semibold tabular-nums">{zec(m.zat)}</span>
          {/* Only when part of the move came from exposed keys; the badge covers the whole-move case. */}
          {BigInt(m.fromExposedZat) > BigInt(0) && BigInt(m.fromExposedZat) < BigInt(m.zat) && (
            <span className="text-caption text-muted tabular-nums">{zec(m.fromExposedZat)} from exposed keys</span>
          )}
        </div>
      ),
    },
  ];

  return (
    <section ref={share.ref} id="bonsai-moves" className="card card-static mb-8 scroll-mt-28" aria-labelledby="bonsai-moves-heading">
      <div className="flex items-start justify-between gap-3"><p className="type-label text-muted uppercase mb-2"><span className="opacity-50" aria-hidden="true">{'>'}</span> POST_QUANTUM_MOVES</p>{share.control}</div>
      <h2 id="bonsai-moves-heading" className="type-section text-primary font-sans">Latest moves into post-quantum coins</h2>
      <p className="mt-2 text-sm text-secondary max-w-3xl">
        Transactions that put {CURRENCY} into Bonsai coins, newest first. &ldquo;Exposed key&rdquo; marks value that left a
        transparent address whose public key was already on-chain, which is the move that takes coins out of reach.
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
      <p className="mt-4 text-caption text-muted">
        Canonical blocks only. Block rewards paid to Bonsai addresses, transfers between Bonsai coins and moves out of them are not listed.
      </p>
      {share.attribution}
    </section>
  );
}

/** Hidden on mainnet until the first Bonsai coin exists (see usePostQuantumVisible). */
export function BonsaiMoves() {
  return usePostQuantumVisible() ? <BonsaiMovesContent /> : null;
}
