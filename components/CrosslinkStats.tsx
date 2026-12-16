'use client';

import Link from 'next/link';
import { Tooltip } from '@/components/Tooltip';
import { CURRENCY } from '@/lib/config';
import { useCrosslinkStatus } from '@/hooks/useCrosslinkStatus';
import crosslinkNetwork from '@/lib/crosslink-network.json';

const STAT_TOOLTIPS: Record<string, string> = {
  'PoW Tip': 'Latest block on the live PoW chain. Block lists follow the node’s saved state and may trail this tip.',
  'Finalized': 'Highest block made final by a Trailing Finality Certificate (TFC) that finalizers signed. Finalized blocks cannot be reversed.',
  'Finality Gap': 'Blocks between the PoW tip and the last finalized block. A smaller gap means faster finalization.',
  'Finalizers': `Finalizers in the voting roster: up to ${crosslinkNetwork.activeRosterLimit}, chosen by stake. Other delegated candidates remain visible in the roster.`,
  'Total Stake': `Delegated ${CURRENCY} across all roster candidates, including candidates outside the active voting slots. Observation percentages use active voting stake separately.`,
  'Peers': 'Number of network peers connected to the ZecBlock node. More peers means better network visibility.',
};

function StatCard({ label, value, sub, color, tooltip }: {
  label: string;
  value: string | number;
  sub?: string;
  color?: string;
  tooltip?: string;
}) {
  return (
    <div className="flex flex-col items-center justify-center p-3 sm:p-4">
      <span className="text-caption font-mono text-muted uppercase tracking-wider mb-1 flex items-center gap-1">
        {label}
        {tooltip && <Tooltip content={tooltip} />}
      </span>
      <span className={`text-lg sm:text-xl font-mono font-semibold ${color || 'text-primary'}`}>
        {value}
      </span>
      {sub && <span className="text-caption font-mono text-muted mt-0.5">{sub}</span>}
    </div>
  );
}

export function CrosslinkStats() {
  const { data } = useCrosslinkStatus();
  const stats = data && typeof data.tipHeight === 'number'
    ? { ...data, peerCount: data.peerCount ?? 0, totalStakeZec: data.totalStakeZec ?? 0 }
    : null;

  if (!stats) {
    return (
      <div className="card p-0 overflow-hidden">
        <div className="grid grid-cols-2 sm:grid-cols-6 divide-x divide-y sm:divide-y-0 divide-cipher-border">
          {[1, 2, 3, 4, 5, 6].map((i) => (
            <div key={i} className="flex flex-col items-center justify-center p-4 animate-pulse">
              <div className="h-3 w-12 skeleton-bg rounded mb-2" />
              <div className="h-6 w-16 skeleton-bg rounded" />
            </div>
          ))}
        </div>
      </div>
    );
  }

  return (
    <div className="card p-0 overflow-hidden">
      <div className="grid grid-cols-2 sm:grid-cols-6 divide-x divide-y sm:divide-y-0 divide-cipher-border">
        <StatCard
          label="PoW Tip"
          value={stats.tipHeight.toLocaleString()}
          tooltip={STAT_TOOLTIPS['PoW Tip']}
        />
        <StatCard
          label="Finalized"
          value={stats.finalizedHeight?.toLocaleString() ?? (stats.crosslinkActive === false ? 'Not active' : 'Unavailable')}
          tooltip={STAT_TOOLTIPS['Finalized']}
        />
        <StatCard
          label="Finality Gap"
          value={stats.finalityGap?.toLocaleString() ?? (stats.crosslinkActive === false ? 'Not active' : 'Unavailable')}
          sub="blocks behind"
          tooltip={STAT_TOOLTIPS['Finality Gap']}
        />
        <StatCard
          label="Peers"
          value={stats.peerCount}
          sub="connected"
          color={stats.peerCount < 5 ? 'text-danger' : 'text-primary'}
          tooltip={STAT_TOOLTIPS['Peers']}
        />
        <Link href="/validators" className="hover:bg-cipher-hover transition-colors">
          <StatCard
            label="Finalizers"
            value={stats.finalizerCount}
            sub="view roster"
            tooltip={STAT_TOOLTIPS['Finalizers']}
          />
        </Link>
        <StatCard
          label="Total Stake"
          value={`${stats.totalStakeZec.toFixed(2)}`}
          sub={CURRENCY}
          tooltip={STAT_TOOLTIPS['Total Stake']}
        />
      </div>
    </div>
  );
}
