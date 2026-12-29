'use client';

import Link from 'next/link';
import type { ReactNode } from 'react';
import { PoolCurrencyProvider } from '@/components/pools/PoolCurrency';
import { useApiQuery } from '@/hooks/useApiQuery';
import { PageHeader, SectionHeader } from '@/components/ui';
import { PageSectionNav } from '@/components/PageSectionNav';
import { HashLink } from '@/components/ui/HashLink';
import { FlowVolumeChart } from '@/components/pools/FlowVolumeChart';
import { PoolSourcesSection } from '@/components/pools/PoolSourcesSection';
import { isCrosslink, isMainnet } from '@/lib/config';
import { PoolActivityChart } from '@/components/pools/PoolActivityChart';
import { FlowLegend } from '@/components/pools/FlowLegend';
import type { PoolOverviewData } from '@/components/pools/PoolOverviewHero';
import { ShieldedSupplyHero, ShieldedSupplySkeleton } from '@/components/pools/ShieldedSupplyHero';
import { Card, CardBody } from '@/components/ui/Card';
import { DataTable } from '@/components/ui';
import { ShieldFlowBadge } from '@/components/ShieldFlowBadge';
import { PostQuantumMark } from '@/components/PostQuantumMark';

const SECTIONS = [
  { id: 'overview', label: 'Overview' },
  { id: 'breakdown', label: 'Supply breakdown' },
  { id: 'activity', label: 'Transaction activity' },
  { id: 'flows', label: 'Public flows' },
  { id: 'sources', label: 'Sources' },
  { id: 'recent-flows', label: 'Recent transactions' },
  { id: 'methodology', label: 'Data & definitions' },
] as const;

interface RecentFlow {
  txid: string;
  flowType: string;
  amountZec: number | null;
  pool: string;
  blockTime: number;
  addresses?: string[];
}

function formatTimeAgo(unixSec: number): string {
  const diff = Math.max(0, Math.floor(Date.now() / 1000 - unixSec));
  if (diff < 60) return `${diff}s ago`;
  if (diff < 3600) return `${Math.floor(diff / 60)}m ago`;
  if (diff < 86400) return `${Math.floor(diff / 3600)}h ago`;
  return `${Math.floor(diff / 86400)}d ago`;
}

function RelatedPoolPages() {
  const links = [
    { href: '/turnstile', title: 'Turnstile tracker', description: 'Follow observable activity after ZEC leaves a shielded pool.' },
    { href: '/privacy', title: 'Privacy score', description: 'Explore shielded participation and the inputs to the privacy index.' },
    ...(!isCrosslink ? [{ href: '/ironwood', title: 'Ironwood migration', description: 'Track migration into the newest shielded pool.' }] : []),
    { href: '/network#issuance', title: 'Issuance & halving', description: 'Understand block subsidies and the remaining issuance schedule.' },
  ];
  return <nav aria-label="Related pool analytics" className="mt-10">
    <p className="text-caption font-mono text-muted mb-3">EXPLORE FURTHER</p>
    <div className="grid sm:grid-cols-2 xl:grid-cols-4 gap-3">{links.map(link => <Link key={link.href} href={link.href} className="rounded-lg border border-cipher-border p-4 hover:bg-glass-3 transition-colors">
      <span className="flex justify-between gap-3 text-sm font-mono text-secondary">{link.title}<span aria-hidden="true">→</span></span>
      <span className="block mt-2 text-xs leading-relaxed text-muted">{link.description}</span>
    </Link>)}</div>
  </nav>;
}

function RecentLargeFlows() {
  const { data, loading } = useApiQuery<RecentFlow[]>('/v1/transactions/shielded', { limit: 10, min_zec: 10 });
  const flows = Array.isArray(data) ? data : [];
  const status = loading ? 'loading' : Array.isArray(data) ? 'ready' : 'unavailable';

  return (
    <Card variant="glass">
      <CardBody>
        <SectionHeader
          label="RECENT_PUBLIC_FLOWS"
          actions={
            <Link
              href="/txs?type=shielded"
              className="inline-flex items-center gap-2 rounded-sm py-1 text-caption font-mono text-secondary underline-offset-4 transition-colors hover:text-primary hover:underline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-current"
            >
              View all shielded transactions <span aria-hidden="true">→</span>
            </Link>
          }
        />
        <p className="mb-5 text-xs leading-relaxed text-muted">Latest indexed shielding and deshielding flows of at least 10 ZEC.</p>
        <DataTable
          loading={status === 'loading'}
          skeletonRows={10}
          empty={<p className="p-6 text-xs text-muted" role="status">{status === 'unavailable' ? 'Recent public-flow data is temporarily unavailable.' : 'No matching public flows are available.'}</p>}
          bare
          columns={[
            { id: 'txid', header: 'Transaction', cell: (f: RecentFlow) => <HashLink value={f.txid} responsive copy={false} href={`/tx/${f.txid}`} /> },
            {
              id: 'type',
              header: 'Type',
              cell: (f: RecentFlow) => (
                f.flowType === 'shield' || f.flowType === 'deshield' ? (
                  <span className="inline-flex items-center gap-1.5">
                    <ShieldFlowBadge type={f.flowType === 'shield' ? 'shielding' : 'unshielding'} variant="full" />
                    <PostQuantumMark addresses={f.addresses} />
                  </span>
                ) : <span className="text-muted">{f.flowType || 'Unknown'}</span>
              ),
            },
            {
              id: 'pool',
              header: 'Pool',
              cell: (f) => <span className="font-mono text-xs text-muted capitalize">{f.pool}</span>,
            },
            {
              id: 'amount',
              header: 'Amount',
              align: 'right',
              cell: (f) => (
                <span className="font-mono text-xs tabular-nums text-primary">
                  {f.amountZec != null && Number.isFinite(f.amountZec) ? `${f.amountZec.toLocaleString(undefined, { maximumFractionDigits: 2 })} ZEC` : '—'}
                </span>
              ),
            },
            {
              id: 'time',
              header: 'Time',
              align: 'right',
              cell: (f) => (
                <span className="font-mono text-xs text-muted">
                  {f.blockTime ? formatTimeAgo(f.blockTime) : '—'}
                </span>
              ),
            },
          ]}
          rows={flows}
          rowKey={(f, i) => `${f.txid}-${i}`}
        />
        <FlowLegend className="mt-4 border-t border-glass-4 pt-4" />
      </CardBody>
    </Card>
  );
}

/** `liveSummary` is rendered on the server so the current figure is in the page HTML. */
export function PoolsClient({ liveSummary }: { liveSummary?: ReactNode }) {
  const { data: overview, loading } = useApiQuery<PoolOverviewData>('/v1/shielded-pools/overview', undefined, { refreshInterval: 300_000 });
  const nsmBurnedZec = (overview?.current?.nsmBurned ?? 0) / 1e8;
  const overviewStatus = loading ? 'loading' : overview?.current ? 'ready' : 'unavailable';

  return (
    <PoolCurrencyProvider><div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 sm:py-12">
      <PageHeader
        eyebrow="POOL_ANALYTICS"
        title="Zcash Shielded Pools"
        subtitle={<>
          <p>Supply held in shielded pools, transaction activity, and the public flows moving ZEC in and out.</p>
          {liveSummary}
        </>}
      />

      <PageSectionNav
        sections={isMainnet ? SECTIONS : SECTIONS.filter(section => section.id !== 'sources')}
        ariaLabel="Pool analytics sections"
        actions={
          <Link href="/turnstile" className="rounded-sm py-1 text-caption font-mono text-secondary underline-offset-4 transition-colors hover:text-primary hover:underline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-current">
            Turnstile Tracker <span aria-hidden="true">→</span>
          </Link>
        }
      />

      <section id="overview" className="scroll-mt-56 sm:scroll-mt-36 mb-14">
        {/* Keeps older /pools#supply links landing on the supply chart. */}
        <span id="supply" className="block scroll-mt-56 sm:scroll-mt-36" aria-hidden="true" />
        {overviewStatus === 'loading' ? (
          <ShieldedSupplySkeleton />
        ) : overviewStatus === 'ready' && overview ? (
          <ShieldedSupplyHero data={overview} />
        ) : (
          <Card variant="glass">
            <CardBody>
              <p className="py-12 text-center text-xs text-muted font-mono" role="status">
                Shielded-pool overview data is temporarily unavailable.
              </p>
            </CardBody>
          </Card>
        )}
      </section>

      <section id="activity" className="scroll-mt-56 sm:scroll-mt-36 mb-14">
        <PoolActivityChart />
      </section>

      <section id="flows" className="scroll-mt-56 sm:scroll-mt-36 mb-14">
        <FlowVolumeChart />
      </section>

      {/* The sources dataset is built on mainnet only. */}
      {isMainnet && (
        <section id="sources" className="scroll-mt-56 sm:scroll-mt-36 mb-14">
          <PoolSourcesSection />
        </section>
      )}

      <section id="recent-flows" className="scroll-mt-56 sm:scroll-mt-36 mb-14">
        <RecentLargeFlows />
      </section>

      <section id="methodology" className="scroll-mt-56 sm:scroll-mt-36">
        <details className="group rounded-lg border border-cipher-border overflow-hidden">
          <summary className="list-none cursor-pointer flex items-center justify-between gap-4 p-5 sm:p-6 hover:bg-glass-3">
            <span><span className="block text-sm font-mono text-primary">Data &amp; definitions</span><span className="block mt-2 text-xs text-muted">Supply denominators, snapshot coverage and what public flows can show.</span></span>
            <span className="text-muted group-open:rotate-90 transition-transform" aria-hidden="true">›</span>
          </summary>
          <div className="grid sm:grid-cols-2 gap-6 p-5 sm:p-6 border-t border-cipher-border text-xs leading-relaxed text-secondary">
            <div><h3 className="font-mono text-primary mb-2">Supply &amp; percentages</h3><p>The overview uses the latest indexed pool statistics. The 21M bar compares balances with the 21 million ZEC cap; the shielded percentage compares shielded balances with issued chain supply. Every row of the breakdown, including each pool, is a share of the 21M cap.</p><p className="mt-3">On mainnet, the ZEC/USD controls convert pool balances at the current ZEC quote, including historical snapshots. Unmined ZEC is not issued and is never assigned a USD value. They do not use historical exchange rates. Percentages and map proportions stay based on ZEC; public-flow charts and transaction amounts remain in ZEC. Quotes refresh every 30 seconds; USD is unavailable when the quote is missing or older than five minutes.</p><p className="mt-3">Transparent, shielded and lockboxes add up to total issued; not yet issued is the cap minus that total. Post-quantum is the part of transparent held in Bonsai coins, locked to hash-based keys; in the bar it is drawn slightly wider than its share so it stays visible. Lockboxes are chain supply minus transparent and shielded balances: the deferred development fund and, on mainnet from NU8 (block 3,685,000), the Future Dev and Legal Defense Fund (FDLDF, ZIP 1018). Neither can be spent until a future upgrade defines how. Historical snapshots do not split them.{nsmBurnedZec > 0 && <> The Network Sustainability Mechanism (ZIP 233) has removed {nsmBurnedZec.toLocaleString('en-US', { maximumFractionDigits: 1 })} ZEC from circulation, which counts as not yet issued.</>}</p></div>
            <div><h3 className="font-mono text-primary mb-2">History &amp; public flows</h3><p>The supply chart uses recorded daily snapshots. Hovering it shows that day’s totals; the supply breakdown and its bar follow only when the snapshot has a verified pool breakdown, otherwise they keep the latest values. Gaps are skipped and dates are shown in UTC.</p><p className="mt-3">Shielding and deshielding show public value entering and leaving pools. Net flow is inflow minus outflow; it is not a count of users or a measure of individual privacy. Pool balance changes can also include issuance and migrations. Fully shielded transfer amounts remain hidden.</p></div>
          </div>
        </details>
      </section>
      <RelatedPoolPages />
    </div></PoolCurrencyProvider>
  );
}
