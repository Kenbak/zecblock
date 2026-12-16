'use client';

import { useApiQuery } from '@/hooks/useApiQuery';
import { isCrosslink } from '@/lib/config';

export interface CrosslinkStakingPeriod {
  tipHeight: number;
  positionInPeriod: number;
  isStakingOpen: boolean;
  blocksRemaining: number;
  blocksUntilNextWindow: number;
  periodNumber: number;
}

/** The fields of `/v1/crosslink` that the shared chrome and home widgets read. */
export interface CrosslinkStatus {
  tipHeight: number;
  finalizedHeight: number | null;
  finalityGap: number | null;
  crosslinkActive?: boolean;
  finalizerCount: number;
  candidateCount?: number;
  activeRosterLimit?: number;
  totalStakeZec: number;
  activeStakeZec?: number;
  peerCount?: number;
  stakingDay?: CrosslinkStakingPeriod;
}

/** Poll cadence shared by every subscriber, so the page makes one request per tick. */
export const CROSSLINK_STATUS_REFRESH_MS = 15_000;

/**
 * One `/v1/crosslink` subscription for the stats bar, banners and home widgets.
 * useApiQuery keys requests by URL, so every caller shares a single in-flight
 * request and timer. Disabled outside Crosslink.
 */
export function useCrosslinkStatus(enabled = true) {
  return useApiQuery<CrosslinkStatus>('/v1/crosslink', undefined, {
    enabled: enabled && isCrosslink,
    refreshInterval: CROSSLINK_STATUS_REFRESH_MS,
  });
}
