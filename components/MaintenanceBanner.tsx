'use client';

import { useState, useEffect } from 'react';
import { getApiUrl } from '@/lib/api-config';
import { isCrosslink } from '@/lib/config';
import { isCurrentCrosslinkBlockList } from '@/lib/crosslink-freshness';
import { isPrivateDevnet } from '@/lib/network';
import { useApiQuery } from '@/hooks/useApiQuery';
import { useCrosslinkStatus } from '@/hooks/useCrosslinkStatus';

const STALE_THRESHOLD_SECONDS = 30 * 60; // 30 minutes
const POLL_INTERVAL = 60_000;
/** Crosslink finality gap (blocks) above which finality counts as stalled. */
const FINALITY_STALL_GAP = 10;

type Notice = 'stale' | 'unavailable' | 'finality';

/**
 * The single top notice. Staleness comes first; on Crosslink, a stalled
 * finality gap shows only while block data is fresh, so two warning bands
 * never stack above the navigation.
 */
export function MaintenanceBanner() {
  const [dismissed, setDismissed] = useState<Notice | null>(null);
  // Shared with the Crosslink stats strip and home widgets; disabled elsewhere.
  const crosslinkQuery = useCrosslinkStatus();
  const [status, setStatus] = useState<'checking' | 'fresh' | 'stale' | 'unavailable'>('checking');
  const [latestAge, setLatestAge] = useState<number | null>(null);
  // Shares the stats bar's tip poll instead of requesting the same block again.
  const blocksQuery = useApiQuery<Array<{ height: number | string; timestamp?: number }>>(
    '/v1/blocks',
    { limit: 1 },
    { refreshInterval: 30_000 },
  );
  // Re-evaluate age between polls so an unchanged tip still becomes stale.
  const [clock, setClock] = useState(0);
  useEffect(() => {
    const id = setInterval(() => setClock(value => value + 1), POLL_INTERVAL);
    return () => clearInterval(id);
  }, []);

  useEffect(() => {
    let cancelled = false;
    const evaluate = async () => {
      if (blocksQuery.error) {
        setStatus('unavailable');
        return;
      }
      const latest = blocksQuery.data?.[0];
      if (!blocksQuery.data) return;
      if (!latest?.timestamp) {
        setStatus('unavailable');
        return;
      }
      const ageSec = Math.floor(Date.now() / 1000) - latest.timestamp;
      setLatestAge(ageSec);
      if (isCrosslink && ageSec > STALE_THRESHOLD_SECONDS) {
        // Crosslink's persisted tip normally trails its live PoW tip by 100
        // blocks. Suppress this warning only when fresh health evidence proves
        // that the indexer and the displayed list match the durable state.
        try {
          const healthResponse = await fetch(`${getApiUrl()}/health/deep`);
          if (healthResponse.ok) {
            const health = await healthResponse.json();
            if (isCurrentCrosslinkBlockList(health, Number(latest.height))) {
              if (!cancelled) setStatus('fresh');
              return;
            }
          }
        } catch {
          // Fall through to the age-based state.
        }
      }
      // A private devnet's block times can be synthetic (pqnet's are in 2011),
      // so a reachable tip counts as fresh there.
      if (isPrivateDevnet()) {
        if (!cancelled) setStatus('fresh');
        return;
      }
      if (!cancelled) setStatus(ageSec > STALE_THRESHOLD_SECONDS ? 'stale' : 'fresh');
    };
    void evaluate();
    return () => { cancelled = true; };
  }, [blocksQuery.data, blocksQuery.error, clock]);

  const crosslink = crosslinkQuery.data;
  const finalityStalled = isCrosslink && status === 'fresh'
    && typeof crosslink?.finalityGap === 'number' && crosslink.finalityGap > FINALITY_STALL_GAP;
  const notice: Notice | null = status === 'stale' || status === 'unavailable'
    ? status
    : finalityStalled ? 'finality' : null;
  if (!notice || dismissed === notice) return null;

  const ageMin = latestAge ? Math.floor(latestAge / 60) : null;
  const ageStr = ageMin && ageMin >= 60
    ? `${Math.floor(ageMin / 60)}h ${ageMin % 60}m`
    : `${ageMin}m`;

  return (
    <div
      className="border-b border-warning/30 bg-warning/10 text-primary px-12 py-3 text-center text-sm font-medium relative"
      role="status"
      aria-live="polite"
    >
      <span>
        {notice === 'stale'
          ? `Block data is stale — latest block is ${ageStr} old. The node may be syncing or undergoing maintenance.`
          : notice === 'unavailable'
            ? 'Live data freshness is unavailable. Explorer data may be stale until the API reconnects.'
            : <>
                Finality stalled — gap <span className="font-mono">{crosslink!.finalityGap!.toLocaleString()}</span> blocks
                {typeof crosslink?.tipHeight === 'number' && typeof crosslink.finalizedHeight === 'number' && (
                  <> (PoW <span className="font-mono">#{crosslink.tipHeight.toLocaleString()}</span>, finalized <span className="font-mono">#{crosslink.finalizedHeight.toLocaleString()}</span>)</>
                )}
              </>}
      </span>
      <button
        onClick={() => setDismissed(notice)}
        className="absolute right-1 top-1/2 -translate-y-1/2 flex h-11 w-11 items-center justify-center text-secondary hover:text-primary transition-colors"
        aria-label="Dismiss"
      >
        <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
        </svg>
      </button>
    </div>
  );
}
