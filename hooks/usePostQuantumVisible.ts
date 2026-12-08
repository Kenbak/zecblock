'use client';

import { useApiQuery } from '@/hooks/useApiQuery';
import { isMainnet } from '@/lib/config';

/**
 * Whether post-quantum (NU8 Bonsai) views should show, and whether that is
 * known yet. Always visible on test networks. On mainnet only once a Bonsai
 * coin exists (the pool overview's `bonsai` balance is above zero), so they
 * appear at activation without a deploy and stay hidden before NU8. The
 * overview is a cached, shared request; until it answers on mainnet,
 * `resolved` is false. A failed request resolves as not visible.
 */
export function usePostQuantumVisibility(): { visible: boolean; resolved: boolean } {
  const { data, loading } = useApiQuery<{ current?: { bonsai?: number | null } }>(
    '/v1/shielded-pools/overview', undefined, { enabled: isMainnet });
  if (!isMainnet) return { visible: true, resolved: true };
  return { visible: (data?.current?.bonsai ?? 0) > 0, resolved: !loading };
}

export function usePostQuantumVisible(): boolean {
  return usePostQuantumVisibility().visible;
}
