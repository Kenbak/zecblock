import type { ParsedTable } from '@/lib/newsletter';
import { inlineMarkdown } from '@/lib/newsletter';

interface StatGridProps {
  tables: ParsedTable[];
  editorial?: string;
}

function parseChange(value: string): { value: string; direction: 'up' | 'down' | 'flat' | null } {
  const upMatch = value.match(/\+([\d.]+%?)/);
  const downMatch = value.match(/(-[\d.]+%?)/);
  if (upMatch) return { value, direction: 'up' };
  if (downMatch && !value.includes('(+')) return { value, direction: 'down' };
  if (value.includes('~flat') || value.includes('Stable') || value.includes('—')) {
    return { value, direction: 'flat' };
  }
  return { value, direction: null };
}

/** First-column headers that say nothing the cards do not already show. */
const PLAIN_HEADERS = new Set(['', 'metric', 'direction']);

function StatCard({ label, value, detail }: { label: string; value: string; detail?: string }) {
  const { direction } = parseChange(value);
  const changeClass =
    direction === 'up'
      ? 'text-cipher-green'
      : direction === 'down'
        ? 'text-danger'
        : 'text-muted';

  return (
    <div className="nl-stat-card">
      <p
        className="nl-stat-label"
        dangerouslySetInnerHTML={{ __html: inlineMarkdown(label) }}
      />
      <p
        className={`nl-stat-value ${direction ? changeClass : ''}`}
        dangerouslySetInnerHTML={{ __html: inlineMarkdown(value) }}
      />
      {detail && (
        <p className="nl-stat-detail" dangerouslySetInnerHTML={{ __html: inlineMarkdown(detail) }} />
      )}
    </div>
  );
}

export function StatGrid({ tables, editorial }: StatGridProps) {
  return (
    <div className="nl-stat-grid-wrap">
      {tables.map((table, ti) => {
        const caption = table.headers[0] ?? '';
        return (
          <div key={ti}>
            {!PLAIN_HEADERS.has(caption.toLowerCase()) && (
              <p className="nl-stat-caption">{caption}</p>
            )}
            <div className="nl-stat-grid">
              {table.rows.map((row, ri) => {
                const [label = '', value = '', ...rest] = row;
                // One extra column is the change. With more, each needs its column name.
                const detail =
                  rest.length > 1
                    ? rest.map((cell, i) => `${table.headers[i + 2] ?? ''} ${cell}`.trim()).join(' · ')
                    : undefined;

                return (
                  <StatCard
                    key={ri}
                    label={label}
                    value={rest.length === 1 && rest[0] ? `${value} · ${rest[0]}` : value}
                    detail={detail}
                  />
                );
              })}
            </div>
          </div>
        );
      })}
      {editorial && (
        <p
          className="nl-editorial"
          dangerouslySetInnerHTML={{ __html: inlineMarkdown(editorial) }}
        />
      )}
    </div>
  );
}
