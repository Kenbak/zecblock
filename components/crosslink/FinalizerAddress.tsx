'use client';

import { useMemo } from 'react';
import { CopyButton } from '@/components/CopyButton';
import { useCrosslinkStatus } from '@/hooks/useCrosslinkStatus';
import { finalizerAddressMap, shortFinalizerAddress } from '@/lib/finalizer-address';

/**
 * Raw finalizer key → `zfinv1` address, from the shared `/v1/crosslink`
 * roster poll. Only current roster members that the node reports an
 * address for appear; every other key has no known address.
 */
export function useFinalizerAddresses(): Map<string, string> {
  const { data } = useCrosslinkStatus();
  const roster = data?.roster;
  return useMemo(() => finalizerAddressMap(roster), [roster]);
}

/** Shortened, copyable `zfinv1…` finalizer address. Renders nothing without one. */
export function FinalizerAddress({
  address,
  lead = 12,
  tail = 6,
  full = false,
  className = '',
}: {
  address: string | null | undefined;
  lead?: number;
  tail?: number;
  /** Show the whole address, wrapping (detail pages). */
  full?: boolean;
  className?: string;
}) {
  if (!address) return null;
  return (
    <span className={`inline-flex items-center gap-1 min-w-0 max-w-full ${className}`}>
      <code
        className={`font-mono text-caption text-secondary ${full ? 'break-all' : 'truncate'}`}
        title={address}
      >
        {full ? address : shortFinalizerAddress(address, lead, tail)}
      </code>
      <CopyButton text={address} size="xs" label="finalizer address" />
    </span>
  );
}
