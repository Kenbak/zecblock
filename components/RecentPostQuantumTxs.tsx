'use client';

import { readApiCollection } from '@/lib/api-client';
import { useState, useEffect, useRef, memo, useCallback, type ReactNode } from 'react';
import { RelativeTime } from '@/components/RelativeTime';
import { formatZecPrecise } from '@/lib/format-numbers';
import { HomeFeedTableSkeleton } from '@/components/HomeFeedTableSkeleton';
import { getApiUrl } from '@/lib/api-config';
import { useWebSocket } from '@/hooks/useWebSocket';
import { HashLink, IconTooltip, EmptyState } from '@/components/ui';
import {
  PostQuantumFlowIcon,
  PostQuantumMarkIcon,
  POST_QUANTUM_FLOW_COLORS,
  POST_QUANTUM_FLOW_LABELS,
  type PostQuantumFlow,
} from '@/components/icons/post-quantum-flow';
import { CURRENCY } from '@/lib/config';

interface PostQuantumTx {
  txid: string;
  block_height: number;
  /** Epoch seconds; the list API sends it as a decimal string. */
  block_time: number | string;
  has_bonsai: boolean;
  bonsai_flow: PostQuantumFlow | null;
  /** Transparent outputs, in zatoshis (Bonsai coins are transparent-side and public). */
  total_output: number | string | null;
  size: number;
}

const TH = 'px-4 sm:px-5 py-3.5 text-caption font-semibold uppercase tracking-wider text-muted border-b border-cipher-border';
const TD = 'px-4 sm:px-5 h-12 border-b border-cipher-border';

/**
 * Homepage feed of the latest post-quantum (Bonsai) transactions, from the
 * same `type=bonsai` list /txs uses. Refreshes like RecentShieldedTxs: on a
 * new block over the WebSocket, with a slower poll as a fallback.
 */
export const RecentPostQuantumTxs = memo(function RecentPostQuantumTxs({
  limit = 5,
  footer,
}: {
  limit?: number;
  /** Rendered inside the card, below the table (e.g. a "View all" link). */
  footer?: ReactNode;
}) {
  const [txs, setTxs] = useState<PostQuantumTx[]>([]);
  const [loading, setLoading] = useState(true);
  const latestKey = useRef('');
  const loadedOnce = useRef(false);
  const latestBlockHeight = useRef(0);
  const fetchRef = useRef<() => void>(() => {});

  const fetchTxs = useCallback(async () => {
    try {
      const response = await fetch(`${getApiUrl()}/v1/transactions?type=bonsai&limit=${limit}`);
      // /v1/transactions is a collection: the rows are `data` itself.
      const { items } = await readApiCollection<PostQuantumTx>(response);
      if (Array.isArray(items)) {
        const newTopTxid = items[0]?.txid ?? '';
        if (newTopTxid !== latestKey.current) {
          latestKey.current = newTopTxid;
          latestBlockHeight.current = Number(items[0]?.block_height) || 0;
          setTxs(items);
        }
      }
    } catch (error) {
      console.error('Error fetching post-quantum transactions:', error);
    } finally {
      if (!loadedOnce.current) {
        loadedOnce.current = true;
        setLoading(false);
      }
    }
  }, [limit]);

  fetchRef.current = fetchTxs;

  const handleWsMessage = useCallback((msg: { type?: string; data?: { height?: number } }) => {
    if (msg.type === 'new_block' || msg.type === 'chain_tip') {
      const height = msg.data?.height;
      if (height && height > latestBlockHeight.current) fetchRef.current();
    }
  }, []);

  const { isConnected: wsConnected } = useWebSocket({ onMessage: handleWsMessage });

  useEffect(() => {
    fetchRef.current();
  }, []);

  useEffect(() => {
    const interval = setInterval(fetchTxs, wsConnected ? 60000 : 10000);
    return () => clearInterval(interval);
  }, [wsConnected, fetchTxs]);

  if (loading) {
    return <HomeFeedTableSkeleton rows={limit} footer={footer} />;
  }

  return (
    <div className="card p-0 overflow-hidden">
      {txs.length === 0 ? (
        // Same height as the five-row table (45px header, 48px rows), so the card does not jump.
        <div className="flex items-center justify-center" style={{ minHeight: 45 + limit * 48 }}>
          <EmptyState title="No post-quantum transactions yet" icon={<span className="inline-flex text-cipher-pq"><PostQuantumMarkIcon size={32} /></span>} />
        </div>
      ) : (
        <div className="overflow-x-auto no-scrollbar">
          <table className="w-full min-w-[420px]">
            <thead>
              <tr>
                <th className={`${TH} text-left`}>TxID</th>
                <th className={`${TH} text-left w-12`}>Flow</th>
                <th className={`${TH} text-right`}>Amount</th>
                <th className={`${TH} text-right`}>Age</th>
              </tr>
            </thead>
            <tbody>
              {txs.map((tx, i) => {
                const outputZat = tx.total_output == null ? NaN : Number(tx.total_output);
                return (
                  <tr
                    key={tx.txid}
                    className="group transition-colors duration-100 hover:bg-cipher-hover animate-fade-in-up"
                    style={{ animationDelay: `${i * 30}ms` }}
                  >
                    <td className={TD}>
                      <HashLink
                        value={tx.txid}
                        href={`/tx/${tx.txid}`}
                        lead={10}
                        tail={6}
                        responsive
                        accent="purple"
                        linkClassName="font-mono text-sm font-medium text-primary hover:underline transition-colors truncate"
                      />
                    </td>
                    <td className={TD}>
                      {/* inline-flex + leading-none: an inline icon would add a text line box and make rows taller than the other home tables. */}
                      <span className="inline-flex items-center leading-none align-middle">
                        {tx.bonsai_flow ? (
                          <IconTooltip label={POST_QUANTUM_FLOW_LABELS[tx.bonsai_flow]} className={POST_QUANTUM_FLOW_COLORS[tx.bonsai_flow]}>
                            <PostQuantumFlowIcon flow={tx.bonsai_flow} size={18} />
                          </IconTooltip>
                        ) : (
                          <IconTooltip label="Involves post-quantum (Bonsai) coins" className="text-cipher-pq">
                            <PostQuantumMarkIcon size={18} />
                          </IconTooltip>
                        )}
                      </span>
                    </td>
                    <td className={`${TD} text-right`}>
                      {Number.isFinite(outputZat) ? (
                        <span className="font-mono text-sm text-secondary whitespace-nowrap tabular-nums">
                          {formatZecPrecise(outputZat / 1e8)} <span className="text-muted">{CURRENCY}</span>
                        </span>
                      ) : (
                        <span className="font-mono text-sm text-muted">—</span>
                      )}
                    </td>
                    <td className={`${TD} text-right`}>
                      <RelativeTime timestamp={Number(tx.block_time)} className="text-sm text-muted whitespace-nowrap" />
                    </td>
                  </tr>
                );
              })}
              {/* A young network can have fewer than `limit` Bonsai transactions: blank rows keep
                  the card as tall as the table beside it (rows take their height from globals.css). */}
              {Array.from({ length: Math.max(0, limit - txs.length) }, (_, i) => (
                <tr key={`filler-${i}`} aria-hidden="true">
                  <td colSpan={4} className="px-4 sm:px-5 h-12" />
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {footer && <div className="px-4 py-3 border-t border-cipher-border flex items-center justify-center text-center">{footer}</div>}
    </div>
  );
});
