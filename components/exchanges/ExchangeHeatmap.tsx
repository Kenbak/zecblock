import Link from 'next/link';
import { heatIntensity, type ChartBucket, type ExchangeEntity } from '@/lib/exchange-flows-view';

export interface HeatRow { entity: ExchangeEntity; href: string; buckets: ChartBucket[] }

const zec = (v: number) => `${Math.round(Math.abs(v)).toLocaleString('en-US')} ZEC`;

/**
 * Exchange × time grid of net flow: green where more ZEC was withdrawn, orange
 * where more was deposited, stronger for bigger days (log scale). Hatched cells are
 * outside coverage (unknown), blank cells are covered days with no net flow.
 */
export function ExchangeHeatmap({ rows, granularity }: { rows: HeatRow[]; granularity: 'day' | 'week' | 'month' }) {
  const maxAbs = Math.max(0, ...rows.flatMap(r => r.buckets.map(b => Math.abs(b.netZec ?? 0))));
  const columns = rows[0]?.buckets ?? [];
  const unit = granularity === 'day' ? '' : granularity === 'week' ? 'week of ' : '';
  const ticks = new Set([0, Math.floor(columns.length / 2), columns.length - 1]);
  return (
    <div className="overflow-x-auto -mx-4 px-4 sm:mx-0 sm:px-0">
      <div className="min-w-[560px]" role="table" aria-label={`Net ZEC flow by exchange and ${granularity}`}>
        {rows.map(row => (
          <div key={row.entity.id} role="row" className="flex items-center gap-2 h-6">
            <Link href={row.href} prefetch={false} role="rowheader"
              className={`w-28 shrink-0 truncate text-xs hover:underline ${row.entity.kind === 'bridge' ? 'text-muted italic' : 'text-secondary'}`}>
              {row.entity.name}
            </Link>
            <div className="flex flex-1 gap-px h-5">
              {row.buckets.map(b => {
                const label = `${row.entity.name}, ${unit}${b.from}${b.partial ? ' (so far)' : ''}: ` + (b.netZec == null ? 'unknown'
                  : `net withdrawn ${b.netZec >= 0 ? '+' : '−'}${zec(b.netZec)} (withdrawn ${zec(b.outZec ?? 0)}, deposited ${zec(b.inZec ?? 0)})`);
                const t = b.netZec == null ? 0 : heatIntensity(b.netZec, maxAbs);
                const background = b.netZec == null
                  ? 'repeating-linear-gradient(45deg, transparent 0 3px, color-mix(in srgb, var(--color-text-muted) 22%, transparent) 3px 4px)'
                  : t === 0 ? 'color-mix(in srgb, var(--color-text-muted) 8%, transparent)'
                    : t > 0 ? `rgb(var(--color-green-rgb) / ${0.12 + 0.85 * t})` : `rgb(var(--color-orange-rgb) / ${0.12 + 0.85 * -t})`;
                return <div key={b.from} role="cell" title={label} aria-label={label} className="flex-1 rounded-[2px]" style={{ background }} />;
              })}
            </div>
          </div>
        ))}
        <div className="flex gap-2 mt-1" aria-hidden="true">
          <span className="w-28 shrink-0" />
          <div className="flex flex-1 justify-between text-caption text-muted font-mono">
            {columns.map((b, i) => ticks.has(i) ? <span key={b.from}>{b.label}</span> : null)}
          </div>
        </div>
        <ul className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted mt-3" aria-hidden="true">
          <li><span className="inline-block w-3 h-3 rounded-[2px] align-middle mr-1" style={{ background: 'rgb(var(--color-green-rgb) / 0.8)' }} />More withdrawn</li>
          <li><span className="inline-block w-3 h-3 rounded-[2px] align-middle mr-1" style={{ background: 'rgb(var(--color-orange-rgb) / 0.8)' }} />More deposited</li>
          <li>Stronger colour, bigger net</li>
        </ul>
      </div>
    </div>
  );
}
