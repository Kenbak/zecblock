'use client';

import { useMemo } from 'react';
import { useApiQuery } from '@/hooks/useApiQuery';
import { BONSAI_REFRESH_MS } from '@/lib/quantum-readiness';
import { useQuantumShare } from './QuantumShare';
import { RatePanel } from './RatePanel';
import type { RatePoint } from '@/lib/post-quantum-rate';

interface Daily { daily: Array<{ date: string; transactions: number; bonsaiTransactions: number; pct: number | null }> }

/** Per UTC day, the share of all transactions (block rewards included) that use Bonsai. */
export function BonsaiTxRate() {
  const { data, loading, error } = useApiQuery<Daily>('/v1/quantum/daily', undefined, { refreshInterval: BONSAI_REFRESH_MS });
  const share = useQuantumShare<HTMLElement>('Transactions using Bonsai', 'pq-tx-rate');
  const points = useMemo<RatePoint[]>(() => (data?.daily ?? [])
    .filter((d) => d.pct !== null)
    .map((d) => ({ date: d.date, t: Date.parse(`${d.date}T00:00:00Z`), pct: d.pct as number })), [data]);
  const latest = data?.daily.at(-1);

  return (
    <section ref={share.ref} id="pq-tx-rate" className="card card-static h-full scroll-mt-28" aria-labelledby="pq-tx-rate-heading">
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0">
          <p className="type-label text-muted uppercase mb-2"><span className="opacity-50" aria-hidden="true">{'>'}</span> BONSAI_TX_RATE</p>
          <h3 id="pq-tx-rate-heading" className="type-section text-primary font-sans">Transactions using Bonsai</h3>
          <p className="mt-2 text-sm text-secondary max-w-2xl">
            Share of each UTC day&apos;s transactions, block rewards excluded, that spend or create Bonsai coins.
            {latest ? <> Latest day: {latest.bonsaiTransactions.toLocaleString('en-US')} of {latest.transactions.toLocaleString('en-US')}.</> : null}
          </p>
        </div>
        {share.control}
      </div>
      <div className="mt-6">
        {!loading && error && !data
          ? <p className="text-xs font-mono text-muted">Daily Bonsai statistics are temporarily unavailable.</p>
          : <RatePanel title="Share of transactions" caption="of all transactions" color="rgb(var(--color-pq-rgb))" gradientId="pqTxRate" showTitle={false}
              points={points} loading={loading} empty="Not enough days yet. The line starts with the first Bonsai transaction." />}
      </div>
      <p className="mt-4 text-caption text-muted">Block-reward transactions are left out, as on the homepage. The latest day may still be in progress.</p>
      {share.attribution}
    </section>
  );
}
