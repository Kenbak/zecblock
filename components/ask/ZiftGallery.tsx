'use client';

import { useEffect, useState } from 'react';
import { starters } from '@/lib/ask/contract';
import { fetchEvidence, summarizeEvidence, type Evidence } from '@/lib/ask/evidence';
import { formatChain } from '@/lib/ask/data';
import styles from '@/app/ask/ask.module.css';

type Starter = (typeof starters)[number];
// Curated starting points. Each opens a checked analysis of the public API
// data behind ZecBlock's own pages: no AI request, no verification, no SQL run.
const GALLERY = [
  { id: 'balances', label: 'Shielded supply', series: 'sum' },
  { id: 'ironwood-balance', label: 'Ironwood pool', series: 'ironwood' },
  { id: 'migration-share', label: 'Orchard → Ironwood migration', series: 'first' },
  { id: 'flows', label: 'Shielding vs deshielding', series: 'pair' },
  { id: 'swap-volume', label: 'Cross-chain swap volume', series: 'sum' },
  { id: 'chain-inflows', label: 'Top chains swapping into ZEC', series: 'rank' },
] as const;
type Item = (typeof GALLERY)[number] & { starter: Starter };
export const items: Item[] = GALLERY.map(item => ({ ...item, starter: starters.find(s => s.id === item.id)! })).filter(item => item.starter);

// Stored units: ZEC in zatoshis, USD in cents, % in basis points.
function scaled(value: string | null, unit: Evidence['unit']) {
  if (value === null) return null;
  const n = Number(value);
  return unit === 'ZEC' ? n / 1e8 : unit === 'USD' || unit === '%' ? n / 100 : n;
}
const compact = new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 2 });
function headline(value: number | null, unit: Evidence['unit']) {
  if (value === null) return '—';
  if (unit === '%') return `${value.toFixed(1)}%`;
  if (unit === 'USD') return `$${compact.format(value)}`;
  return `${compact.format(value)}${unit === 'ZEC' ? ' ZEC' : ''}`;
}

type Card = { value: string; caption: string; lines: number[][]; bars?: { label: string; value: number }[] };
export function cardFor(item: Item, evidence: Evidence): Card | null {
  const spec = item.starter.spec as Parameters<typeof summarizeEvidence>[1];
  const summary = summarizeEvidence(evidence, spec);
  const unit = evidence.unit;
  if (item.series === 'rank') {
    // Chain rankings carry one point per chain (point.date is the chain id).
    const key = evidence.series[0]?.key;
    const bars = summary.points.map(point => ({ label: formatChain(point.date), value: key ? scaled(point.values[key] ?? null, unit) ?? 0 : 0 })).filter(bar => bar.value > 0).sort((a, b) => b.value - a.value).slice(0, 4);
    if (!bars.length) return null;
    return { value: bars[0].label, caption: `led with ${headline(bars[0].value, unit)} · 30 days`, lines: [], bars };
  }
  const keys = evidence.series.map(series => series.key);
  const pick = (point: (typeof summary.points)[number], key: string) => scaled(point.values[key] ?? null, unit) ?? 0;
  const sum = (point: (typeof summary.points)[number]) => keys.reduce((total, key) => total + pick(point, key), 0);
  const series = item.series === 'pair' ? keys.slice(0, 2) : [item.series === 'sum' ? '' : item.series === 'first' ? keys[0] : item.series];
  const lines = series.map(key => summary.points.map(point => key ? pick(point, key) : sum(point)));
  if (!lines[0]?.length) return null;
  const balance = ['balances', 'migration_share'].includes(item.starter.spec.metric);
  const days = item.starter.spec.period.replace('d', ' days');
  if (balance) {
    const last = lines[0].at(-1)!, first = lines[0][0];
    const change = last - first;
    const sign = change > 0 ? '+' : change < 0 ? '−' : '';
    const delta = unit === '%' ? `${sign}${Math.abs(change).toFixed(1)} pts` : `${sign}${headline(Math.abs(change), unit)}`;
    return { value: headline(last, unit), caption: `${delta} over ${days}`, lines };
  }
  const total = lines.map(line => line.reduce((a, b) => a + b, 0));
  if (item.series === 'pair') return { value: headline(total[0], unit), caption: `${evidence.series[0].label.toLowerCase()} vs ${headline(total[1] ?? 0, unit)} ${evidence.series[1]?.label.toLowerCase() || ''} · ${days}`, lines };
  return { value: headline(total[0], unit), caption: `total over ${days}`, lines };
}

function Sparkline({ lines }: { lines: number[][] }) {
  const all = lines.flat();
  const min = Math.min(...all), max = Math.max(...all), span = max - min || 1;
  const width = 240, height = 56;
  const path = (line: number[]) => line.map((v, i) => `${i ? 'L' : 'M'}${((i / Math.max(line.length - 1, 1)) * width).toFixed(1)},${(height - 4 - ((v - min) / span) * (height - 8)).toFixed(1)}`).join('');
  return <svg viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="none" className={styles.galleryChart} aria-hidden="true">
    {lines.length === 1 ? <path d={`${path(lines[0])}L${width},${height}L0,${height}Z`} className={styles.galleryArea} /> : null}
    {lines.map((line, i) => <path key={i} d={path(line)} className={i ? styles.galleryLineAlt : styles.galleryLine} vectorEffect="non-scaling-stroke" />)}
  </svg>;
}

function Bars({ bars }: { bars: NonNullable<Card['bars']> }) {
  const max = bars[0]?.value || 1;
  return <div className={styles.galleryBars} aria-hidden="true">{bars.map(bar => <div key={bar.label}><span>{bar.label}</span><i style={{ width: `${Math.max(4, (bar.value / max) * 100)}%` }} /></div>)}</div>;
}

export function ZiftGallery({ onOpen, disabled }: { onOpen: (starter: Starter) => void; disabled: boolean }) {
  const [cards, setCards] = useState<Record<string, Card | null>>({});
  useEffect(() => {
    const controller = new AbortController();
    for (const item of items) {
      const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(15000)]);
      fetchEvidence(item.starter.spec as Parameters<typeof fetchEvidence>[0], signal)
        .then(evidence => { if (!controller.signal.aborted) setCards(all => ({ ...all, [item.id]: cardFor(item, evidence) })); })
        .catch(() => { if (!controller.signal.aborted) setCards(all => ({ ...all, [item.id]: null })); });
    }
    return () => controller.abort();
  }, []);
  return <section className={styles.gallery} aria-labelledby="zift-gallery-title">
    <h2 id="zift-gallery-title" className={styles.galleryTitle}>Start from a live analysis</h2>
    <div className={styles.galleryGrid}>{items.map(item => {
      const card = cards[item.id];
      const loading = card === undefined;
      return <button key={item.id} type="button" className={styles.galleryCard} disabled={disabled} onClick={() => onOpen(item.starter)} aria-describedby={`gallery-${item.id}`}>
        <span className={styles.galleryLabel}>{item.label}</span>
        {card === null ? <span id={`gallery-${item.id}`} className={styles.galleryFallback}>{item.starter.detail}</span> : <>
          <span className={styles.galleryValue} aria-busy={loading}>{loading ? <span className={styles.gallerySkeleton} /> : card.value}</span>
          <span id={`gallery-${item.id}`} className={styles.galleryCaption}>{loading ? ' ' : card.caption}</span>
        </>}
        <span className={styles.galleryVisual}>{card?.bars ? <Bars bars={card.bars} /> : card ? <Sparkline lines={card.lines} /> : card === null ? <span className={styles.galleryOpen}>Open analysis →</span> : null}</span>
      </button>;
    })}</div>
  </section>;
}
