'use client';

import Link from 'next/link';
import { useApiQuery } from '@/hooks/useApiQuery';
import { DataTable, HashLink, type DataTableColumn } from '@/components/ui';
import { EntityLogo } from '@/components/EntityLogo';
import { Pagination } from '@/components/Pagination';
import { CURRENCY } from '@/lib/config';
import { formatCompactZec } from '@/lib/quantum-readiness';
import { formatRelativeTime } from '@/lib/utils';
import { useQuantumShare } from './QuantumShare';
import { EXPOSED_MAX_OFFSET as MAX_OFFSET, EXPOSED_MAX_PAGE, EXPOSED_PAGE_SIZE, EXPOSED_PATH, EXPOSED_SIZES, exposedHref, type ExposedSizeId } from '@/lib/quantum-exposed';

const PREVIEW_SIZE = 5;
const ZAT = BigInt(100_000_000);

/** One row of /v1/transparent/exposed (server/api/routes/transparent.js). */
interface ExposedAddress {
  address: string;
  balance: number;
  script_type: 'pubkeyhash' | 'scripthash';
  exposure_reason: 'spent' | 'public_key_disclosed';
  last_seen?: number | null;
  label?: string | null;
  category?: string | null;
  logo_url?: string | null;
}

interface ExposedPage {
  addresses: ExposedAddress[];
  pagination: { total: number; limit: number; offset: number; hasNext: boolean; hasPrev: boolean };
}

// Most exposed addresses have spent, which puts the key in a signed input; the
// rest only had the key appear directly in an output script.
const REASON_SCRIPT = 'Never spent, but its public key appeared directly in an output script (P2PK or bare multisig).';

type Props =
  | { variant: 'preview' }
  | { variant: 'full'; size: ExposedSizeId; page: number };

/**
 * The largest transparent balances whose public key is already on-chain,
 * the coins a quantum computer could reach first, in balance order.
 * `preview` shows the top few on /quantum with a link to the full list;
 * `full` is the paginated, size-filtered list on /quantum/exposed, driven by
 * the URL so every page and filter is a crawlable link.
 */
export function ExposedHolders(props: Props) {
  const full = props.variant === 'full';
  const size: ExposedSizeId = full ? props.size : '0';
  const page = full ? props.page : 1;
  const limit = full ? EXPOSED_PAGE_SIZE : PREVIEW_SIZE;
  const minZec = EXPOSED_SIZES.find((s) => s.id === size)?.zec ?? 0;
  const { data, loading, error } = useApiQuery<ExposedPage>('/v1/transparent/exposed', {
    limit,
    offset: (page - 1) * limit,
    ...(minZec > 0 ? { min_balance: (BigInt(minZec) * ZAT).toString() } : {}),
  }, { refreshInterval: 300_000 });
  const share = useQuantumShare<HTMLElement>('Largest exposed balances', 'exposed-holders', full ? EXPOSED_PATH : '/quantum');
  const rows = data?.addresses ?? [];
  const total = data?.pagination?.total ?? null;
  const totalPages = total === null ? 1 : Math.min(EXPOSED_MAX_PAGE, Math.max(1, Math.ceil(total / EXPOSED_PAGE_SIZE)));
  const rankOffset = (page - 1) * limit;

  const columns: DataTableColumn<ExposedAddress>[] = [
    {
      id: 'rank', header: '#', className: 'w-10 hidden sm:table-cell', skeletonWidth: 'w-6',
      cell: (_, i) => <span className="text-muted font-mono text-xs tabular-nums">{rankOffset + i + 1}</span>,
    },
    {
      id: 'address', header: 'Address', skeletonWidth: 'w-40',
      cell: (row) => (
        <span className="flex items-center gap-2 min-w-0">
          {/* Below sm the owner column is hidden, so the logo alone marks a labelled address. */}
          {row.label && (
            <span className="flex sm:hidden shrink-0" title={row.label}>
              <EntityLogo label={row.label} category={row.category ?? null} logoUrl={row.logo_url ?? null} />
            </span>
          )}
          <HashLink value={row.address} href={`/address/${row.address}`} lead={8} tail={8} responsive />
          {row.exposure_reason === 'public_key_disclosed' && (
            <span className="text-caption text-muted whitespace-nowrap" title={REASON_SCRIPT}>key in script</span>
          )}
        </span>
      ),
    },
    {
      id: 'entity', header: 'Entity', className: 'hidden sm:table-cell', skeletonWidth: 'w-28',
      cell: (row) => row.label
        ? (
          <span className="flex items-center gap-2 text-sm text-secondary min-w-0">
            <EntityLogo label={row.label} category={row.category ?? null} logoUrl={row.logo_url ?? null} />
            <span className="truncate">{row.label}</span>
          </span>
        )
        : <span className="text-xs text-muted">—</span>,
    },
    {
      id: 'balance', header: 'Balance', align: 'right', skeletonWidth: 'w-20',
      cell: (row) => (
        <span className="font-mono text-sm text-primary font-semibold tabular-nums whitespace-nowrap">
          {formatCompactZec(BigInt(Math.round(row.balance)))}<span className="hidden sm:inline"> {CURRENCY}</span>
        </span>
      ),
    },
    {
      id: 'last', header: 'Last active', align: 'right', className: 'hidden md:table-cell', skeletonWidth: 'w-16',
      cell: (row) => row.last_seen
        ? <span className="text-xs text-muted tabular-nums" title={new Date(row.last_seen * 1000).toISOString()}>{formatRelativeTime(row.last_seen)}</span>
        : <span className="text-xs text-muted">—</span>,
    },
  ];

  const Heading = full ? 'h2' : 'h3';
  return (
    <section ref={share.ref} id="exposed-holders" className="card card-static scroll-mt-28" aria-labelledby="exposed-holders-heading">
      <div className="flex items-start justify-between gap-3"><p className="type-label text-muted uppercase mb-2"><span className="opacity-50" aria-hidden="true">{'>'}</span> EXPOSED_BALANCES</p>{share.control}</div>
      <Heading id="exposed-holders-heading" className="type-section text-primary font-sans">Largest exposed balances</Heading>
      {/* The full page explains exposure in its own introduction. */}
      {!full && <p className="mt-2 text-sm text-secondary max-w-3xl">The largest addresses behind the on-chain-key total above.</p>}
      {full && (
        <div className="mt-5 flex flex-wrap items-center justify-between gap-3">
          <nav className="filter-group flex" aria-label="Minimum balance">
            {EXPOSED_SIZES.map((s) => (
              <Link key={s.id} href={exposedHref(s.id, 1)} prefetch={false} scroll={false} aria-current={size === s.id ? 'page' : undefined}
                className={`filter-btn ${size === s.id ? 'filter-btn-active' : ''}`}>
                {s.label}
              </Link>
            ))}
          </nav>
          {total !== null && (
            <span className="text-xs text-muted font-mono">{total.toLocaleString('en-US')} addresses</span>
          )}
        </div>
      )}
      <div className="mt-4">
        {error && !rows.length ? (
          <p className="text-xs font-mono text-muted">Exposed balances are temporarily unavailable.</p>
        ) : (
          <DataTable columns={columns} rows={rows} rowKey={(r) => r.address} loading={loading && !rows.length}
            skeletonRows={full ? 8 : PREVIEW_SIZE} caption="Largest transparent balances with an on-chain public key"
            empty={<p className="py-6 text-center text-xs text-muted">No exposed addresses at this size.</p>} />
        )}
      </div>
      {full && totalPages > 1 && (
        <Pagination page={page} totalPages={totalPages} loading={loading}
          hasPrev={page > 1} hasNext={page < totalPages}
          firstHref={exposedHref(size, 1)} prevHref={exposedHref(size, page - 1)} nextHref={exposedHref(size, page + 1)} />
      )}
      {full ? (
        <p className="mt-4 text-caption text-muted">
          Reusable addresses only; coins in bare P2PK or multisig outputs are counted in the totals on the quantum readiness page.
          Entity labels are ZecBlock&apos;s and identify a known service, not proof of who owns an address.
          {total !== null && total > MAX_OFFSET && <> The list pages through the largest {MAX_OFFSET.toLocaleString('en-US')}.</>}
        </p>
      ) : (
        <div className="mt-4 flex flex-wrap items-baseline justify-between gap-x-6 gap-y-2">
          <p className="text-caption text-muted">Entity labels identify a known service, not proof of who owns an address.</p>
          <Link href={EXPOSED_PATH} className="text-caption text-primary hover:underline whitespace-nowrap">
            {total !== null ? `View all ${total.toLocaleString('en-US')} exposed addresses →` : 'View all exposed addresses →'}
          </Link>
        </div>
      )}
      {share.attribution}
    </section>
  );
}
