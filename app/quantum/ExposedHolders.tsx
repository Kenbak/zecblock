'use client';

import { useState } from 'react';
import { useApiQuery } from '@/hooks/useApiQuery';
import { DataTable, HashLink, type DataTableColumn } from '@/components/ui';
import { EntityLogo } from '@/components/EntityLogo';
import { Pagination } from '@/components/Pagination';
import { CURRENCY } from '@/lib/config';
import { formatCompactZec } from '@/lib/quantum-readiness';
import { formatRelativeTime } from '@/lib/utils';
import { useQuantumShare } from './QuantumShare';

const PAGE_SIZE = 20;
const ZAT = BigInt(100_000_000);

/** Minimum-balance filters, in whole ZEC; 0 lists every exposed address with a balance. */
const SIZES = [
  { id: '0', label: 'All', zec: 0 },
  { id: '1000', label: '≥ 1K', zec: 1_000 },
  { id: '10000', label: '≥ 10K', zec: 10_000 },
  { id: '100000', label: '≥ 100K', zec: 100_000 },
] as const;
type SizeId = typeof SIZES[number]['id'];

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

/**
 * The largest transparent balances whose public key is already on-chain,
 * the coins a quantum computer could reach first. Balance order, filterable
 * by size, linked to each address page.
 */
export function ExposedHolders() {
  const [size, setSize] = useState<SizeId>('0');
  const [page, setPage] = useState(1);
  const minZec = SIZES.find((s) => s.id === size)?.zec ?? 0;
  const { data, loading, error } = useApiQuery<ExposedPage>('/v1/transparent/exposed', {
    limit: PAGE_SIZE,
    offset: (page - 1) * PAGE_SIZE,
    ...(minZec > 0 ? { min_balance: (BigInt(minZec) * ZAT).toString() } : {}),
  }, { refreshInterval: 300_000 });
  const share = useQuantumShare<HTMLElement>('Largest exposed balances', 'exposed-holders');
  const rows = data?.addresses ?? [];
  const total = data?.pagination?.total ?? null;
  const totalPages = total === null ? 1 : Math.max(1, Math.ceil(total / PAGE_SIZE));

  const columns: DataTableColumn<ExposedAddress>[] = [
    {
      id: 'rank', header: '#', className: 'w-10 hidden sm:table-cell', skeletonWidth: 'w-6',
      cell: (_, i) => <span className="text-muted font-mono text-xs tabular-nums">{(page - 1) * PAGE_SIZE + i + 1}</span>,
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
      id: 'owner', header: 'Owner', className: 'hidden sm:table-cell', skeletonWidth: 'w-28',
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

  return (
    <section ref={share.ref} id="exposed-holders" className="card card-static mb-8 scroll-mt-28" aria-labelledby="exposed-holders-heading">
      <div className="flex items-start justify-between gap-3"><p className="type-label text-muted uppercase mb-2"><span className="opacity-50" aria-hidden="true">{'>'}</span> EXPOSED_BALANCES</p>{share.control}</div>
      <h2 id="exposed-holders-heading" className="type-section text-primary font-sans">Largest exposed balances</h2>
      <p className="mt-2 text-sm text-secondary max-w-3xl">
        Transparent addresses whose public key is already on-chain, largest first. A quantum computer could
        derive their private keys from that public key, so these are the coins most at risk.
      </p>
      <div className="mt-5 flex flex-wrap items-center justify-between gap-3">
        <div className="filter-group flex" role="group" aria-label="Minimum balance">
          {SIZES.map((s) => (
            <button key={s.id} type="button" aria-pressed={size === s.id}
              onClick={() => { setSize(s.id); setPage(1); }}
              className={`filter-btn ${size === s.id ? 'filter-btn-active' : ''}`}>
              {s.label}
            </button>
          ))}
        </div>
        {total !== null && (
          <span className="text-xs text-muted font-mono">{total.toLocaleString('en-US')} addresses</span>
        )}
      </div>
      <div className="mt-4">
        {error && !rows.length ? (
          <p className="text-xs font-mono text-muted">Exposed balances are temporarily unavailable.</p>
        ) : (
          <DataTable columns={columns} rows={rows} rowKey={(r) => r.address} loading={loading && !rows.length}
            skeletonRows={8} caption="Largest transparent balances with an on-chain public key"
            empty={<p className="py-6 text-center text-xs text-muted">No exposed addresses at this size.</p>} />
        )}
      </div>
      {total !== null && total > PAGE_SIZE && (
        <Pagination page={page} totalPages={totalPages} loading={loading}
          hasPrev={page > 1} hasNext={page < totalPages}
          onFirst={() => setPage(1)} onPrev={() => setPage((p) => Math.max(1, p - 1))} onNext={() => setPage((p) => p + 1)} />
      )}
      <p className="mt-4 text-caption text-muted">
        Reusable addresses only; coins in bare P2PK or multisig outputs are counted in the totals above. Labels are ZecBlock&apos;s
        entity labels.
      </p>
      {share.attribution}
    </section>
  );
}
