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

/** One roster candidate. `identity` is the raw-order hex key ZecBlock stores. */
export interface CrosslinkRosterMember {
  identity: string;
  stake_zats: number;
  stake_zec?: number;
  /** `zfinv1…` address, known only for members the node reports one for. */
  finalizer_address?: string | null;
  votingEligible?: boolean;
  voted?: boolean | null;
  highest_round?: number | null;
  last_connected_utc?: number | null;
  connected?: boolean | null;
}

/** Local-node vote/packet observations for the voting roster. */
export interface CrosslinkLiveness {
  available?: boolean;
  unavailableReason?: string | null;
  observedAt?: string | null;
  bftHeight: number | null;
  bftRound: number | null;
  onlineCount: number | null;
  onlineStakeZec: number | null;
  onlinePercent: number | null;
  connectedCount?: number | null;
  connectedStakeZec?: number | null;
  connectedPercent?: number | null;
}

/** The fields of `/v1/crosslink` that the shared chrome and Crosslink pages read. */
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
  roster?: CrosslinkRosterMember[];
  liveness?: CrosslinkLiveness;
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
