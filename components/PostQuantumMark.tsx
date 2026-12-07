'use client';

import { IconTooltip } from '@/components/ui';
import { PostQuantumMarkIcon } from '@/components/icons/post-quantum-flow';
import { isBonsaiAddress } from '@/lib/zcash';

/**
 * Marks a shield/deshield flow whose public side is a post-quantum (Bonsai,
 * NU8) address, next to its flow badge. Renders nothing for ordinary
 * transparent counterparts, so lists look unchanged before NU8.
 */
export function PostQuantumMark({ addresses, className = '' }: { addresses?: string[] | null; className?: string }) {
  if (!addresses?.some(isBonsaiAddress)) return null;
  return (
    <IconTooltip label="Post-quantum (Bonsai) counterpart" className={`text-cipher-pq ${className}`}>
      <PostQuantumMarkIcon />
    </IconTooltip>
  );
}
