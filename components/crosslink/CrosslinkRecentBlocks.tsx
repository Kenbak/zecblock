'use client';

import type { ReactNode } from 'react';
import { HomeFeedTableSkeleton } from '@/components/HomeFeedTableSkeleton';
import { useHomeBlocks } from '@/components/HomeBlocksProvider';
import { RecentBlocksTable } from '@/components/RecentBlocksTable';
import { useCrosslinkStatus } from '@/hooks/useCrosslinkStatus';

/** Home recent blocks with a finality pill from the node's finalized height. */
export function CrosslinkRecentBlocks({ footer }: { footer?: ReactNode }) {
  const { blocks, loading } = useHomeBlocks();
  const { data } = useCrosslinkStatus();
  if (loading) return <HomeFeedTableSkeleton rows={5} footer={footer} />;
  const finalizedHeight = typeof data?.finalizedHeight === 'number' ? data.finalizedHeight : null;
  return <RecentBlocksTable blocks={blocks} footer={footer} finalizedHeight={finalizedHeight} />;
}
