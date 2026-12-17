import { RadialGauge } from '@/components/ui/RadialGauge';
import type { GroupScore } from './pool-metrics';

const HATCH = { backgroundImage: 'repeating-linear-gradient(135deg, currentColor 0 1px, transparent 1px 5px)' } as const;

function fmt(n: number) {
  return Number.isInteger(n) ? String(n) : n.toFixed(1);
}

/**
 * Score ring plus the 13 checks grouped into four bars. Each bar's length is its
 * share of the 100 available points; gold is earned, the track is lost, and
 * hatching marks points the source did not measure (a gap, never a zero).
 */
export function ScoreComposition({ score, groups }: { score: number | null; groups: GroupScore[] }) {
  const total = groups.reduce((s, g) => s + g.max, 0) || 100;
  const anyUnmeasured = groups.some(g => g.unmeasuredMax > 0);
  return (
    <div className="grid gap-6 sm:grid-cols-[auto_1fr] items-center">
      <div className="flex flex-col items-center gap-1">
        {score === null
          ? <div className="w-[120px] h-[120px] rounded-full border border-dashed border-cipher-border flex items-center justify-center text-caption text-muted text-center px-3">Score unavailable</div>
          : <RadialGauge value={score} size={120} strokeWidth={10} label="of 100" />}
      </div>
      {groups.length === 0 ? (
        <p className="text-sm text-muted">The check breakdown is unavailable right now.</p>
      ) : (
        <div>
          <ul className="space-y-3">
            {groups.map(g => (
              <li key={g.key} className="grid grid-cols-[7.5rem_1fr_auto] sm:grid-cols-[9rem_1fr_auto] items-center gap-3">
                <span className="text-sm text-secondary truncate">{g.label}</span>
                <div className="h-2.5" aria-hidden="true">
                  <div className="h-full flex rounded-sm overflow-hidden bg-glass-3 border border-cipher-border/50" style={{ width: `${(g.max / total) * 100}%` }}>
                    <div className="h-full bg-cipher-gold" style={{ width: `${(g.earned / g.max) * 100}%` }} />
                    <div className="h-full" style={{ width: `${((g.measuredMax - g.earned) / g.max) * 100}%` }} />
                    {g.unmeasuredMax > 0 && <div className="h-full text-muted" style={{ width: `${(g.unmeasuredMax / g.max) * 100}%`, ...HATCH }} />}
                  </div>
                </div>
                <span className="font-mono text-xs tabular-nums text-secondary text-right">
                  {fmt(g.earned)}<span className="text-muted"> / {fmt(g.max)}</span>
                  {g.unmeasuredMax > 0 && <span className="sr-only"> ({fmt(g.unmeasuredMax)} points not measured)</span>}
                </span>
              </li>
            ))}
          </ul>
          <p className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-caption text-muted" aria-hidden="true">
            <span className="inline-flex items-center gap-1.5"><span className="w-3 h-2 rounded-sm bg-cipher-gold" />Earned</span>
            <span className="inline-flex items-center gap-1.5"><span className="w-3 h-2 rounded-sm bg-glass-3 border border-cipher-border/50" />Missed</span>
            {anyUnmeasured && <span className="inline-flex items-center gap-1.5"><span className="w-3 h-2 rounded-sm text-muted border border-cipher-border/50" style={HATCH} />Not measured</span>}
            <span>Bar length = points available</span>
          </p>
        </div>
      )}
    </div>
  );
}
