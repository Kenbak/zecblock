'use client';

import { useApiQuery } from '@/hooks/useApiQuery';
import { getNetworkLabel } from '@/lib/network';
import { Card, CardBody } from '@/components/ui/Card';
import { Badge } from '@/components/ui/Badge';
import { NetworkIcon } from '@/components/icons/common';
import type { HubQueueState } from './types';

interface HubQueuedViewProps {
  hubQueue: HubQueueState;
}

/** Next multiple of the hub's flush interval above `tip`: the hub's own schedule. */
export function nextFlushAbove(tip: number, interval: number): number {
  return (Math.floor(tip / interval) + 1) * interval;
}

function formatMinutes(seconds: number): string {
  const minutes = Math.max(1, Math.round(seconds / 60));
  return `${minutes} minute${minutes === 1 ? '' : 's'}`;
}

export function HubQueuedView({ hubQueue }: HubQueuedViewProps) {
  // Same resources the stats bar already polls, so these share its cache entries.
  const tipQuery = useApiQuery<Array<{ height?: number | string }>>(
    '/v1/blocks', { limit: 1 }, { refreshInterval: 15_000 },
  );
  const networkQuery = useApiQuery<{ mining?: { avgBlockTime?: number } }>(
    '/v1/network/stats', undefined, { refreshInterval: 30_000 },
  );

  const interval = hubQueue.flushIntervalBlocks;
  const liveTip = tipQuery.data?.[0]?.height != null ? Number(tipQuery.data[0].height) : null;
  const tip = Number.isSafeInteger(liveTip) && (liveTip as number) > 0 ? (liveTip as number) : hubQueue.tipHeight;
  const flushHeight = tip != null ? nextFlushAbove(tip, interval) : hubQueue.nextFlushHeight;
  const blocksLeft = tip != null && flushHeight != null ? Math.max(0, flushHeight - tip) : null;
  const avgBlockTime = networkQuery.data?.mining?.avgBlockTime ?? null;
  const eta = blocksLeft != null && avgBlockTime ? blocksLeft * avgBlockTime : null;

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pt-4 pb-6 sm:pt-6 sm:pb-12 animate-fade-in">
      <div className="flex flex-wrap items-center gap-2 mb-4 animate-fade-in-up">
        <Badge color="muted" icon={<NetworkIcon />} variant="subtle">{getNetworkLabel()}</Badge>
        <Badge color="amber">{hubQueue.published ? 'Published by hub' : 'Queued at hub'}</Badge>
      </div>

      <Card role="status" ariaLive="polite" className="animate-fade-in-up">
        <CardBody>
          <div className="space-y-4">
            <h2 className="text-lg font-semibold text-primary">
              {hubQueue.published ? 'Published by the hub' : 'Queued at the hub'}
            </h2>
            <p className="text-sm text-secondary leading-relaxed max-w-2xl">
              {hubQueue.published
                ? 'A zero-indexer hub published the batch that holds this transaction. It appears here once it reaches the mempool or a block.'
                : `A zero-indexer hub holds this transaction and publishes it at its next ${interval}-block flush. Until then it is in no node's mempool, so the transaction has no block, time or fee yet.`}
            </p>

            {!hubQueue.published && flushHeight != null && (
              <dl className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="rounded-lg bg-glass-2 px-3 py-2">
                  <dt className="text-caption font-mono uppercase tracking-wider text-muted">Next flush (estimate)</dt>
                  <dd className="text-sm font-mono text-primary tabular-nums mt-1">Block #{flushHeight.toLocaleString()}</dd>
                </div>
                {blocksLeft != null && (
                  <div className="rounded-lg bg-glass-2 px-3 py-2">
                    <dt className="text-caption font-mono uppercase tracking-wider text-muted">Blocks to go</dt>
                    <dd className="text-sm font-mono text-primary tabular-nums mt-1">{blocksLeft.toLocaleString()}</dd>
                  </div>
                )}
                {eta != null && (
                  <div className="rounded-lg bg-glass-2 px-3 py-2">
                    <dt className="text-caption font-mono uppercase tracking-wider text-muted">Time to flush</dt>
                    <dd className="text-sm font-mono text-primary tabular-nums mt-1">About {formatMinutes(eta)}</dd>
                  </div>
                )}
              </dl>
            )}

            <p className="pt-3 border-t border-cipher-border text-xs font-mono text-muted">
              The flush height follows the hub&apos;s schedule and is an estimate. This page checks for the transaction every 15s.
            </p>
          </div>
        </CardBody>
      </Card>
    </div>
  );
}
