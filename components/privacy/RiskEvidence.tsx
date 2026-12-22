import type { ReactNode } from 'react';

export const riskButtonClass = 'rounded-md border border-cipher-border px-3 py-2 text-xs text-secondary hover:bg-cipher-hover hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cipher-gold disabled:opacity-50';

/** The observations behind a result, in words a reader can check on chain. */
export function Evidence({ rows, children }: { rows: { label: string; value: string }[]; children?: ReactNode }) {
  return <details className="group border-t border-cipher-border mt-4">
    <summary className="cursor-pointer rounded-md px-3 py-2 -mx-3 text-xs text-secondary hover:bg-cipher-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cipher-gold">Why this was flagged</summary>
    <div className="pt-3 pb-4 space-y-4">
      <dl className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-x-6 gap-y-4">
        {rows.map(row => <div key={row.label}><dt className="text-xs text-muted">{row.label}</dt><dd className="mt-1 text-sm text-primary">{row.value}</dd></div>)}
      </dl>
      {children}
    </div>
  </details>;
}

export function RiskResultsSkeleton() {
  return <div className="space-y-4" role="status" aria-label="Loading privacy observations">
    {[0, 1, 2].map(i => <div key={i} className="rounded-xl border border-cipher-border p-4 sm:p-5 motion-safe:animate-pulse" aria-hidden="true">
      <div className="flex justify-between gap-4 mb-4"><div className="skeleton-bg rounded h-5 w-40" /><div className="skeleton-bg rounded h-5 w-28" /></div>
      <div className="grid grid-cols-2 gap-8"><div className="skeleton-bg rounded h-16" /><div className="skeleton-bg rounded h-16" /></div>
      <div className="mt-5 border-t border-cipher-border pt-4"><div className="skeleton-bg rounded h-4 w-48" /></div>
    </div>)}
  </div>;
}
