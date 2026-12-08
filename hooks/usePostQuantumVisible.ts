'use client';

import { useApiQuery } from '@/hooks/useApiQuery';
import { isMainnet } from '@/lib/config';

/**
 * Whether post-quantum (NU8 Bonsai) views should show. Always on test
 * networks. On mainnet only once a Bonsai coin exists (the pool overview's
 * `bonsai` balance is above zero), so they appear at activation without a
 * deploy and stay hidden before NU8. The overview is a cached, shared request.
 */
export function usePostQuantumVisible(): boolean {
  const { data } = useApiQuery<{ current?: { bonsai?: number | null } }>(
    '/v1/shielded-pools/overview', undefined, { enabled: isMainnet });
  return !isMainnet || (data?.current?.bonsai ?? 0) > 0;
}
