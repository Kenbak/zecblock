'use client';

import { useMemo } from 'react';
import { useApiQuery } from '@/hooks/useApiQuery';
import { Skeleton } from '@/components/ui/Skeleton';
import { PostQuantumMeterBar, meterZec, postQuantumPercent } from '@/components/PostQuantumMeter';
import { CURRENCY } from '@/lib/config';
import { formatRate } from '@/lib/post-quantum-rate';
import { BONSAI_REFRESH_MS, buildQuantumReadiness, formatCompactZec } from '@/lib/quantum-readiness';
import { useQuantumShare } from './QuantumShare';
import { PostQuantumSupplyChart } from './PostQuantumSupplyChart';
import { BonsaiConcentration } from './BonsaiConcentration';

/**
 * Opens the Bonsai adoption chapter: how much transparent ZEC has moved into
 * post-quantum coins, as a share of the whole transparent pool, and how that
 * grew (the supply history sits inside this card, so the figure appears once).
 * What is still to move is shown once, in the Today chapter above. Uses the same two requests as the readiness panels above
 * (useApiQuery dedupes by URL).
 */
export function MigrationMeter() {
  const pools = useApiQuery<unknown>('/v1/shielded-pools/overview', undefined, { refreshInterval: BONSAI_REFRESH_MS });
  const exposed = useApiQuery<unknown>('/v1/transparent/exposed/summary', undefined, { refreshInterval: BONSAI_REFRESH_MS });
  const data = useMemo(() => buildQuantumReadiness(pools.data ?? null, exposed.data ?? null), [pools.data, exposed.data]);
  const share = useQuantumShare<HTMLElement>('Post-quantum migration', 'pq-migration');

  // Bonsai is read from the overview (live, every block); the exposed summary
  // carries the same figure but is refreshed less often.
  const overviewBonsai = (pools.data as { current?: { bonsai?: unknown } } | null)?.current?.bonsai;
  const bonsaiZat = typeof overviewBonsai === 'number' && Number.isSafeInteger(overviewBonsai) && overviewBonsai >= 0
    ? BigInt(overviewBonsai) : data.bonsaiZat;
  const transparentZat = data.pools.transparent;
  const pct = postQuantumPercent(bonsaiZat, transparentZat);
  const loading = pct === null && pools.loading;

  return (
    <section ref={share.ref} id="pq-migration" className="card card-static mb-6 scroll-mt-28" aria-labelledby="pq-migration-heading">
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0">
          <p className="type-label text-muted uppercase mb-2"><span className="opacity-50" aria-hidden="true">{'>'}</span> POST_QUANTUM_MIGRATION</p>
          <h3 id="pq-migration-heading" className="type-section text-primary font-sans">Transparent {CURRENCY} in Bonsai coins</h3>
        </div>
        {share.control}
      </div>

      {loading ? (
        <div className="mt-6" aria-busy="true">
          <Skeleton className="h-10 w-64 mb-6" />
          <Skeleton className="h-3 w-full" />
        </div>
      ) : pct === null || bonsaiZat === null || transparentZat === null ? (
        <p className="mt-6 text-sm font-mono text-muted" role="status">Post-quantum migration data is temporarily unavailable.</p>
      ) : (
        <>
          <div className="mt-6 flex flex-wrap items-end justify-between gap-x-8 gap-y-3">
            <p className="tabular-nums">
              <span className="font-mono text-4xl sm:text-5xl font-semibold tracking-tight text-primary">{meterZec(bonsaiZat)}</span>
              <span className="ml-2 font-mono text-base text-muted">{CURRENCY}</span>
              <span className="block mt-1 text-caption text-muted">in Bonsai coins</span>
            </p>
            <p className="tabular-nums sm:text-right">
              <span className="font-mono text-4xl sm:text-5xl font-semibold tracking-tight text-primary">{formatRate(pct)}</span>
              <span className="block mt-1 text-caption text-muted">of {formatCompactZec(transparentZat)} transparent {CURRENCY}</span>
            </p>
          </div>

          <div className="mt-6">
            <PostQuantumMeterBar pct={pct} label={`of transparent ${CURRENCY} in Bonsai coins`} />
          </div>

          <BonsaiConcentration summary={exposed.data ?? null} />

          <div className="mt-8 pt-6 border-t border-cipher-border">
            <PostQuantumSupplyChart embedded />
          </div>
        </>
      )}
      {share.attribution}
    </section>
  );
}
