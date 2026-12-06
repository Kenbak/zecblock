'use client';

import { useEffect, useRef, useState } from 'react';
import { CURRENCY } from '@/lib/config';

export interface LatticeSegment {
  label: string;
  value: string;
  shareText: string;
  share: number | null;
  hollow?: boolean;
  /** Overrides the lattice color for this segment's cells and legend. */
  color?: string;
}

const COLS = 25;
const ROWS = 8;
const TOTAL = COLS * ROWS;

/**
 * A lattice of 200 hash cells (0.5% each), echoing the hero's hash tree.
 * Cells fill column by column when the grid scrolls into view. Hovering or
 * tapping a cell or legend item highlights its group and shows its amount.
 */
export function Lattice({ segments, color, cellValue, label }: {
  /** Filled segments in order, then at most one hollow remainder. */
  segments: LatticeSegment[];
  color: string;
  /** Approximate ZEC per cell, e.g. "60.7K". */
  cellValue: string;
  label: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(false);
  const [active, setActive] = useState<number | null>(null);
  // Cell ranges for filled segments, in order. A non-zero share keeps at least
  // one cell so a small segment (e.g. early post-quantum ZEC) stays visible.
  const hollowIndex = segments.findIndex(segment => segment.hollow);
  const ends: number[] = [];
  let used = 0;
  segments.forEach((segment, index) => {
    if (index === hollowIndex) { ends.push(used); return; }
    const cells = segment.share === null || segment.share <= 0 ? 0 : Math.max(1, Math.round(segment.share * TOTAL));
    used = Math.min(TOTAL, used + cells);
    ends.push(used);
  });
  const groupOf = (i: number) => {
    const index = segments.findIndex((_, s) => s !== hollowIndex && i < ends[s]);
    return index === -1 ? (hollowIndex === -1 ? segments.length - 1 : hollowIndex) : index;
  };
  const colorOf = (index: number) => segments[index]?.color ?? color;

  useEffect(() => {
    const node = ref.current;
    if (!node) return;
    if (typeof IntersectionObserver === 'undefined' || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
      setVisible(true);
      return;
    }
    const observer = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting)) { setVisible(true); observer.disconnect(); }
    }, { threshold: 0.3 });
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  const current = active === null ? null : segments[active];

  return (
    <div ref={ref} onMouseLeave={() => setActive(null)}>
      <svg viewBox={`0 0 ${COLS * 12} ${ROWS * 12}`} className="w-full h-auto cursor-pointer" role="img" aria-label={label}>
        {Array.from({ length: TOTAL }, (_, i) => {
          const col = Math.floor(i / ROWS), row = i % ROWS;
          const group = groupOf(i);
          const on = group !== hollowIndex;
          const cellColor = colorOf(group);
          const dimmed = active !== null && active !== group;
          const lit = active === group;
          return (
            <rect key={i} x={col * 12 + 1.5} y={row * 12 + 1.5} width="9" height="9" rx="2"
              onMouseEnter={() => setActive(group)} onClick={() => setActive(active === group ? null : group)}
              fill={cellColor}
              fillOpacity={!visible ? 0 : on ? (dimmed ? 0.25 : 0.9) : (lit ? 0.25 : 0)}
              stroke={cellColor} strokeOpacity={on ? 0 : dimmed ? 0.15 : lit ? 0.9 : 0.35} strokeWidth="1"
              style={{
                transition: 'all 350ms ease',
                transitionDelay: visible && active === null ? `${col * 28}ms` : '0ms',
              }} />
          );
        })}
      </svg>

      <p className="mt-3 h-5 text-caption text-muted font-mono tabular-nums" aria-live="polite">
        {current
          ? <><span style={{ color: colorOf(active as number) }}>{current.label}</span>: {current.value} {CURRENCY} · {current.shareText}</>
          : <>Each cell ≈ {cellValue} {CURRENCY} · hover to explore</>}
      </p>

      <dl className={`mt-3 grid gap-4 ${segments.length > 2 ? 'grid-cols-2 sm:grid-cols-3' : 'grid-cols-2'}`}>
        {segments.map((segment, index) => (
          <button key={segment.label} type="button"
            className={`text-left rounded-lg -m-2 p-2 transition-colors ${active === index ? 'bg-cipher-hover' : ''}`}
            onMouseEnter={() => setActive(index)} onFocus={() => setActive(index)} onBlur={() => setActive(null)}
            onClick={() => setActive(active === index ? null : index)}>
            <dt className="flex items-center gap-1.5 type-label text-muted uppercase">
              <span className="w-2.5 h-2.5 rounded-[3px]"
                style={segment.hollow ? { boxShadow: `inset 0 0 0 1px ${colorOf(index)}`, opacity: 0.6 } : { background: colorOf(index) }} />
              {segment.label}
            </dt>
            <dd className="mt-1 font-mono text-primary tabular-nums text-lg">
              {segment.value} <span className="text-muted text-sm">{CURRENCY}</span>
              <span className="ml-2 text-sm" style={{ color: colorOf(index) }}>{segment.shareText}</span>
            </dd>
          </button>
        ))}
      </dl>
    </div>
  );
}
