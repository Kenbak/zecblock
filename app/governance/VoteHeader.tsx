import type { ReactNode } from 'react';

/**
 * The one header every vote page uses: status, date and a single action on
 * top, then up to four headline numbers in equal tiles (2×2 on phones).
 * Server-safe (no hooks).
 */
export type VoteMetric = { label: string; value: ReactNode; note?: ReactNode; accent?: 'gold' | 'green' };

/** The single status pill: gold while there is something to see or do, neutral otherwise. */
export function StatusBadge({ label, muted = false }: { label: string; muted?: boolean }) {
  return <span className={`inline-flex shrink-0 rounded-md border px-2 py-1 font-mono text-caption uppercase tracking-wider ${muted ? 'border-cipher-border text-secondary' : 'border-brand-gold/30 bg-brand-gold/5 text-brand-gold'}`}>{label}</span>;
}

const ACCENT = { gold: 'text-brand-gold', green: 'text-cipher-green' } as const;

export function VoteHeader({ status, when, action, notice, metrics }: {
  status: ReactNode;
  /** e.g. "Closed 14 Sept 2026, 19:00 UTC" */
  when?: ReactNode;
  action?: ReactNode;
  /** One short state sentence, only when the state needs explaining. */
  notice?: ReactNode;
  metrics: VoteMetric[];
}) {
  return <section aria-label="Vote summary" className="overflow-hidden rounded-xl border border-cipher-border bg-cipher-card">
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3 text-xs text-secondary sm:px-5">
      {status}
      {when && <span>{when}</span>}
      {action && <span className="ml-auto text-brand-gold">{action}</span>}
    </div>
    {notice && <p className="border-t border-cipher-border-subtle px-4 py-2.5 text-sm text-secondary sm:px-5">{notice}</p>}
    {metrics.length > 0 && <dl className="grid grid-cols-2 border-t border-cipher-border-subtle lg:grid-cols-4">
      {metrics.map((m, i) => <div key={m.label} className={`min-w-0 border-cipher-border-subtle px-4 py-3.5 sm:px-5 ${i % 2 === 1 ? 'border-l' : i > 0 ? 'lg:border-l' : ''} ${i >= 2 ? 'border-t lg:border-t-0' : ''}`}>
        <dt className="type-label uppercase text-muted">{m.label}</dt>
        <dd className={`type-metric type-metric-compact mt-1 truncate ${m.accent ? ACCENT[m.accent] : 'text-primary'}`}>{m.value}</dd>
        {m.note && <dd className="mt-0.5 text-caption text-muted">{m.note}</dd>}
      </div>)}
    </dl>}
  </section>;
}

/** 2,403,537 → "2.40M", 218,145 → "218K"; small amounts stay exact. */
export function compactZec(zec: number): string {
  if (zec >= 1_000_000) return `${(zec / 1_000_000).toFixed(2)}M`;
  if (zec >= 10_000) return `${Math.round(zec / 1000).toLocaleString('en-US')}K`;
  return zec.toLocaleString('en-US', { maximumFractionDigits: 0 });
}

/** "2d 4h", "4h 12m", "12m"; empty once the deadline has passed. */
export function timeLeft(untilMs: number, nowMs: number): string {
  const minutes = Math.floor((untilMs - nowMs) / 60_000);
  if (minutes <= 0) return '';
  const d = Math.floor(minutes / 1440), h = Math.floor((minutes % 1440) / 60), m = minutes % 60;
  return d > 0 ? `${d}d ${h}h` : h > 0 ? `${h}h ${m}m` : `${m}m`;
}

/** Section heading shared by every results block: mono label left, legend or note right. */
export function ResultsHeading({ id, children, aside }: { id?: string; children: ReactNode; aside?: ReactNode }) {
  return <div className="mb-3 flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
    <h2 id={id} className="font-mono text-xs uppercase tracking-wider text-muted">{children}</h2>
    {aside}
  </div>;
}
