'use client';

import { useEffect, useRef, useState } from 'react';

export interface LatticeSegment {
  label: string;
  value: string;
  shareText: string;
  share: number | null;
  hollow?: boolean;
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
  segments: [LatticeSegment, LatticeSegment];
  color: string;
  /** Approximate ZEC per cell, e.g. "60.7K". */
  cellValue: string;
  label: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(false);
  const [active, setActive] = useState<0 | 1 | null>(null);
  const filled = segments[0].share === null ? 0 : Math.round(segments[0].share * TOTAL);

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
          const group: 0 | 1 = i < filled ? 0 : 1;
          const on = group === 0;
          const dimmed = active !== null && active !== group;
          const lit = active === group;
          return (
            <rect key={i} x={col * 12 + 1.5} y={row * 12 + 1.5} width="9" height="9" rx="2"
              onMouseEnter={() => setActive(group)} onClick={() => setActive(active === group ? null : group)}
              fill={color}
              fillOpacity={!visible ? 0 : on ? (dimmed ? 0.25 : 0.9) : (lit ? 0.25 : 0)}
              stroke={color} strokeOpacity={on ? 0 : dimmed ? 0.15 : lit ? 0.9 : 0.35} strokeWidth="1"
              style={{
                transition: 'all 350ms ease',
                transitionDelay: visible && active === null ? `${col * 28}ms` : '0ms',
              }} />
          );
        })}
      </svg>

      <p className="mt-3 h-5 text-caption text-muted font-mono tabular-nums" aria-live="polite">
        {current
          ? <><span style={{ color }}>{current.label}</span>: {current.value} ZEC · {current.shareText}</>
          : <>Each cell ≈ {cellValue} ZEC · hover to explore</>}
      </p>

      <dl className="mt-3 grid grid-cols-2 gap-4">
        {segments.map((segment, index) => (
          <button key={segment.label} type="button"
            className={`text-left rounded-lg -m-2 p-2 transition-colors ${active === index ? 'bg-cipher-hover' : ''}`}
            onMouseEnter={() => setActive(index as 0 | 1)} onFocus={() => setActive(index as 0 | 1)} onBlur={() => setActive(null)}
            onClick={() => setActive(active === index ? null : index as 0 | 1)}>
            <dt className="flex items-center gap-1.5 type-label text-muted uppercase">
              <span className="w-2.5 h-2.5 rounded-[3px]"
                style={segment.hollow ? { boxShadow: `inset 0 0 0 1px ${color}`, opacity: 0.6 } : { background: color }} />
              {segment.label}
            </dt>
            <dd className="mt-1 font-mono text-primary tabular-nums text-lg">
              {segment.value} <span className="text-muted text-sm">ZEC</span>
              <span className="ml-2 text-sm" style={{ color }}>{segment.shareText}</span>
            </dd>
          </button>
        ))}
      </dl>
    </div>
  );
}
