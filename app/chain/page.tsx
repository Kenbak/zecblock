'use client';

import { useCallback, useEffect, useState } from 'react';
import { CrosslinkChainGraph } from '@/components/CrosslinkChainGraph.lazy';
import type { ChainViewStatus } from '@/components/CrosslinkChainGraph';
import { PageHeader } from '@/components/ui/SectionHeader';
import { chainFreshness, type ChainFreshness } from '@/lib/crosslink-tfc';

const BADGE: Record<ChainFreshness, { dot: string; text: string; label: string }> = {
  live: { dot: 'bg-cipher-green', text: 'text-muted', label: 'Live' },
  delayed: { dot: 'bg-warning', text: 'text-warning', label: 'Updates delayed' },
  stalled: { dot: 'bg-warning', text: 'text-warning', label: 'PoW tip not moving' },
  unavailable: { dot: 'bg-muted', text: 'text-muted', label: 'Connecting' },
};

function secondsAgo(now: number, at: number | null) {
  if (at === null) return null;
  const seconds = Math.max(0, Math.round((now - at) / 1000));
  return seconds < 60 ? `${seconds}s ago` : `${Math.floor(seconds / 60)}m ago`;
}

/** Live badge driven by what the graph actually received, not always-on. */
function FreshnessBadge({ status }: { status: ChainViewStatus }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 5_000);
    return () => clearInterval(id);
  }, []);
  const freshness = chainFreshness({ now, ...status });
  const badge = BADGE[freshness];
  const updated = secondsAgo(now, status.lastSuccessAt);
  return (
    <div className={`flex items-center gap-2 text-caption font-mono uppercase tracking-wider ${badge.text}`} role="status">
      <span className="relative flex h-2 w-2" aria-hidden="true">
        {freshness === 'live' && <span className={`motion-safe:animate-ping absolute inline-flex h-full w-full rounded-full ${badge.dot} opacity-75`} />}
        <span className={`relative inline-flex rounded-full h-2 w-2 ${badge.dot}`} />
      </span>
      <span>{badge.label}{updated ? ` · updated ${updated}` : ''}</span>
    </div>
  );
}

export default function ChainViewPage() {
  const [status, setStatus] = useState<ChainViewStatus>({ lastSuccessAt: null, tipChangedAt: null });
  const onStatusChange = useCallback((next: ChainViewStatus) => setStatus(next), []);

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-4 sm:py-6">
      <PageHeader
        eyebrow="CHAIN_VIEW"
        title="Crosslink blocks and finality certificates"
        subtitle="Miners produce PoW blocks (left). Each block references the latest Trailing Finality Certificate (TFC) it saw (right); finalizers sign TFCs, and a signed TFC makes blocks final."
        actions={<FreshnessBadge status={status} />}
      />

      <CrosslinkChainGraph initialBlocksToShow={40} onStatusChange={onStatusChange} />
    </div>
  );
}
