'use client';

import Link from 'next/link';
import type { ReactNode } from 'react';
import { Tooltip } from '@/components/Tooltip';
import { Skeleton } from '@/components/ui/Skeleton';
import { CURRENCY } from '@/lib/config';
import { formatZecCompact } from '@/lib/format-numbers';
import { useCrosslinkStatus } from '@/hooks/useCrosslinkStatus';
import crosslinkNetwork from '@/lib/crosslink-network.json';

const STAT_TOOLTIPS = {
  powTip: 'Latest block on the live PoW chain. Block lists follow the node’s saved state and may trail this tip.',
  finalized: 'Highest block made final by a Trailing Finality Certificate (TFC) that finalizers signed. Finalized blocks cannot be reversed.',
  gap: 'Blocks between the PoW tip and the last finalized block. A smaller gap means faster finalization.',
  finalizers: `Finalizers in the voting roster (up to ${crosslinkNetwork.activeRosterLimit}, chosen by stake) out of every candidate with delegated stake.`,
  stake: `${CURRENCY} delegated to the voting finalizers. A TFC needs signatures from more than two thirds of it. The total includes candidates outside the voting roster.`,
  peers: 'Network peers connected to the ZecBlock node.',
} as const;

const CELL_COUNT = 6;

function StatCell({ label, value, sub, tooltip, accent }: {
  label: string;
  value: ReactNode;
  sub?: ReactNode;
  tooltip: string;
  accent?: string;
}) {
  return (
    <div className="flex flex-col justify-center gap-1 p-3 sm:p-4 min-w-0">
      <span className="type-label text-muted uppercase flex items-center gap-1">
        {label}
        <Tooltip content={tooltip} />
      </span>
      <span className={`text-lg sm:text-xl font-mono font-semibold tabular-nums whitespace-nowrap ${accent ?? 'text-primary'}`}>
        {value}
      </span>
      {sub && <span className="text-caption font-mono text-muted truncate">{sub}</span>}
    </div>
  );
}

/**
 * Crosslink consensus strip: PoW tip, finalized tip, finality gap, voting
 * finalizers, voting stake and peers, from the shared `/v1/crosslink` poll.
 */
export function CrosslinkStats() {
  const { data } = useCrosslinkStatus();
  const stats = data && typeof data.tipHeight === 'number' ? data : null;
  const grid = 'grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 divide-x divide-y lg:divide-y-0 divide-cipher-border';

  if (!stats) {
    return (
      <div className="card p-0 overflow-hidden" aria-busy="true">
        <span role="status" className="sr-only">Loading Crosslink consensus status</span>
        <div className={grid} aria-hidden="true">
          {Array.from({ length: CELL_COUNT }, (_, i) => (
            <div key={i} className="flex flex-col gap-2 p-3 sm:p-4">
              <Skeleton className="h-3 w-16" />
              <Skeleton className="h-6 w-20" />
            </div>
          ))}
        </div>
      </div>
    );
  }

  const inactive = stats.crosslinkActive === false ? 'Not active' : 'Unavailable';
  const candidates = stats.candidateCount ?? stats.roster?.length ?? null;
  const activeStake = typeof stats.activeStakeZec === 'number' ? stats.activeStakeZec : null;
  const gapWarning = typeof stats.finalityGap === 'number' && stats.finalityGap > 10;

  return (
    <div className="card p-0 overflow-hidden">
      <div className={grid}>
        <StatCell label="PoW tip" value={`#${stats.tipHeight.toLocaleString()}`} tooltip={STAT_TOOLTIPS.powTip} />
        <StatCell
          label="Finalized"
          value={stats.finalizedHeight == null ? inactive : `#${stats.finalizedHeight.toLocaleString()}`}
          accent={stats.finalizedHeight == null ? 'text-muted' : 'text-cipher-green'}
          tooltip={STAT_TOOLTIPS.finalized}
        />
        <StatCell
          label="Finality gap"
          value={stats.finalityGap == null ? inactive : stats.finalityGap.toLocaleString()}
          sub="blocks"
          accent={gapWarning ? 'text-warning' : undefined}
          tooltip={STAT_TOOLTIPS.gap}
        />
        <Link href="/validators" className="hover:bg-cipher-hover transition-colors min-w-0">
          <StatCell
            label="Finalizers"
            value={candidates === null ? stats.finalizerCount : `${stats.finalizerCount} / ${candidates}`}
            sub="voting / candidates"
            tooltip={STAT_TOOLTIPS.finalizers}
          />
        </Link>
        <StatCell
          label="Voting stake"
          value={activeStake === null ? '—' : formatZecCompact(activeStake)}
          sub={`${formatZecCompact(stats.totalStakeZec ?? 0)} ${CURRENCY} delegated`}
          tooltip={STAT_TOOLTIPS.stake}
        />
        <StatCell
          label="Peers"
          value={typeof stats.peerCount === 'number' ? stats.peerCount : '—'}
          sub="connected"
          tooltip={STAT_TOOLTIPS.peers}
        />
      </div>
    </div>
  );
}
