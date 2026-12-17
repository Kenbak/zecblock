import { Badge } from '@/components/ui/Badge';
import type { QualityCheckDetail } from '@/lib/zcashmining';

const VERDICT_COLOR = { good: 'green', fair: 'amber', poor: 'danger' } as const;

/** The source's checks as compact tiles; evidence opens in native <details> so it is in server HTML. */
export function CheckTiles({ checks }: { checks: QualityCheckDetail[] }) {
  return (
    <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
      {checks.map(c => {
        const fraction = c.points === null ? null : Math.max(0, Math.min(1, c.points / c.max));
        const verdict = c.verdict.toLowerCase() as keyof typeof VERDICT_COLOR;
        return (
          <li key={c.check} className="rounded-xl border border-cipher-border/70 p-3.5 flex flex-col gap-2">
            <div className="flex items-start justify-between gap-2">
              <span className="text-sm text-primary leading-snug">{c.name}</span>
              <Badge color={c.points === null ? 'muted' : VERDICT_COLOR[verdict] ?? 'muted'} variant="subtle">
                {c.points === null ? 'Not measured' : c.verdict || 'No verdict'}
              </Badge>
            </div>
            <div className="flex items-center gap-3">
              <div className="flex-1 h-1.5 bg-glass-3 rounded-full overflow-hidden" aria-hidden="true">
                {fraction !== null && <div className="h-full rounded-full bg-cipher-gold" style={{ width: `${fraction * 100}%` }} />}
              </div>
              <span className="font-mono text-xs tabular-nums text-secondary shrink-0">
                {c.points === null ? '—' : c.points.toFixed(1)}<span className="text-muted"> / {c.max}</span>
              </span>
            </div>
            {c.evidence && (
              <details className="text-caption text-muted">
                <summary className="cursor-pointer select-none text-secondary hover:text-primary">Evidence</summary>
                <p className="mt-1.5">{c.evidence}</p>
              </details>
            )}
          </li>
        );
      })}
    </ul>
  );
}
