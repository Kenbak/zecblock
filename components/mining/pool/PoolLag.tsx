export interface LagSummary { observed: number; medianSeconds: number | null; p90Seconds: number | null }
export interface PoolLagData { period: string; network: LagSummary; pools: ({ name: string } & LagSummary)[]; minSample: number }

function Bar({ value, max, strong }: { value: number | null; max: number; strong?: boolean }) {
  return (
    <div className="flex-1 h-2 rounded-sm bg-glass-3" aria-hidden="true">
      {value !== null && <div className={`h-full rounded-sm ${strong ? 'bg-cipher-gold' : 'bg-muted/50'}`} style={{ width: `${Math.max(0, Math.min(1, value / max)) * 100}%` }} />}
    </div>
  );
}

/**
 * Header time to first seen for this pool's labels against the whole network:
 * paired bars for the median and the 90th percentile on one scale.
 */
export function PoolLag({ data, names }: { data: PoolLagData | null; names: string[] }) {
  if (names.length === 0) return <p className="text-sm text-muted">Not attributed separately in ZecBlock&apos;s block data.</p>;
  if (!data) return <p className="text-sm text-muted">Header-time gaps are unavailable right now.</p>;
  const rows = names.map(n => data.pools.find(p => p.name === n) ?? { name: n, observed: 0, medianSeconds: null, p90Seconds: null });
  const max = Math.max(1, ...[data.network, ...rows].flatMap(r => [r.medianSeconds ?? 0, r.p90Seconds ?? 0]));
  const s = (v: number | null) => (v === null ? '—' : `${v.toFixed(1)} s`);
  const groups = [{ label: 'Network', row: data.network, strong: false }, ...rows.map(r => ({ label: names.length > 1 ? r.name : 'This pool', row: r, strong: true }))];
  return (
    <div>
      {(['medianSeconds', 'p90Seconds'] as const).map(metric => (
        <div key={metric} className="mb-3 last:mb-0">
          <p className="text-caption font-mono text-muted uppercase tracking-widest mb-1.5">{metric === 'medianSeconds' ? 'Median' : '90th percentile'}</p>
          <ul className="space-y-1.5">
            {groups.map(g => (
              <li key={g.label} className="flex items-center gap-3 text-sm">
                <span className="w-24 shrink-0 truncate text-secondary">{g.label}</span>
                <Bar value={g.row[metric]} max={max} strong={g.strong} />
                <span className="w-14 shrink-0 text-right font-mono text-xs tabular-nums text-primary">{s(g.row[metric])}</span>
              </li>
            ))}
          </ul>
        </div>
      ))}
      {rows.some(r => r.medianSeconds === null) && (
        <p className="text-caption text-muted mt-2">— means fewer than {data.minSample} observed blocks in the window.</p>
      )}
    </div>
  );
}
