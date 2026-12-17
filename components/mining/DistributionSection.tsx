'use client';
import { useEffect, useState } from 'react';
import { readApiData } from '@/lib/api-client';
import { getApiUrl } from '@/lib/api-config';
import { useTheme } from '@/contexts/ThemeContext';
import { categoryColor } from '@/lib/category-colors';
import { useUrlState } from '@/lib/use-url-state';
import { Card, CardBody } from '@/components/ui/Card';
import { SectionHeader } from '@/components/ui';
import { ChartSkeleton } from '@/components/ui/Skeleton';
import { ChartWatermark } from '@/components/ChartWatermark';
import { PERIODS, PeriodSelector, type Period } from './periods';

interface PoolDist {
  address: string;
  name: string;
  blocks: number;
  share: number;
  totalFeesZat: string;
}

/** One company; `pools` lists its brands (ViaBTC and ViaBTC-Solo). */
export interface OperatorDist {
  name: string;
  blocks: number;
  share: number;
  pools: string[];
}

export interface DistributionResponse {
  totalBlocks: number;
  pools: PoolDist[];
  operators?: OperatorDist[];
  unattributedBlocks?: number;
  nakamotoCoefficient?: number | null;
}

export function DistributionSection() {
  const { theme } = useTheme();
  const [period, setPeriod] = useUrlState<Period>('distribution', '30d', PERIODS);
  const [dist, setDist] = useState<DistributionResponse | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    // Ignore a slower response for a period that is no longer selected.
    let cancelled = false;
    setLoading(true);
    fetch(`${getApiUrl()}/v1/mining/pool-distribution?period=${period}`)
      .then(r => r.ok ? readApiData<DistributionResponse>(r) : null)
      .then(res => {
        if (cancelled) return;
        if (res?.pools) setDist(res);
        setLoading(false);
      })
      .catch(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [period]);

  // Count each company once: an API without operator totals falls back to
  // one row per pool. Small shares are grouped as Other; the per-pool
  // ranking remains available below.
  const total = dist?.totalBlocks ?? 0;
  const byOperator = Array.isArray(dist?.operators);
  const rows: { name: string; value: number; pools: string[] }[] = byOperator
    ? [
        ...dist!.operators!.map(o => ({ name: o.name, value: o.blocks, pools: o.pools })),
        ...((dist!.unattributedBlocks ?? 0) > 0 ? [{ name: 'Unknown', value: dist!.unattributedBlocks!, pools: [] }] : []),
      ].sort((a, b) => b.value - a.value)
    : (dist?.pools ?? []).map(p => ({ name: p.name, value: p.blocks, pools: [p.name] }));
  const threshold = 0.02;
  const mainRows = rows.filter(r => total > 0 && r.value / total >= threshold);
  const otherBlocks = rows.filter(r => !(total > 0 && r.value / total >= threshold)).reduce((s, r) => s + r.value, 0);
  const distributionData = [
    ...mainRows,
    ...(otherBlocks > 0 ? [{ name: 'Other', value: otherBlocks, pools: [] }] : []),
  ];
  const largest = byOperator ? dist!.operators![0] : undefined;
  const nakamoto = dist?.nakamotoCoefficient ?? null;

  return (
    <section id="distribution" className="scroll-mt-36 mb-12 animate-fade-in-up stagger-2">
      <Card><CardBody>
        <SectionHeader card label="Mining pool distribution" actions={<PeriodSelector value={period} onChange={setPeriod} />} />
        {loading ? (
          <ChartSkeleton height={360} />
        ) : !dist ? (
          <p className="text-sm text-muted py-8 text-center">Pool distribution is unavailable right now.</p>
        ) : (
          <div>
            <p className="text-xs text-muted mb-6">Share of {total.toLocaleString()} observed blocks in {period}, attributed by coinbase payout{byOperator ? ', with brands of the same company counted together' : ''}. Small {byOperator ? 'operators' : 'pools'} are grouped as Other.</p>
            {largest && total > 0 && (
              <p className="text-xs text-secondary mb-6">
                Largest operator: <span className="font-mono text-primary">{largest.name}</span> with {(largest.blocks / total * 100).toFixed(1)}% of blocks.
                {nakamoto != null && <> {nakamoto === 1 ? 'One operator finds' : `${nakamoto} operators together find`} more than half of all blocks.</>}
              </p>
            )}
            {distributionData.length === 0 ? <p className="py-12 text-xs text-muted">No pool observations available.</p> : <div className="space-y-5">{distributionData.map(p => <div key={p.name}>
              <div className="flex items-baseline justify-between gap-4 mb-2"><span className="text-xs font-mono text-primary truncate">{p.name}{p.pools.some(n => n !== p.name) && <span className="text-muted font-normal"> · incl. {p.pools.filter(n => n !== p.name).join(', ')}</span>}</span><span className="text-xs font-mono text-secondary shrink-0">{total>0?(p.value/total*100).toFixed(1):0}% <span className="text-muted ml-3">{p.value.toLocaleString()} blocks</span></span></div>
              <div className="h-2 rounded-full bg-cipher-hover overflow-hidden"><div className="h-full rounded-full" style={{width:`${total>0?p.value/total*100:0}%`,backgroundColor:categoryColor(p.name,theme)}} /></div>
            </div>)}</div>}
          </div>
        )}
      <ChartWatermark /></CardBody></Card>
    </section>
  );
}
