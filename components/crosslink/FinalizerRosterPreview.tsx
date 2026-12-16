'use client';

import Link from 'next/link';
import type { ReactNode } from 'react';
import { DataTable, type DataTableColumn } from '@/components/ui/DataTable';
import { FinalizerAddress } from '@/components/crosslink/FinalizerAddress';
import { useApiQuery } from '@/hooks/useApiQuery';
import { useCrosslinkStatus } from '@/hooks/useCrosslinkStatus';
import { CURRENCY } from '@/lib/config';
import { formatZecCompact } from '@/lib/format-numbers';
import { getFinalizerLabel } from '@/lib/finalizer-labels';
import { finalizerAddressMap } from '@/lib/finalizer-address';
import { participationByKey, PARTICIPATION_QUERY, PARTICIPATION_REFRESH_MS } from '@/lib/crosslink-participation';
import { displayPubkey } from '@/lib/utils';

interface PreviewRow {
  rank: number;
  key: string;
  address: string | null;
  stakeZec: number;
  share: number | null;
  signingPct: number | undefined;
}

const COLUMNS: DataTableColumn<PreviewRow>[] = [
  {
    id: 'rank',
    header: '#',
    className: 'hidden sm:table-cell',
    cell: row => <span className="font-mono text-sm text-muted tabular-nums">{row.rank}</span>,
    skeletonWidth: 'w-6',
  },
  {
    id: 'finalizer',
    header: 'Finalizer',
    cell: row => {
      const label = getFinalizerLabel(row.key);
      const display = displayPubkey(row.key);
      return (
        <Link href={`/finalizer/${row.key}`} prefetch={false} className="block min-w-0 hover:underline" title={display}>
          {label ? (
            <span className="block max-w-[9rem] sm:max-w-none truncate text-sm font-semibold text-primary">{label.name}</span>
          ) : (
            <span className="font-mono text-sm text-primary">
              <span className="sm:hidden">{display.slice(0, 6)}…{display.slice(-4)}</span>
              <span className="hidden sm:inline">{display.slice(0, 10)}…{display.slice(-6)}</span>
            </span>
          )}
        </Link>
      );
    },
    skeletonWidth: 'w-28',
  },
  {
    id: 'address',
    header: 'Address',
    className: 'hidden md:table-cell',
    cell: row => row.address
      ? <FinalizerAddress address={row.address} lead={10} tail={4} />
      : <span className="font-mono text-xs text-muted">—</span>,
    skeletonWidth: 'w-32',
  },
  {
    id: 'stake',
    header: `Stake (${CURRENCY})`,
    align: 'right',
    cell: row => <span className="font-mono text-sm text-primary tabular-nums">{formatZecCompact(row.stakeZec)}</span>,
  },
  {
    id: 'share',
    header: 'Share',
    align: 'right',
    className: 'hidden sm:table-cell',
    cell: row => <span className="font-mono text-sm text-muted tabular-nums">{row.share === null ? '—' : `${row.share.toFixed(1)}%`}</span>,
    skeletonWidth: 'w-12',
  },
  {
    id: 'signing',
    header: <>Signed<span className="hidden sm:inline"> (500)</span></>,
    align: 'right',
    cell: row => <span className="font-mono text-sm text-primary tabular-nums">{row.signingPct === undefined ? '—' : `${row.signingPct.toFixed(0)}%`}</span>,
    skeletonWidth: 'w-12',
  },
];

/**
 * The voting roster on the home page: rank, name or short key, `zfinv1`
 * address, stake, share of voting stake and TFC signing over the last 500
 * blocks (one batch participation request).
 */
export function FinalizerRosterPreview({ footer }: { footer?: ReactNode }) {
  const { data, loading, error } = useCrosslinkStatus();
  const participationQuery = useApiQuery<unknown>('/v1/crosslink/participation', PARTICIPATION_QUERY, { refreshInterval: PARTICIPATION_REFRESH_MS });
  const participation = participationByKey(participationQuery.data);

  const roster = Array.isArray(data?.roster) ? data.roster : [];
  const voting = roster.filter(member => member.votingEligible);
  const addresses = finalizerAddressMap(roster);
  const activeStake = typeof data?.activeStakeZec === 'number' && data.activeStakeZec > 0
    ? data.activeStakeZec
    : voting.reduce((sum, member) => sum + (member.stake_zec ?? member.stake_zats / 1e8), 0);

  const rows: PreviewRow[] = voting.map((member, index) => {
    const stakeZec = member.stake_zec ?? member.stake_zats / 1e8;
    const key = member.identity.toLowerCase();
    return {
      rank: index + 1,
      key,
      address: addresses.get(key) ?? null,
      stakeZec,
      share: activeStake > 0 ? stakeZec / activeStake * 100 : null,
      signingPct: participation[key],
    };
  });

  return (
    <DataTable
      columns={COLUMNS}
      rows={rows}
      rowKey={row => row.key}
      loading={loading && rows.length === 0}
      skeletonRows={6}
      caption="Voting finalizers by stake, with their share of voting stake and TFC signing over the last 500 blocks"
      empty={(
        <p className="px-4 py-8 text-center text-sm text-muted">
          {error ? 'The finalizer roster is unavailable right now.' : 'No voting finalizers.'}
        </p>
      )}
      footer={footer && <div className="px-4 py-3 border-t border-cipher-border flex items-center justify-center text-center">{footer}</div>}
    />
  );
}
