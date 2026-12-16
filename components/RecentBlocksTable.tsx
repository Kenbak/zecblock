'use client';

import type { ReactNode } from 'react';
import Link from 'next/link';
import { formatBytesCompact } from '@/lib/format-numbers';
import { RelativeTime } from '@/components/RelativeTime';
import { Badge } from '@/components/ui/Badge';

export interface RecentBlockRow {
  height: number;
  timestamp: number;
  transactions: number;
  size: number;
  /** Indexed per-block finality (Crosslink), preferred over the height comparison. */
  finality?: string | null;
}

/**
 * The homepage "recent blocks" table, data-only so the public homepage and
 * the private explorer (fed from its signed feed) render the same design.
 *
 * `finalizedHeight` (Crosslink only) adds a finality column: blocks at or
 * below the node's finalized height are final. `null` means unknown;
 * omitting it keeps the standard four columns.
 */
export function RecentBlocksTable({ blocks, footer, finalizedHeight }: {
  blocks: RecentBlockRow[];
  footer?: ReactNode;
  finalizedHeight?: number | null;
}) {
  const showFinality = finalizedHeight !== undefined;
  // With the finality column, size gives way on phones so age stays visible.
  const sizeCell = showFinality ? 'hidden sm:table-cell' : '';
  // Four columns at 375 px need tighter phone padding to fit without scrolling.
  const pad = showFinality ? 'px-2.5 sm:px-5' : 'px-4 sm:px-5';
  return (
    <div className="card p-0 overflow-hidden">
      {/* overflow-x-auto, not overflow-hidden: never silently clip a column, scroll instead */}
      <div className="overflow-x-auto no-scrollbar">
        {/* Live-row animations — DataTable lacks per-row classes; classes mirror its conventions */}
        <table className={`w-full ${showFinality ? 'min-w-[320px] sm:min-w-[420px]' : 'min-w-[420px]'}`}>
          <thead>
            <tr>
              <th className={`${pad} py-3.5 text-left text-caption font-semibold uppercase tracking-wider text-muted border-b border-cipher-border`}>Block</th>
              {showFinality && <th className={`${pad} py-3.5 text-left text-caption font-semibold uppercase tracking-wider text-muted border-b border-cipher-border`}>Finality</th>}
              <th className={`${pad} py-3.5 text-right text-caption font-semibold uppercase tracking-wider text-muted border-b border-cipher-border ${sizeCell}`}>Size</th>
              <th className={`${pad} py-3.5 text-right text-caption font-semibold uppercase tracking-wider text-muted border-b border-cipher-border`}>TXs</th>
              <th className={`${pad} py-3.5 text-right text-caption font-semibold uppercase tracking-wider text-muted border-b border-cipher-border`}>Age</th>
            </tr>
          </thead>
          <tbody>
            {blocks.map((block, i) => (
              <tr
                key={block.height}
                className="group transition-colors duration-100 hover:bg-cipher-hover animate-fade-in-up"
                style={{ animationDelay: `${i * 30}ms` }}
              >
                <td className={`${pad} h-12 border-b border-cipher-border`}>
                  <Link href={`/block/${block.height}`} prefetch={false} className="font-mono text-sm font-medium text-primary group-hover:text-primary transition-colors tabular-nums">
                    #{block.height.toLocaleString()}
                  </Link>
                </td>
                {showFinality && (
                  <td className={`${pad} h-12 border-b border-cipher-border`}>
                    {/* Final if the indexer marked it or it is at or below the node's finalized height. */}
                    {block.finality === 'Finalized' || (typeof finalizedHeight === 'number' && block.height <= finalizedHeight)
                      ? <Badge color="green">Final</Badge>
                      : block.finality || typeof finalizedHeight === 'number'
                        ? <Badge color="muted">Pending</Badge>
                        : <span className="font-mono text-xs text-muted">—</span>}
                  </td>
                )}
                <td className={`${pad} h-12 border-b border-cipher-border text-right ${sizeCell}`}>
                  <span className="font-mono text-xs text-muted whitespace-nowrap tabular-nums">{block.size > 0 ? formatBytesCompact(block.size) : '—'}</span>
                </td>
                <td className={`${pad} h-12 border-b border-cipher-border text-right`}>
                  <span className="font-mono text-sm text-primary tabular-nums">{block.transactions}</span>
                </td>
                <td className={`${pad} h-12 border-b border-cipher-border text-right`}>
                  <RelativeTime timestamp={block.timestamp} className="text-sm text-muted whitespace-nowrap" />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {footer && <div className="px-4 py-3 border-t border-cipher-border flex items-center justify-center text-center">{footer}</div>}
    </div>
  );
}
