import Link from 'next/link';
import { notFound } from 'next/navigation';
import { buildPageMetadata } from '@/lib/seo';
import { PageHeader } from '@/components/ui/SectionHeader';
import { Card, CardBody } from '@/components/ui/Card';
import { EntityLogo } from '@/components/EntityLogo';
import { ExchangeFlowChart } from '@/components/exchanges/ExchangeFlowChart';
import { isMainnet } from '@/lib/config';
import { getApiUrl } from '@/lib/api-config';
import { readApiResponse } from '@/lib/api-client';
import { fetchWithDeadline } from '@/lib/server-fetch';
import {
  EXCHANGE_ENTITIES, EXCHANGE_WINDOWS, HEADLINE_IDS, type DailyResponse, type ExchangeWindow,
  chartBuckets, entityById, exactZec, formatZec, parseSelection, selectionHref, sumDays, totalsOf, windowRange,
} from '@/lib/exchange-flows-view';

export const revalidate = 60;

const TITLE = 'ZEC Exchange Flows: Deposits and Withdrawals | ZecBlock';
const DESCRIPTION = 'Daily ZEC deposits into and withdrawals out of labelled exchange wallets, by exchange, with the largest movements linked to their transactions.';
const WINDOW_LABEL: Record<ExchangeWindow, string> = { '7d': '7D', '30d': '30D', '90d': '90D', '1y': '1Y', all: 'All' };

type Search = Promise<Record<string, string | string[] | undefined>>;

export async function generateMetadata({ searchParams }: { searchParams: Search }) {
  const query = await searchParams;
  // Only the default view is indexable; window and exchange variants canonicalize to it.
  return buildPageMetadata({ title: TITLE, description: DESCRIPTION, path: '/exchanges', networks: ['mainnet'], index: Object.keys(query).length === 0 });
}

interface FlowEvent {
  txid: string; entity: string; entityName: string; direction: 'deposit' | 'withdrawal'; amountZat: string;
  blockHeight: number; blockTime: number; date: string; counterparty: 'transparent' | 'shielded' | 'mixed';
}
interface EventsResponse { status: 'ok' | 'stale'; events: FlowEvent[]; coverage: { range: 'complete' | 'partial' | 'none' } }

const API = getApiUrl();
async function read<T>(path: string): Promise<T | null> {
  try {
    const res = await fetchWithDeadline(`${API}${path}`, { next: { revalidate: 60 } }, 4_000);
    if (!res.ok) return null;
    return (await readApiResponse<T>(res)).data;
  } catch (error) {
    console.error('[exchanges] read failed:', path.split('?')[0], error instanceof Error ? error.message : error);
    return null;
  }
}

const COUNTERPARTY: Record<FlowEvent['counterparty'], string> = { transparent: 'Transparent', shielded: 'Shielded', mixed: 'Mixed' };

export default async function ExchangesPage({ searchParams }: { searchParams: Search }) {
  const selection = parseSelection(await searchParams);
  if (!selection) notFound();
  const { window, exchange } = selection;

  if (!isMainnet) {
    return (
      <div className="min-h-screen py-8 sm:py-12 px-4">
        <div className="max-w-3xl mx-auto card text-center py-12">
          <h1 className="type-page font-sans text-primary mb-4">Exchange Flows Available on Mainnet Only</h1>
          <p className="text-muted mb-6">Exchange wallets are labelled on Zcash mainnet only.</p>
          <a href="https://zecblock.com/exchanges" className="btn btn-md btn-primary">View on Mainnet</a>
        </div>
      </div>
    );
  }

  const { from, to } = windowRange(window);
  const range = `from=${from}&to=${to}`;
  const [perEntity, events] = await Promise.all([
    Promise.all(EXCHANGE_ENTITIES.map(e => read<DailyResponse>(`/v1/exchange-flows/daily?entity=${e.id}&${range}`))),
    read<EventsResponse>(`/v1/exchange-flows/events?entity=${exchange ?? 'all'}&sort=amount&limit=${exchange ? 10 : 25}&${range}`),
  ]);
  const daily = new Map(EXCHANGE_ENTITIES.map((e, i) => [e.id, perEntity[i]]));
  const selected = exchange ? entityById(exchange)! : null;
  const headlineSeries = (selected ? [selected.id] : HEADLINE_IDS).map(id => daily.get(id)).filter((d): d is DailyResponse => d != null);
  const available = headlineSeries.length === (selected ? 1 : HEADLINE_IDS.length);
  const days = available ? sumDays(headlineSeries.map(d => d.days)) : [];
  const totals = totalsOf(days);
  const chart = chartBuckets(days);
  const sample = headlineSeries[0];
  const stale = headlineSeries.some(d => d.status === 'stale');
  const coveredFrom = days.find(d => d.coverage !== 'none')?.date;
  const largest = (events?.events ?? []).filter(e => selected || e.entity !== 'hyperunit').slice(0, 10);
  const subject = selected ? selected.name : 'labelled exchanges';

  const rows = EXCHANGE_ENTITIES.map(e => ({ entity: e, data: daily.get(e.id) ?? null, totals: daily.get(e.id) ? totalsOf(daily.get(e.id)!.days) : null }))
    .sort((a, b) => Number((b.totals?.depositsZat ?? BigInt(0)) + (b.totals?.withdrawalsZat ?? BigInt(0)) - ((a.totals?.depositsZat ?? BigInt(0)) + (a.totals?.withdrawalsZat ?? BigInt(0)))));
  const tableRows = [...rows.filter(r => r.entity.kind !== 'bridge'), ...rows.filter(r => r.entity.kind === 'bridge')];

  return (
    <div className="min-h-screen py-8 sm:py-12 px-4">
      <div className="max-w-7xl mx-auto space-y-6">
        <PageHeader
          eyebrow="EXCHANGES"
          title={selected ? `${selected.name} ZEC Flows` : 'ZEC Exchange Flows'}
          subtitle={<span className="text-muted">
            ZEC moving into and out of {subject}, classified transaction by transaction. Only labelled transparent wallets
            count, so every figure is a floor, not a measure of reserves.
          </span>}
        />

        <nav aria-label="Flow window and exchange" className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
          <div role="group" aria-label="Window" className="filter-group self-start">
            {EXCHANGE_WINDOWS.map(w => (
              <Link key={w} href={selectionHref(w, exchange)} aria-current={w === window ? 'page' : undefined}
                className={`filter-btn ${w === window ? 'filter-btn-active' : ''}`} prefetch={false}>{WINDOW_LABEL[w]}</Link>
            ))}
          </div>
          <div role="group" aria-label="Exchange" className="filter-group flex-wrap self-start">
            <Link href={selectionHref(window, null)} aria-current={!exchange ? 'page' : undefined}
              className={`filter-btn ${!exchange ? 'filter-btn-active' : ''}`} prefetch={false}>All</Link>
            {EXCHANGE_ENTITIES.filter(e => e.kind !== 'bridge').map(e => (
              <Link key={e.id} href={selectionHref(window, e.id)} aria-current={e.id === exchange ? 'page' : undefined}
                className={`filter-btn ${e.id === exchange ? 'filter-btn-active' : ''}`} prefetch={false}>{e.name}</Link>
            ))}
          </div>
        </nav>

        {!available ? (
          <Card><CardBody>
            <p className="text-secondary">Exchange flow data is temporarily unavailable. Nothing is shown rather than a zero.</p>
          </CardBody></Card>
        ) : (
          <>
            <p className="text-caption text-muted">
              UTC days {coveredFrom ?? from} to {to}; today counts through block {sample?.coverage.throughHeight.toLocaleString('en-US')}.
              {stale && ' These figures are being refreshed and may change.'}
              {totals.uncoveredDays > 0 && ` ${totals.uncoveredDays} day${totals.uncoveredDays === 1 ? '' : 's'} before coverage starts are left out.`}
            </p>

            <div className="grid gap-4 sm:grid-cols-3">
              {[
                { label: 'In', value: formatZec(totals.depositsZat), exact: exactZec(totals.depositsZat), note: `${totals.deposits.toLocaleString('en-US')} deposits` },
                { label: 'Out', value: formatZec(totals.withdrawalsZat), exact: exactZec(totals.withdrawalsZat), note: `${totals.withdrawals.toLocaleString('en-US')} withdrawals` },
                { label: 'Net', value: formatZec(totals.netZat, { signed: true }), exact: exactZec(totals.netZat), note: totals.netZat >= BigInt(0) ? 'More ZEC went in than came out' : 'More ZEC came out than went in' },
              ].map(m => (
                <Card key={m.label}><CardBody>
                  <p className="text-caption text-muted">{m.label}</p>
                  <p className="font-mono text-2xl tabular-nums mt-1" title={m.exact}>{m.value}</p>
                  <p className="text-caption text-muted mt-1">{m.note}</p>
                </CardBody></Card>
              ))}
            </div>

            <Card><CardBody>
              <h2 className="chart-title mb-4">In and out, by {chart.granularity}</h2>
              <ExchangeFlowChart buckets={chart.buckets} granularity={chart.granularity} />
            </CardBody></Card>
          </>
        )}

        {!selected && (
          <Card><CardBody>
            <h2 className="chart-title mb-4">By exchange</h2>
            <div className="overflow-x-auto -mx-4 sm:mx-0">
              <table className="w-full min-w-[560px] text-sm">
                <thead><tr className="text-left text-caption text-muted border-b border-cipher-border">
                  <th className="py-2 px-4 sm:px-2 font-normal">Exchange</th>
                  <th className="py-2 px-2 font-normal text-right">In</th>
                  <th className="py-2 px-2 font-normal text-right">Out</th>
                  <th className="py-2 px-4 sm:px-2 font-normal text-right">Net</th>
                </tr></thead>
                <tbody>
                  {tableRows.map(({ entity, totals: t }, i) => (
                    <tr key={entity.id} className={`border-b border-cipher-border/50 ${entity.kind === 'bridge' && tableRows[i - 1]?.entity.kind !== 'bridge' ? 'border-t-2' : ''}`}>
                      <td className="py-2 px-4 sm:px-2">
                        <span className="inline-flex items-center gap-2">
                          <EntityLogo label={entity.name} category={entity.kind === 'bridge' ? 'bridge' : 'exchange'} />
                          {entity.kind === 'bridge'
                            ? <span>{entity.name} <span className="text-caption text-muted">bridge custody, not in the totals · <Link href="/crosschain" className="hover:underline">cross-chain</Link></span></span>
                            : <Link href={selectionHref(window, entity.id)} className="hover:underline" prefetch={false}>{entity.name}</Link>}
                          {entity.kind === 'custody' && <span className="text-caption text-muted">custody</span>}
                        </span>
                      </td>
                      {t ? <>
                        <td className="py-2 px-2 text-right font-mono tabular-nums" title={exactZec(t.depositsZat)}>{formatZec(t.depositsZat)}</td>
                        <td className="py-2 px-2 text-right font-mono tabular-nums" title={exactZec(t.withdrawalsZat)}>{formatZec(t.withdrawalsZat)}</td>
                        <td className={`py-2 px-4 sm:px-2 text-right font-mono tabular-nums ${t.netZat < BigInt(0) ? 'text-muted' : ''}`} title={exactZec(t.netZat)}>{formatZec(t.netZat, { signed: true })}</td>
                      </> : <td colSpan={3} className="py-2 px-4 sm:px-2 text-right text-muted">Unavailable</td>}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </CardBody></Card>
        )}

        <Card><CardBody>
          <h2 className="chart-title mb-1">Largest movements</h2>
          <p className="text-caption text-muted mb-4">The largest single deposits and withdrawals {selected ? `at ${selected.name}` : 'at labelled exchanges'} in this window.</p>
          {events == null ? (
            <p className="text-secondary">Movements are temporarily unavailable.</p>
          ) : largest.length === 0 ? (
            <p className="text-secondary">{events.coverage.range === 'complete' ? 'No movements in this window.' : 'No classified movements in the covered part of this window.'}</p>
          ) : (
            <div className="overflow-x-auto -mx-4 sm:mx-0">
              <table className="w-full min-w-[620px] text-sm">
                <thead><tr className="text-left text-caption text-muted border-b border-cipher-border">
                  <th className="py-2 px-4 sm:px-2 font-normal">Day</th>
                  <th className="py-2 px-2 font-normal">Exchange</th>
                  <th className="py-2 px-2 font-normal text-right">ZEC</th>
                  <th className="py-2 px-2 font-normal">Other side</th>
                  <th className="py-2 px-4 sm:px-2 font-normal">Transaction</th>
                </tr></thead>
                <tbody>
                  {largest.map(e => (
                    <tr key={`${e.txid}-${e.entity}-${e.direction}`} className="border-b border-cipher-border/50">
                      <td className="py-2 px-4 sm:px-2 font-mono tabular-nums text-muted">{e.date}</td>
                      <td className="py-2 px-2">{e.entityName}</td>
                      <td className="py-2 px-2 text-right font-mono tabular-nums" title={exactZec(e.amountZat)}>
                        {e.direction === 'deposit' ? 'In ' : 'Out '}{formatZec(BigInt(e.amountZat))}
                      </td>
                      <td className="py-2 px-2 text-muted">{COUNTERPARTY[e.counterparty]}</td>
                      <td className="py-2 px-4 sm:px-2 font-mono">
                        <Link href={`/tx/${e.txid}`} className="text-cipher-gold hover:underline" prefetch={false} aria-label={`Transaction ${e.txid}`}>
                          {e.txid.slice(0, 6)}…{e.txid.slice(-6)}
                        </Link>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardBody></Card>

        <Card><CardBody className="space-y-2 text-sm text-secondary">
          <h2 className="chart-title">How this is counted</h2>
          <p>A deposit is a transaction that pays a labelled exchange wallet without spending from it; a withdrawal spends only from that exchange&apos;s wallets. Moves between an exchange&apos;s own wallets, change, and transactions between two labelled entities are left out, so nothing is counted twice.</p>
          <p>Only labelled transparent addresses count. Unlabelled wallets and shielded activity that never touches a labelled address are invisible, so the real totals are higher. The same data is on the <Link href="/docs#exchange-flows-daily" className="text-cipher-gold hover:underline">API</Link> and the <Link href="/docs/mcp" className="text-cipher-gold hover:underline">MCP server</Link>. For swaps to other chains, see <Link href="/crosschain" className="text-cipher-gold hover:underline">cross-chain swaps</Link>.</p>
        </CardBody></Card>
      </div>
    </div>
  );
}
