'use client';

import { isMainnet } from '@/lib/config';
import { useCallback, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { CartesianGrid, ReferenceArea, ResponsiveContainer, Scatter, ScatterChart, XAxis, YAxis, ZAxis } from 'recharts';
import { ChartTooltip } from '@/components/charts/ChartTooltip';
import { useTheme } from '@/contexts/ThemeContext';
import { categoryColor } from '@/lib/category-colors';
import { getChartColors } from '@/lib/chart-theme';
import { QUALITY_SLUGS } from '@/lib/zcashmining';
import { orphanRate, type OrphanCounts, type PoolRow } from './useMiningPools';
import type { Period } from './periods';

interface Point {
  slug: string; name: string; logoName: string; share: number; score: number; grade: string; partial: boolean;
  orphanRate: number | null; size: number; empty: string | null;
}

const pct = (v: number, d = 1) => `${(v * 100).toFixed(d)}%`;

// Plot geometry, matching the chart props below (margins, Y-axis width, default X-axis height).
const MARGIN = { top: 16, right: 24, bottom: 8, left: 0 };
const Y_AXIS_WIDTH = 36;
const X_AXIS_HEIGHT = 30;
const Y_DOMAIN: [number, number] = [30, 100];
const Z_RANGE: [number, number] = [60, 900];
const Z_DOMAIN: [number, number] = [0, 1.5];
const LABEL_HEIGHT = 17; // rendered 12px glyph box is ~16px
const LABEL_FONT = '12px var(--font-geist-mono), ui-monospace, monospace';
const LABEL_PAD = 3;

let measureCtx: CanvasRenderingContext2D | null = null;
/** Rendered label width; falls back to a generous monospace estimate. */
function labelWidth(text: string): number {
  if (typeof document !== 'undefined') {
    measureCtx ??= document.createElement('canvas').getContext('2d');
    if (measureCtx) {
      const family = getComputedStyle(document.body).getPropertyValue('--font-geist-mono').trim() || 'ui-monospace, monospace';
      measureCtx.font = `12px ${family}`;
      return measureCtx.measureText(text).width + LABEL_PAD * 2;
    }
  }
  return text.length * 7.8 + LABEL_PAD * 2;
}
const GAP = 4;

interface Placement { x: number; y: number; anchor: 'start' | 'middle' | 'end' }
interface Box { x1: number; y1: number; x2: number; y2: number }
const overlaps = (a: Box, b: Box) => a.x1 < b.x2 && b.x1 < a.x2 && a.y1 < b.y2 && b.y1 < a.y2;

const radius = (size: number) => {
  const area = Z_RANGE[0] + (Math.min(Math.max(size, Z_DOMAIN[0]), Z_DOMAIN[1]) - Z_DOMAIN[0]) / (Z_DOMAIN[1] - Z_DOMAIN[0]) * (Z_RANGE[1] - Z_RANGE[0]);
  return Math.sqrt(area / Math.PI);
};

/**
 * Places each label above, right, left, below or diagonal to its bubble, whichever first
 * clears every bubble, every label already placed and the plot edges. Larger
 * pools are placed first so they keep the natural position above; a bubble
 * with no clear spot stays unlabelled rather than overprinting another.
 */
function placeLabels(points: Point[], width: number, height: number, xMax: number): Map<string, Placement> {
  const plot = { left: MARGIN.left + Y_AXIS_WIDTH, top: MARGIN.top, right: width - MARGIN.right, bottom: height - MARGIN.bottom - X_AXIS_HEIGHT };
  const px = (p: Point) => plot.left + (p.share / xMax) * (plot.right - plot.left);
  const py = (p: Point) => plot.top + ((Y_DOMAIN[1] - p.score) / (Y_DOMAIN[1] - Y_DOMAIN[0])) * (plot.bottom - plot.top);
  const bubbles: Box[] = points.map(p => { const r = radius(p.size), x = px(p), y = py(p); return { x1: x - r, y1: y - r, x2: x + r, y2: y + r }; });
  const placed: Box[] = [];
  const out = new Map<string, Placement>();
  for (const p of [...points].sort((a, b) => b.share - a.share)) {
    const x = px(p), y = py(p), r = radius(p.size), w = labelWidth(p.name);
    const candidates: (Placement & { box: Box })[] = [
      { x, y: y - r - GAP, anchor: 'middle', box: { x1: x - w / 2, y1: y - r - GAP - LABEL_HEIGHT, x2: x + w / 2, y2: y - r - GAP } },
      { x: x + r + GAP, y: y + LABEL_HEIGHT / 2 - 2, anchor: 'start', box: { x1: x + r + GAP, y1: y - LABEL_HEIGHT / 2, x2: x + r + GAP + w, y2: y + LABEL_HEIGHT / 2 } },
      { x: x - r - GAP, y: y + LABEL_HEIGHT / 2 - 2, anchor: 'end', box: { x1: x - r - GAP - w, y1: y - LABEL_HEIGHT / 2, x2: x - r - GAP, y2: y + LABEL_HEIGHT / 2 } },
      { x, y: y + r + GAP + LABEL_HEIGHT - 2, anchor: 'middle', box: { x1: x - w / 2, y1: y + r + GAP, x2: x + w / 2, y2: y + r + GAP + LABEL_HEIGHT } },
      // Diagonals, for crowded corners of the chart.
      ...([[1, -1], [1, 1], [-1, -1], [-1, 1]] as const).map(([dx, dy]) => {
        const ox = x + dx * (r * 0.7 + GAP), oy = y + dy * (r * 0.7 + GAP);
        const x1 = dx > 0 ? ox : ox - w, y1 = dy < 0 ? oy - LABEL_HEIGHT : oy;
        return { x: ox, y: y1 + LABEL_HEIGHT - 4, anchor: (dx > 0 ? 'start' : 'end') as Placement['anchor'], box: { x1, y1, x2: x1 + w, y2: y1 + LABEL_HEIGHT } };
      }),
    ];
    // Centred labels slide sideways to stay inside the plot rather than being dropped.
    for (const c of candidates) {
      if (c.anchor !== 'middle') continue;
      const shift = Math.max(plot.left + 2 - c.box.x1, 0) + Math.min(width - 2 - c.box.x2, 0);
      c.x += shift; c.box.x1 += shift; c.box.x2 += shift;
    }
    const inside = (b: Box) => b.x1 >= plot.left + 2 && b.x2 <= width - 2 && b.y1 >= 0 && b.y2 <= plot.bottom;
    const free = (b: Box) => inside(b) && !placed.some(o => overlaps(o, b)) && !bubbles.some(o => overlaps(o, b));
    // No clear spot (narrow screens): leave the bubble unlabelled; its tooltip still names it.
    const pick = candidates.find(c => free(c.box));
    if (!pick) continue;
    placed.push(pick.box);
    out.set(p.slug, { x: pick.x, y: pick.y, anchor: pick.anchor });
  }
  return out;
}

/** One bubble per rated pool: our block share (x) against its quality score (y); bubble size is our 30-day orphan rate. */
export function PoolLandscapeChart({ rows, period }: { rows: PoolRow[]; period: Period }) {
  const { theme } = useTheme();
  const colors = getChartColors(theme);
  const router = useRouter();

  const points = useMemo<Point[]>(() => {
    const bySlug = new Map<string, PoolRow[]>();
    for (const r of rows) if (r.slug && r.quality && r.production) bySlug.set(r.slug, [...(bySlug.get(r.slug) ?? []), r]);
    return [...bySlug.entries()].map(([slug, group]) => {
      const q = group[0].quality!;
      const orphan = group.reduce<OrphanCounts | null>((acc, r) => r.orphan
        ? { race: (acc?.race ?? 0) + r.orphan.race, late: (acc?.late ?? 0) + r.orphan.late, canonical: (acc?.canonical ?? 0) + r.orphan.canonical }
        : acc, null);
      const rate = orphanRate(orphan);
      return {
        slug, name: q.name, logoName: QUALITY_SLUGS[slug]?.registry[0] ?? q.name,
        share: group.reduce((s, r) => s + (r.production?.share ?? 0), 0) * 100,
        score: q.score, grade: q.grade, partial: q.partial, orphanRate: rate,
        size: rate == null ? 0.4 : Math.max(rate * 100, 0.15),
        empty: q.highlights.find(h => h.check === 'Empty blocks')?.value ?? null,
      };
    });
  }, [rows]);

  const [size, setSize] = useState<{ width: number; height: number } | null>(null);
  // Callback ref: the plot div mounts only once data arrives, so measure it whenever it appears.
  const observerRef = useRef<ResizeObserver | null>(null);
  const boxRef = useCallback((el: HTMLDivElement | null) => {
    observerRef.current?.disconnect();
    observerRef.current = null;
    if (!el) return;
    const observer = new ResizeObserver(([entry]) => setSize({ width: entry.contentRect.width, height: entry.contentRect.height }));
    observer.observe(el);
    observerRef.current = observer;
  }, []);

  const maxShare = points.length ? Math.max(...points.map(p => p.share)) : 0;
  const xMax = Math.ceil(maxShare / 5) * 5 + 2;
  const labels = useMemo(() => (size ? placeLabels(points, size.width, size.height, xMax) : new Map<string, Placement>()), [points, size, xMax]);

  if (points.length < 2) return null;

  return (
    <figure className="mb-6">
      <div ref={boxRef} className="h-72 sm:h-80" role="img"
        aria-label={`Mining pools by block share over ${period} and zcashmining.net quality score. ${points.map(p => `${p.name}: ${p.share.toFixed(1)}% share, score ${p.score.toFixed(0)}`).join('; ')}.`}>
        <ResponsiveContainer initialDimension={{ width: 600, height: 300 }} width="100%" height="100%">
          <ScatterChart margin={MARGIN}>
            <CartesianGrid stroke={colors.gridStroke} />
            <ReferenceArea y1={85} y2={100} fill={colors.shielding} fillOpacity={0.05} ifOverflow="hidden" />
            <XAxis type="number" dataKey="share" name="Share" unit="%" domain={[0, xMax]}
              tick={{ fill: colors.axis, fontSize: 12 }} tickLine={false} axisLine={false}
              label={{ value: `Share of blocks, ${period}`, position: 'insideBottomRight', offset: -2, fill: colors.axis, fontSize: 12 }} />
            <YAxis type="number" dataKey="score" name="Score" domain={Y_DOMAIN} ticks={[40, 55, 70, 85, 100]}
              tick={{ fill: colors.axis, fontSize: 12 }} tickLine={false} axisLine={false} width={Y_AXIS_WIDTH} />
            <ZAxis type="number" dataKey="size" range={Z_RANGE} domain={Z_DOMAIN} />
            <ChartTooltip cursor={false} content={({ active, payload }) => {
              const p = active ? payload?.[0]?.payload as Point | undefined : undefined;
              if (!p) return null;
              return (
                <div className="rounded-lg border border-cipher-border bg-cipher-surface px-3 py-2 text-xs font-mono shadow-lg">
                  <p className="text-primary font-semibold mb-1">{p.name}</p>
                  <p className="text-secondary">Score {p.score.toFixed(0)} · grade {p.grade}{p.partial ? ' (partial)' : ''}</p>
                  <p className="text-secondary">Share {p.share.toFixed(1)}% · {period}</p>
                  <p className="text-secondary">Orphans 30d {p.orphanRate == null ? '—' : pct(p.orphanRate, 2)}</p>
                  {p.empty && <p className="text-secondary">Empty blocks {p.empty}</p>}
                  {isMainnet && <p className="text-muted mt-1">Click to open the pool page</p>}
                </div>
              );
            }} />
            <Scatter data={points} isAnimationActive={false} cursor={isMainnet ? 'pointer' : 'default'}
              onClick={(d: unknown) => { const slug = (d as { payload?: Point })?.payload?.slug ?? (d as Point)?.slug; if (isMainnet && slug) router.push(`/mining/pool/${slug}`); }}
              shape={(props: unknown) => {
                const { cx, cy, payload, size } = props as { cx: number; cy: number; payload: Point; size: number };
                const r = Math.sqrt(size / Math.PI);
                const color = categoryColor(payload.logoName, theme);
                const circle = payload.orphanRate == null
                  ? <circle cx={cx} cy={cy} r={r} fill="none" stroke={color} strokeWidth={1.5} strokeDasharray="3 2" />
                  : <circle cx={cx} cy={cy} r={r} fill={color} fillOpacity={0.55} stroke={color} strokeWidth={1.5} />;
                const at = labels.get(payload.slug);
                return (
                  <g>
                    {circle}
                    {at && <text x={at.x} y={at.y} textAnchor={at.anchor} fill={colors.tooltipText} fontSize={12}
                      style={{ font: LABEL_FONT }} pointerEvents="none">{payload.name}</text>}
                  </g>
                );
              }} />
          </ScatterChart>
        </ResponsiveContainer>
      </div>
      <figcaption className="mt-2 text-caption text-muted">
        Higher is a better-run pool; further right finds more blocks. Bubble size is our 30-day orphan rate (dashed: no data). Shaded band: grade A.
      </figcaption>
    </figure>
  );
}
