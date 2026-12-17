'use client';

import Link from 'next/link';
import { PoolLogo } from '@/components/PoolLogo';
import { Badge } from '@/components/ui/Badge';
import { SkeletonTable } from '@/components/ui';
import { SortableDataTable, type SortableColumn } from '@/components/ui/SortableDataTable';
import { useTheme } from '@/contexts/ThemeContext';
import { categoryColor } from '@/lib/category-colors';
import { zatToZec } from '@/lib/format-numbers';
import { QUALITY_SOURCE, type QualityPool } from '@/lib/zcashmining';
import type { QualitySnapshot } from '@/lib/zcashmining-server';
import { PoolGradeBadge } from './PoolGradeBadge';
import { orphanRate, scoreGroups, type PoolRow } from './useMiningPools';
import type { Period } from './periods';

export type ColumnSet = 'quality' | 'production' | 'orphans';

/** A highlight with a measured value; text such as "Not published" or "Not yet" counts as missing. */
function highlight(pool: QualityPool | null, check: string) {
  const h = pool?.highlights.find(x => x.check === check) ?? null;
  return h && /\d/.test(h.value) ? h : null;
}

const pct = (v: number, digits = 1) => `${(v * 100).toFixed(digits)}%`;

function Dash({ title }: { title: string }) {
  return <span className="font-mono text-xs text-muted" title={title}>—</span>;
}

function zec(zat: string) {
  const v = zatToZec(Number(zat));
  return Number.isFinite(v) ? `${v >= 100 ? v.toFixed(0) : v.toFixed(2)} ZEC` : '—';
}

function relativeAge(seconds: number) {
  if (seconds < 120) return `${seconds}s ago`;
  if (seconds < 7200) return `${Math.round(seconds / 60)} min ago`;
  return `${Math.round(seconds / 3600)} h ago`;
}

/** Four-part bar: how the score splits across block quality, work & fees, transparency and network health. */
function ScoreBar({ pool }: { pool: QualityPool }) {
  const groups = scoreGroups(pool);
  const opacity = [1, 0.75, 0.5, 0.3];
  return (
    <span className="hidden xl:flex h-1.5 w-20 rounded-full overflow-hidden bg-glass-3" role="img"
      aria-label={groups.map(g => `${g.label} ${g.points.toFixed(1)} of ${g.max}`).join(', ')}
      title={groups.map(g => `${g.label}: ${g.points.toFixed(1)} / ${g.max}`).join('\n')}>
      {groups.map((g, i) => (
        <span key={g.key} className="h-full bg-cipher-gold" style={{ width: `${g.points}%`, opacity: opacity[i] }} />
      ))}
    </span>
  );
}

function PoolName({ row }: { row: PoolRow }) {
  const name = row.slug
    ? <Link href={`/mining/pool/${row.slug}`} className="font-mono text-xs text-primary font-medium hover:text-cipher-gold whitespace-nowrap">{row.name}</Link>
    : <span className="font-mono text-xs text-primary font-medium whitespace-nowrap">{row.name}</span>;
  return (
    <div className="flex items-center gap-2 min-w-0">
      <PoolLogo name={row.logoName} />
      {name}
      {row.region && <span className="hidden lg:inline text-caption font-mono text-muted px-1 py-0.5 bg-glass-3 rounded">{row.region}</span>}
      {row.operator && row.operator !== row.name && <span className="hidden lg:inline text-caption text-muted whitespace-nowrap">by {row.operator}</span>}
    </div>
  );
}

function ScoreCell({ row, compact = false }: { row: PoolRow; compact?: boolean }) {
  const q = row.quality;
  if (!q) return <span className="text-caption font-mono text-muted" title="zcashmining.net does not rate this pool">Not rated</span>;
  return (
    <div className="flex items-center justify-end gap-2" title={row.sharedScore ? `Operator-level score for all ${row.operator} pools` : undefined}>
      {!compact && <ScoreBar pool={q} />}
      <span className="font-mono text-xs tabular-nums text-primary">{q.score.toFixed(0)}</span>
      <PoolGradeBadge grade={q.grade} partial={q.partial} />
    </div>
  );
}

/** Scores are rounded and can tie (Kryptex and AntPool both 70); the source's rank breaks ties. Partial pools sort after ranked ones. */
const scoreSort = (r: PoolRow) => {
  const q = r.quality;
  if (!q) return null;
  return (q.partial ? q.score - 1000 : q.score) - (q.rank ?? 99) / 1000;
};

function columns(set: ColumnSet, period: Period, theme: 'dark' | 'light'): SortableColumn<PoolRow>[] {
  const rank: SortableColumn<PoolRow> = set === 'quality'
    ? { id: 'rank', header: '#', sortValue: r => r.quality?.rank ?? null, cell: r => <span className="font-mono text-xs text-muted">{r.quality?.rank ?? '—'}</span> }
    : { id: 'rank', header: '#', sortValue: r => r.production?.rank ?? null, cell: r => <span className="font-mono text-xs text-muted">{r.production?.rank ?? '—'}</span> };
  const pool: SortableColumn<PoolRow> = { id: 'pool', header: 'Pool', sortValue: r => r.name, cell: r => <PoolName row={r} /> };
  const score: SortableColumn<PoolRow> = { id: 'score', header: 'Score', align: 'right', sortValue: scoreSort, cell: r => <ScoreCell row={r} compact={set !== 'quality'} /> };
  const share: SortableColumn<PoolRow> = {
    id: 'share', header: `Share ${period}`, align: 'right', sortValue: r => r.production?.share ?? null,
    cell: r => r.production ? (
      <div className="flex items-center justify-end gap-2">
        {set === 'production' && <div className="w-16 h-1.5 bg-glass-3 rounded-full overflow-hidden hidden sm:block">
          <div className="h-full rounded-full" style={{ width: `${Math.min(r.production.share * 100, 100)}%`, backgroundColor: categoryColor(r.name, theme) }} />
        </div>}
        <span className="font-mono text-xs tabular-nums text-primary">{pct(r.production.share)}</span>
      </div>
    ) : <Dash title={r.slug && !r.quality ? 'No blocks in this period' : 'Not attributed separately in ZecBlock data'} />,
  };
  const orphanRateCol: SortableColumn<PoolRow> = {
    id: 'orphanRate', header: 'Orphans 30d', align: 'right', sortValue: r => orphanRate(r.orphan),
    cell: r => {
      const rate = orphanRate(r.orphan);
      return rate == null ? <Dash title="No ZecBlock orphan data for this pool" /> : (
        <span className="font-mono text-xs tabular-nums text-secondary" title={`${r.orphan!.race} orphans and ${r.orphan!.late} late blocks against ${r.orphan!.canonical.toLocaleString()} canonical blocks (ZecBlock observers, 30 days)`}>{pct(rate, 2)}</span>
      );
    },
  };

  if (set === 'quality') return [
    rank, pool, score,
    { id: 'empty', header: 'Empty blocks', align: 'right',
      sortValue: r => { const v = highlight(r.quality, 'Empty blocks')?.value; return v ? Number.parseFloat(v) : null; },
      cell: r => { const h = highlight(r.quality, 'Empty blocks'); return h ? <span className="font-mono text-xs tabular-nums text-primary" title={h.detail}>{h.value}</span> : <Dash title={r.quality ? 'Not measured' : 'Not rated'} />; } },
    { id: 'refresh', header: 'Job freshness', align: 'right', className: 'hidden md:table-cell',
      sortValue: r => { const v = highlight(r.quality, 'Job freshness')?.value.match(/[\d.]+/)?.[0]; return v ? Number(v) : null; },
      cell: r => { const h = r.quality?.highlights.find(x => x.check === 'Job freshness') ?? null; return h ? <span className="font-mono text-xs tabular-nums text-secondary whitespace-nowrap" title={h.detail}>{h.value}</span> : <Dash title={r.quality ? 'Not measured' : 'Not rated'} />; } },
    { id: 'fee', header: 'Effective fee', align: 'right', className: 'hidden md:table-cell',
      sortValue: r => { const v = highlight(r.quality, 'Effective fee')?.value; return v ? Number.parseFloat(v) : null; },
      cell: r => {
        const h = highlight(r.quality, 'Effective fee');
        if (!h) return <Dash title={r.quality ? 'Not stated by the pool' : 'Not rated'} />;
        const method = h.detail.split(':')[0].trim();
        return <span className="font-mono text-xs tabular-nums text-secondary whitespace-nowrap" title={`${h.value} · ${h.detail}`}>{h.value.split(' ')[0]}{method.length <= 6 && <span className="text-muted"> {method}</span>}</span>;
      } },
    { ...orphanRateCol, className: 'hidden lg:table-cell' },
    { ...share, className: 'hidden lg:table-cell' },
  ];

  if (set === 'production') return [
    rank, pool,
    { id: 'blocks', header: 'Blocks', align: 'right', sortValue: r => r.production?.blocks ?? null,
      cell: r => r.production ? <span className="font-mono text-xs tabular-nums text-primary">{r.production.blocks.toLocaleString()}</span> : <Dash title="No blocks in this period" /> },
    share,
    { id: 'interval', header: 'Avg interval', align: 'right', className: 'hidden md:table-cell', sortValue: r => r.production?.avgBlockInterval ?? null,
      cell: r => r.production?.avgBlockInterval ? <span className="font-mono text-xs tabular-nums text-muted">{Math.round(r.production.avgBlockInterval)}s</span> : <Dash title="Not enough blocks" /> },
    { id: 'fees', header: 'Total fees', align: 'right', className: 'hidden lg:table-cell', sortValue: r => r.production ? Number(r.production.totalFeesZat) : null,
      cell: r => r.production ? <span className="font-mono text-xs tabular-nums text-muted">{zec(r.production.totalFeesZat)}</span> : <Dash title="No blocks in this period" /> },
    { ...score, className: 'hidden sm:table-cell' },
  ];

  // Orphan columns cover a fixed 30 days, so the period's block rank would not match their order.
  return [
    pool,
    { id: 'canonical', header: 'Canonical 30d', align: 'right', sortValue: r => r.orphan?.canonical ?? null,
      cell: r => r.orphan ? <span className="font-mono text-xs tabular-nums text-primary">{r.orphan.canonical.toLocaleString()}</span> : <Dash title="No ZecBlock orphan data for this pool" /> },
    { id: 'race', header: 'Orphans', align: 'right', sortValue: r => r.orphan?.race ?? null,
      cell: r => r.orphan ? <span className="font-mono text-xs tabular-nums text-secondary">{r.orphan.race.toLocaleString()}</span> : <Dash title="No ZecBlock orphan data for this pool" /> },
    { id: 'late', header: 'Late blocks', align: 'right', className: 'hidden sm:table-cell', sortValue: r => r.orphan?.late ?? null,
      cell: r => r.orphan ? <span className="font-mono text-xs tabular-nums text-muted">{r.orphan.late.toLocaleString()}</span> : <Dash title="No ZecBlock orphan data for this pool" /> },
    orphanRateCol,
    { ...score, className: 'hidden md:table-cell' },
  ];
}

const DEFAULT_SORT: Record<ColumnSet, { id: string; direction: 'ascending' | 'descending' }> = {
  quality: { id: 'score', direction: 'descending' },
  production: { id: 'blocks', direction: 'descending' },
  orphans: { id: 'canonical', direction: 'descending' },
};

function mobileLine(set: ColumnSet, r: PoolRow, period: Period) {
  const rate = orphanRate(r.orphan);
  const orphans = rate == null ? '—' : pct(rate, 2);
  if (set === 'quality') {
    return `Empty ${highlight(r.quality, 'Empty blocks')?.value ?? '—'} · Fee ${highlight(r.quality, 'Effective fee')?.value.split(' ')[0] ?? '—'} · Orphans ${orphans}`;
  }
  if (set === 'production') {
    return r.production ? `${r.production.blocks.toLocaleString()} blocks · ${pct(r.production.share)} of ${period}` : `No blocks in ${period}`;
  }
  return r.orphan ? `${r.orphan.race} orphans · ${r.orphan.late} late · ${r.orphan.canonical.toLocaleString()} canonical · ${orphans}` : 'No orphan data';
}

export function PoolsTable({ rows, set, period, loading, quality, totalBlocks }: {
  rows: PoolRow[]; set: ColumnSet; period: Period; loading: boolean; quality: QualitySnapshot; totalBlocks: number | null;
}) {
  const { theme } = useTheme();
  const visible = set === 'production' ? rows.filter(r => r.production) : set === 'orphans' ? rows.filter(r => r.orphan) : rows;
  const sort = DEFAULT_SORT[set];
  const sorted = [...visible].sort((a, b) => {
    const col = columns(set, period, theme).find(c => c.id === sort.id);
    const av = col?.sortValue?.(a) ?? null, bv = col?.sortValue?.(b) ?? null;
    if (av == null) return bv == null ? 0 : 1;
    if (bv == null) return -1;
    return av < bv ? 1 : av > bv ? -1 : 0;
  });

  if (loading && !rows.length) return <SkeletonTable rows={6} headers={['#', 'Pool', 'Score', 'Empty blocks', 'Orphans', 'Share']} />;

  return (
    <>
      <ol className="sm:hidden divide-y divide-cipher-border/60" aria-label="Mining pools">
        {sorted.map(r => {
          const inner = (
            <>
              <div className="flex items-center gap-2">
                {set !== 'orphans' && <span className="w-5 font-mono text-xs text-muted">{set === 'quality' ? r.quality?.rank ?? '—' : r.production?.rank ?? '—'}</span>}
                <PoolLogo name={r.logoName} />
                <span className="font-mono text-sm text-primary truncate">{r.name}</span>
                <span className="ml-auto flex items-center gap-2 shrink-0">
                  {r.quality ? <>
                    <span className="font-mono text-sm tabular-nums text-primary">{r.quality.score.toFixed(0)}</span>
                    <PoolGradeBadge grade={r.quality.grade} partial={r.quality.partial} />
                  </> : <span className="text-caption font-mono text-muted">Not rated</span>}
                </span>
              </div>
              <p className="mt-1 pl-7 text-caption font-mono text-muted tabular-nums">{mobileLine(set, r, period)}</p>
            </>
          );
          return <li key={r.key}>{r.slug ? <Link href={`/mining/pool/${r.slug}`} className="block py-3 hover:bg-glass-3 rounded">{inner}</Link> : <div className="py-3">{inner}</div>}</li>;
        })}
      </ol>
      <div className="hidden sm:block">
        <SortableDataTable
          key={set}
          bare
          caption={set === 'quality' ? 'Zcash mining pools by zcashmining.net quality score, with ZecBlock measurements'
            : set === 'production' ? `Zcash mining pools by blocks found, ${period}` : 'Zcash mining pools by observed orphan rate, 30 days'}
          initialSort={sort}
          columns={columns(set, period, theme)}
          rows={visible}
          rowKey={r => r.key}
        />
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-caption text-muted font-mono">
        {quality.available ? <span>
          Score: <a href={QUALITY_SOURCE.url} target="_blank" rel="noopener noreferrer" className="text-secondary hover:text-cipher-gold">{QUALITY_SOURCE.name} ↗</a>
          {' '}· {quality.window.blocks.toLocaleString()} blocks · updated {relativeAge(quality.ageSeconds)}
        </span> : <span>Quality scores are unavailable right now.</span>}
        {quality.available && quality.stale && <Badge color="orange" variant="subtle">stale</Badge>}
        <span>Blocks, share and orphans: ZecBlock{totalBlocks != null && set === 'production' ? ` · ${totalBlocks.toLocaleString()} blocks in ${period}` : ''}.</span>
      </div>
    </>
  );
}
