'use client';

import { Badge } from '@/components/ui/Badge';
import { useApiQuery } from '@/hooks/useApiQuery';
import { NETWORK } from '@/lib/config';
import { estimateBlockArrival, formatUpgradeTime, readUpgradeSnapshot } from '@/lib/network-upgrades';
import { BONSAI_PHASE_LABELS, type BonsaiPhase } from '@/lib/quantum-readiness';

export interface Nu8Countdown {
  /** NU8 activation height from the serving node's schedule. */
  height: number;
  blocksToGo: number;
  /** "20 hours", from recent block times; null when no estimate is possible. */
  eta: string | null;
}

/**
 * Time and blocks until NU8, computed like the site-wide upgrade banner
 * (same /v1/network/stats request and estimate). Null once NU8 is active or
 * when the node's schedule is unavailable.
 */
export function useNu8Countdown(): Nu8Countdown | null {
  const { data, error } = useApiQuery<unknown>('/v1/network/stats', undefined, { refreshInterval: 30_000 });
  const network = NETWORK === 'mainnet' ? 'mainnet' : NETWORK === 'testnet' ? 'testnet' : null;
  if (error || !network) return null;
  const snapshot = readUpgradeSnapshot(data, network);
  const height = snapshot?.schedule.nu8Height ?? null;
  if (!snapshot || height === null || snapshot.height >= height) return null;
  const estimate = estimateBlockArrival(snapshot, height);
  return { height, blocksToGo: height - snapshot.height, eta: estimate ? formatUpgradeTime(estimate.seconds) : null };
}

/** Bonsai's status: the countdown while NU8 is scheduled, the phase label otherwise. */
export function bonsaiStatusLabel(phase: BonsaiPhase, countdown: Nu8Countdown | null): string {
  if (phase === 'scheduled' && countdown?.eta) return `In ~${countdown.eta}`;
  return BONSAI_PHASE_LABELS[phase];
}

export function BonsaiStatusBadge({ phase }: { phase: BonsaiPhase }) {
  const countdown = useNu8Countdown();
  return (
    <Badge color={phase === 'scheduled' ? 'gold' : 'green'} variant="subtle">
      {phase === 'live' ? 'Live on NU8' : bonsaiStatusLabel(phase, countdown)}
    </Badge>
  );
}
