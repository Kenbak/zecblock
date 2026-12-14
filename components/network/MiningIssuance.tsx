'use client';
import { CURRENCY } from '@/lib/config';
import { type EmissionResponse } from '@/lib/issuance-curve';
import { SupplyIssuanceChart } from './SupplyIssuanceChart';
import { Skeleton } from '@/components/ui/Skeleton';

import { useApiQuery } from '@/hooks/useApiQuery';
import { Card, CardBody } from '@/components/ui/Card';
import { SectionHeader } from '@/components/ui/SectionHeader';
import { HalvingPanel, type HalvingInfo } from './HalvingPanel';

function formatAmount(value: number | null | undefined, decimals = 8) {
  return value != null && Number.isFinite(value)
    ? value.toLocaleString('en-US', { maximumFractionDigits: decimals }) : '—';
}

type IssuanceRow = readonly [label: string, current: number | null | undefined, next: number | null | undefined];

/**
 * Subsidy allocation rows. Funding-stream and lockbox rows appear only when
 * the node reports a share for them, so the FDLDF lockbox (ZIP 1018) shows
 * from NU8 on. A share the node reports as unknown stays "—", never 0.
 */
export function issuanceRows(halving: HalvingInfo | null): IssuanceRow[] {
  const rows: IssuanceRow[] = [
    ['Total subsidy', halving?.currentSubsidy, halving?.nextSubsidy],
    ['Miner allocation', halving?.minerReward, halving?.nextMinerReward],
  ];
  const has = (...values: (number | null | undefined)[]) => values.some(v => v != null && v > 0);
  if (has(halving?.fundingStreams, halving?.nextFundingStreams)) rows.push(['Funding streams', halving?.fundingStreams, halving?.nextFundingStreams]);
  // A non-zero lockbox total the node did not split leaves both shares unknown.
  const unsplit = halving?.deferredLockbox == null && halving?.fdldfLockbox == null && has(halving?.lockbox);
  if (unsplit) rows.push(['Lockboxes', halving?.lockbox, null]);
  if (has(halving?.deferredLockbox, halving?.nextDeferredLockbox)) rows.push(['Dev fund lockbox', halving?.deferredLockbox, halving?.nextDeferredLockbox]);
  if (has(halving?.fdldfLockbox, halving?.nextFdldfLockbox)) rows.push(['FDLDF lockbox', halving?.fdldfLockbox, halving?.nextFdldfLockbox]);
  return rows;
}

export function MiningIssuance({ initialHalving, initialEmission, initialFetchedAt }: { initialHalving?: HalvingInfo | null; initialEmission?: EmissionResponse | null; initialFetchedAt?: number }) {
  const { data, loading, error } = useApiQuery<HalvingInfo & { success: boolean }>('/v1/network/halving', undefined, { refreshInterval: 300_000, initialData: initialHalving ?? undefined, initialFetchedAt });
  const emission = useApiQuery<EmissionResponse>('/v1/network/emission', undefined, { refreshInterval: 300_000, initialData: initialEmission ?? undefined, initialFetchedAt });
  const halving = data ? data : null;
  return <section id="issuance" className="network-section mb-6">
    <SectionHeader label="ISSUANCE" />
    <SupplyIssuanceChart data={emission.data} loading={emission.loading} error={emission.error} />
    <div className="grid md:grid-cols-2 gap-5 items-start">
      {halving ? <HalvingPanel halving={halving} /> : loading ? <Card><CardBody><p className="text-sm font-mono text-primary mb-5">Next halving</p><Skeleton className="h-10 w-48 mx-auto mb-3" /><Skeleton className="h-4 w-32 mx-auto mb-6" /><Skeleton className="h-2.5 w-full mb-6" /><div className="space-y-4">{[0,1,2,3,4].map(i => <div key={i} className="flex justify-between gap-4"><Skeleton className="h-4 w-36" /><Skeleton className="h-4 w-24" /></div>)}</div></CardBody></Card> : <Card><CardBody><p className="text-sm text-muted">{loading ? 'Loading halving observations…' : 'Halving observations are unavailable.'}</p></CardBody></Card>}
      <Card><CardBody>
        <h3 className="font-mono text-sm text-primary mb-5">Issuance per block</h3>
        <table className="w-full text-sm">
          <caption className="sr-only">Block subsidy and its allocation in {CURRENCY}, currently and after the next halving</caption>
          <thead><tr className="border-b border-cipher-border text-caption text-muted">
            <th scope="col" className="text-left font-normal pb-3 pr-2">{CURRENCY} / block</th>
            <th scope="col" className="text-right font-normal pb-3 px-2">Current</th>
            <th scope="col" className="text-right font-normal pb-3 pl-2">After halving</th>
          </tr></thead>
          <tbody>
            {issuanceRows(halving).map(([label, current, next]) => <tr key={label} className="border-b border-cipher-border">
              <th scope="row" className="text-left text-muted font-normal py-3 pr-2">{label}</th>
              <td className="text-right font-mono text-primary tabular-nums py-3 px-2">{formatAmount(current)}</td>
              <td className="text-right font-mono text-primary tabular-nums py-3 pl-2">{formatAmount(next)}</td>
            </tr>)}
          </tbody>
        </table>
        {halving?.fdldfLockbox != null && halving.fdldfLockbox > 0 && <p className="mt-4 text-caption leading-relaxed text-muted">
          Since NU8, the 8% that funded Zcash Community Grants goes to the Future Dev and Legal Defense Fund lockbox
          (<a href="https://zips.z.cash/zip-1018" className="text-primary underline underline-offset-4" rel="noopener noreferrer">ZIP 1018</a>).
          The protocol holds it with no keys or addresses; nobody can spend it until a future upgrade defines how.
        </p>}
      </CardBody></Card>
    </div>
    {error && halving && <p role="status" className="text-caption text-warning mt-3">Could not refresh issuance data. Last received values are shown.</p>}
  </section>;
}
