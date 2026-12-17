import type { Measured } from './pool-metrics';

export interface RangeTrack {
  key: string;
  label: string;
  unit: string;
  source: string;
  /** This pool's value, or a reason it has none. */
  self: Measured;
  /** Numeric values of every pool with one (this pool included). */
  values: number[];
  /** Why there is no comparison at all (source down). */
  unavailable?: string;
  format: (v: number) => string;
}

/**
 * One horizontal track per metric: the span between the lowest and highest
 * pool, a median tick and this pool's dot. Lower is better on every track.
 */
export function RangeTracks({ tracks, median }: { tracks: RangeTrack[]; median: (v: number[]) => number | null }) {
  return (
    <ul className="space-y-6">
      {tracks.map(t => {
        const min = t.values.length ? Math.min(...t.values) : null;
        const max = t.values.length ? Math.max(...t.values) : null;
        const mid = median(t.values);
        const span = min !== null && max !== null && max > min ? max - min : null;
        const pos = (v: number) => (span === null ? 50 : ((v - min!) / span) * 100);
        const selfValue = t.self.value;
        return (
          <li key={t.key}>
            <div className="flex items-baseline justify-between gap-3 mb-2">
              <span className="text-sm text-secondary">{t.label} <span className="text-caption text-muted">· {t.source}</span></span>
              <span className="font-mono text-sm tabular-nums text-primary text-right">
                {t.self.value !== null ? t.self.label : <span className="text-muted">— <span className="text-caption">{t.self.reason}</span></span>}
              </span>
            </div>
            {t.unavailable || min === null || max === null ? (
              <div className="h-6 flex items-center text-caption text-muted">{t.unavailable ?? 'No pool has a measured value'}</div>
            ) : (
              <>
                <div className="relative h-6 mx-1.5" role="img"
                  aria-label={`${t.label}: lowest ${t.format(min)}, median ${mid === null ? 'unknown' : t.format(mid)}, highest ${t.format(max)} across ${t.values.length} pools${selfValue !== null ? `; this pool ${t.format(selfValue)}` : ''}.`}>
                  <div className="absolute inset-x-0 top-1/2 -translate-y-1/2 h-1.5 rounded-full bg-glass-3 border border-cipher-border/60" />
                  {t.values.map((v, i) => (
                    <span key={i} className="absolute top-1/2 -translate-y-1/2 -translate-x-1/2 w-1.5 h-1.5 rounded-full bg-muted/50" style={{ left: `${pos(v)}%` }} />
                  ))}
                  {mid !== null && <span className="absolute top-0.5 bottom-0.5 w-px -translate-x-1/2 bg-secondary" style={{ left: `${pos(mid)}%` }} />}
                  {selfValue !== null && (
                    <span className="absolute top-1/2 -translate-y-1/2 -translate-x-1/2 w-3.5 h-3.5 rounded-full bg-cipher-gold ring-2 ring-cipher-bg" style={{ left: `${pos(selfValue)}%` }} />
                  )}
                </div>
                <div className="flex justify-between text-caption font-mono tabular-nums text-muted mt-1" aria-hidden="true">
                  <span>{t.format(min)}</span>
                  {mid !== null && <span>median {t.format(mid)}</span>}
                  <span>{t.format(max)}</span>
                </div>
              </>
            )}
          </li>
        );
      })}
    </ul>
  );
}
