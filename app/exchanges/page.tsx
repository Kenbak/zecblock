import Link from 'next/link';
import { notFound } from 'next/navigation';
import { buildPageMetadata } from '@/lib/seo';
import { PageHeader } from '@/components/ui/SectionHeader';
import { Card, CardBody } from '@/components/ui/Card';
import { EntityLogo } from '@/components/EntityLogo';
import { ExchangeFlowChart } from '@/components/exchanges/ExchangeFlowChart';
import { ExchangeBubbles, type BubbleDatum } from '@/components/exchanges/ExchangeBubbles';
import { ExchangeHeatmap, type HeatRow } from '@/components/exchanges/ExchangeHeatmap';
import { ExchangeTraces } from '@/components/exchanges/ExchangeTraces';
import { ExchangeBalanceChart } from '@/components/exchanges/ExchangeBalanceChart';
import { isMainnet } from '@/lib/config';
import { getApiUrl } from '@/lib/api-config';
import { readApiResponse } from '@/lib/api-client';
import { fetchWithDeadline } from '@/lib/server-fetch';
import {
  EXCHANGE_ENTITIES, EXCHANGE_WINDOWS, HEADLINE_IDS, WITHDRAWAL_TRACE, type BalancesResponse, type DailyResponse, type ExchangeWindow, type PriceMap, type TracesResponse,
  balanceBuckets, balanceChange, formatShare, roundsToZeroZec, sumTraces, traceShares, unclassifiedChange,
  chartBuckets, entityById, exactZec, formatSignedUSD, formatUSD, formatZec, parseSelection, selectionHref, sumDays, totalsOf, usdAt, usdOf, windowRange,
} from '@/lib/exchange-flows-view';

export const revalidate = 60;

const TITLE = 'ZEC Exchange Flows: Deposits and Withdrawals | ZecBlock';
const DESCRIPTION = 'Daily ZEC deposits into and withdrawals out of labelled exchange wallets, by exchange, with the largest movements linked to their transactions.';
const WINDOW_LABEL: Record<ExchangeWindow, string> = { '7d': '7D', '30d': '30D', '90d': '90D', '1y': '1Y', all: 'All' };
// Smallest /v1/valuation/history period holding every completed day of the window.
const PRICE_PERIOD: Record<ExchangeWindow, string> = { '7d': '30d', '30d': '30d', '90d': '90d', '1y': '1y', all: 'all' };

type Search = Promise<Record<string, string | string[] | undefined>>;

export async function generateMetadata({ searchParams }: { searchParams: Search }) {
  const query = await searchParams;
  // Only the default view is indexable; window and exchange variants canonicalize to it.
  return buildPageMetadata({ title: TITLE, description: DESCRIPTION, path: '/exchanges', networks: ['mainnet'], index: Object.keys(query).length === 0 });
}

interface FlowEvent {
  txid: string; entity: string; entityName: string; direction: 'deposit' | 'withdrawal'; amountZat: string;
  blockHeight: number; blockTime: number; date: string; counterparty: 'transparent' | 'shielded' | 'post_quantum' | 'mixed';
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

const COUNTERPARTY: Record<FlowEvent['counterparty'], string> = { transparent: 'Transparent', shielded: 'Shielded', post_quantum: 'Post-quantum', mixed: 'Mixed' };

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
  const [perEntity, events, history, spot, traces, balances] = await Promise.all([
    Promise.all(EXCHANGE_ENTITIES.map(e => read<DailyResponse>(`/v1/exchange-flows/daily?entity=${e.id}&${range}`))),
    read<EventsResponse>(`/v1/exchange-flows/events?entity=${exchange ?? 'exchanges'}&sort=amount&limit=10&${range}`),
    read<{ points: { date: string; priceUsd: number | null }[] }>(`/v1/valuation/history?period=${PRICE_PERIOD[window]}`),
    read<{ price: number | null }>('/v1/network/price'),
    read<TracesResponse>(`/v1/exchange-flows/traces?entity=${exchange ?? 'all'}&${range}`),
    read<BalancesResponse>(`/v1/exchange-flows/balances?entity=${exchange ?? 'exchanges'}&${range}`),
  ]);
  // Each completed UTC day is valued at that day's close; today, still open, at the spot price.
  const prices: PriceMap = new Map((history?.points ?? []).flatMap(p => (p.priceUsd && p.priceUsd > 0 ? [[p.date, p.priceUsd] as const] : [])));
  if (spot?.price && spot.price > 0) prices.set(to, spot.price);
  const daily = new Map(EXCHANGE_ENTITIES.map((e, i) => [e.id, perEntity[i]]));
  const selected = exchange ? entityById(exchange)! : null;
  const headlineIds = selected ? [selected.id] : HEADLINE_IDS;
  const headlineSeries = headlineIds.map(id => daily.get(id)).filter((d): d is DailyResponse => d != null);
  const available = headlineSeries.length === headlineIds.length;
  const days = available ? sumDays(headlineSeries.map(d => d.days)) : [];
  const totals = totalsOf(days);
  const chart = chartBuckets(days);
  const sample = headlineSeries[0];
  const stale = headlineSeries.some(d => d.status === 'stale');
  const coveredFrom = days.find(d => d.coverage !== 'none')?.date;
  // The hub sums the headline set (Hyperunit excluded, as in the totals); one exchange is its own row.
  const traceSums = sumTraces(traces?.byEntity ?? null, headlineIds);
  // Share of traced withdrawals shielded directly or within the window; null when nothing traced.
  const shieldedAfter = (id: string) => {
    const one = sumTraces(traces?.byEntity ?? null, [id]);
    if (!one) return null;
    const { total, parts } = traceShares(one.withdrawals, WITHDRAWAL_TRACE);
    return total > BigInt(0) ? parts[0].share : null;
  };
  const largest = events?.events ?? [];
  const held = balances ? balanceChange(balances.days) : null;
  const unclassified = balances && balances.entity === (exchange ?? 'exchanges') &&
    available && selected?.kind !== 'bridge' && days[0]?.date === from && days.at(-1)?.date === to &&
    headlineSeries.every((d, i) => d.entity === headlineIds[i] && d.labelVersion === balances.labelVersion)
    ? unclassifiedChange(balances.days, days) : null;
  const heldChart = balances ? balanceBuckets(balances.days) : null;
  const heldBy = new Map((balances?.byEntity ?? []).map(b => [b.id, b.balanceZat == null ? null : BigInt(b.balanceZat)]));
  const subject = selected ? selected.name : 'labelled exchanges';

  const rows = EXCHANGE_ENTITIES.map(e => ({ entity: e, data: daily.get(e.id) ?? null, totals: daily.get(e.id) ? totalsOf(daily.get(e.id)!.days) : null }))
    .sort((a, b) => Number((b.totals?.depositsZat ?? BigInt(0)) + (b.totals?.withdrawalsZat ?? BigInt(0)) - ((a.totals?.depositsZat ?? BigInt(0)) + (a.totals?.withdrawalsZat ?? BigInt(0)))));
  const tableRows = [...rows.filter(r => r.entity.kind !== 'bridge'), ...rows.filter(r => r.entity.kind === 'bridge')]
    .map(r => ({ ...r, usd: r.data ? usdOf(r.data.days, prices) : null }));
  const usd = usdOf(days, prices);
  const usdNote = usd.unpricedDays ? ` · ${usd.unpricedDays} day${usd.unpricedDays === 1 ? '' : 's'} without a price left out` : '';
  const zecOf = (z: bigint) => Number(z) / 1e8;
  const bubbles: BubbleDatum[] = tableRows.filter(r => r.totals).map(r => ({
    entity: r.entity, href: selectionHref(window, r.entity.kind === 'bridge' ? null : r.entity.id),
    inZec: zecOf(r.totals!.depositsZat), outZec: zecOf(r.totals!.withdrawalsZat),
    inUsd: r.usd?.inUsd ?? null, outUsd: r.usd?.outUsd ?? null,
  }));
  const heatGranularity = chart.granularity;
  const heatRows: HeatRow[] = tableRows.filter(r => r.data).map(r => ({
    entity: r.entity, href: selectionHref(window, r.entity.kind === 'bridge' ? null : r.entity.id), buckets: chartBuckets(r.data!.days).buckets,
  }));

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
                { label: `Into ${selected ? selected.name : 'exchanges'}`, value: formatZec(totals.depositsZat), exact: exactZec(totals.depositsZat), usd: prices.size ? formatUSD(usd.inUsd) : null,
                  note: `${totals.deposits.toLocaleString('en-US')} deposits`, tone: 'text-cipher-orange' },
                { label: `Out of ${selected ? selected.name : 'exchanges'}`, value: formatZec(totals.withdrawalsZat), exact: exactZec(totals.withdrawalsZat), usd: prices.size ? formatUSD(usd.outUsd) : null,
                  note: `${totals.withdrawals.toLocaleString('en-US')} withdrawals`, tone: 'text-cipher-green' },
                { label: 'Net in', value: formatZec(totals.netZat, { signed: true }), exact: exactZec(totals.netZat),
                  usd: prices.size ? formatSignedUSD(usd.netUsd) : null,
                  note: totals.netZat > BigInt(0) ? `More ZEC went into ${selected ? selected.name : 'exchanges'} than came out` : totals.netZat < BigInt(0) ? `More ZEC came out of ${selected ? selected.name : 'exchanges'} than went in` : 'As much ZEC went in as came out',
                  tone: totals.netZat > BigInt(0) ? 'text-cipher-orange' : totals.netZat < BigInt(0) ? 'text-cipher-green' : '' },
              ].map(m => (
                <Card key={m.label}><CardBody>
                  <p className="text-caption text-muted">{m.label}</p>
                  <p className={`font-mono text-2xl tabular-nums mt-1 ${m.tone}`} title={m.exact}>{m.value}</p>
                  {m.usd && <p className="font-mono text-sm tabular-nums text-secondary mt-0.5" title="Each day valued at that day's ZEC close">{m.usd}</p>}
                  <p className="text-caption text-muted mt-1">{m.note}</p>
                </CardBody></Card>
              ))}
            </div>
            {prices.size > 0 && <p className="text-caption text-muted -mt-3">USD values each day&apos;s flow at that day&apos;s ZEC close; today uses the current price{usdNote}.</p>}

            <div className={`grid gap-6 ${selected ? '' : 'lg:grid-cols-5'}`}>
              {!selected && (
                <Card className="lg:col-span-2"><CardBody>
                  <h2 className="chart-title mb-1">Where ZEC moved</h2>
                  <p className="text-caption text-muted mb-3">Size is ZEC moved. Orange: more went in than came out; green: more came out. Select an exchange to open it.</p>
                  <ExchangeBubbles data={bubbles} />
                </CardBody></Card>
              )}
              <Card className={selected ? '' : 'lg:col-span-3'}><CardBody>
                <h2 className="chart-title mb-4">In and out, by {chart.granularity}</h2>
                <ExchangeFlowChart buckets={chart.buckets} granularity={chart.granularity} />
              </CardBody></Card>
            </div>

            {held && heldChart && (
              <Card><CardBody>
                <h2 className="chart-title mb-1">ZEC held</h2>
                <p className="text-caption text-muted mb-3">At {selected ? `${selected.name}'s` : 'exchanges\''} labelled wallets, end of each UTC {heldChart.granularity}. A floor, not reserves.</p>
                <p className="flex flex-wrap items-baseline gap-x-3 gap-y-1 mb-3">
                  <span className="font-mono text-2xl tabular-nums text-primary" title={exactZec(held.lastZat)}>{formatZec(held.lastZat)}</span>
                  {held.firstZat > BigInt(0) && <span className={`font-mono text-sm tabular-nums ${held.changeZat > BigInt(0) ? 'text-cipher-orange' : held.changeZat < BigInt(0) ? 'text-cipher-green' : 'text-secondary'}`}
                    title={`${exactZec(held.changeZat)} since ${held.firstDate}`}>
                    {formatZec(held.changeZat, { signed: true })} since {held.firstDate}
                  </span>}
                </p>
                {unclassified && !roundsToZeroZec(unclassified.zat) && (
                  <p className="text-caption text-muted mb-3">
                    Moved, not classified: <span className="font-mono tabular-nums text-secondary whitespace-nowrap" title={exactZec(unclassified.zat)}>{formatZec(unclassified.zat, { signed: true })}</span> net through <span className="whitespace-nowrap">{unclassified.lastDate} UTC</span>
                  </p>
                )}
                <ExchangeBalanceChart points={heldChart.points} granularity={heldChart.granularity} subject={selected ? selected.name : 'exchange'} />
              </CardBody></Card>
            )}

            {traces && (
              <Card><CardBody>
                <h2 className="chart-title mb-1">What happened next</h2>
                <p className="text-caption text-muted mb-4">Each {selected ? selected.name : 'exchange'} transaction, followed one step.</p>
                {traceSums
                  ? <ExchangeTraces sums={traceSums} windowDays={traces.windowDays} />
                  : <p className="text-secondary">Part of this window is outside the classified history, so what happened next is unknown.</p>}
              </CardBody></Card>
            )}

            {!selected && heatRows.length > 0 && (
              <Card><CardBody>
                <h2 className="chart-title mb-1">Net in by exchange, by {heatGranularity}</h2>
                <p className="text-caption text-muted mb-4">Each square is one exchange on one {heatGranularity}. Hover for the amounts.</p>
                <ExchangeHeatmap rows={heatRows} granularity={heatGranularity} />
              </CardBody></Card>
            )}
          </>
        )}

        {!selected && (
          <Card><CardBody>
            <h2 className="chart-title mb-4">By exchange</h2>
            <div className="overflow-x-auto -mx-4 sm:mx-0">
              <table className="w-full min-w-[640px] text-sm">
                <thead><tr className="text-left text-caption text-muted border-b border-cipher-border">
                  <th className="py-2 px-4 sm:px-2 font-normal">Exchange</th>
                  <th className="py-2 px-2 font-normal text-right">In</th>
                  <th className="py-2 px-2 font-normal text-right">Out</th>
                  <th className="py-2 px-2 font-normal text-right">Net in</th>
                  <th className="py-2 px-2 font-normal text-right" title="ZEC at the exchange's labelled wallets at the end of this window">Held</th>
                  <th className="py-2 px-4 sm:px-2 font-normal text-right" title="Share of traced ZEC withdrawn directly into a shielded pool or shielded by the recipient within 7 days">Shielded ≤7d</th>
                </tr></thead>
                <tbody>
                  {tableRows.map(({ entity, totals: t, usd: u }, i) => (
                    <tr key={entity.id} className={`border-b border-cipher-border/50 ${entity.kind === 'bridge' && tableRows[i - 1]?.entity.kind !== 'bridge' ? 'border-t-2' : ''}`}>
                      <td className="py-2 px-4 sm:px-2">
                        <span className="inline-flex items-center gap-2">
                          <EntityLogo label={entity.name} category={entity.kind === 'bridge' ? 'bridge' : 'exchange'} logoUrl={`/brands/entities/${entity.logo}`} />
                          {entity.kind === 'bridge'
                            ? <span>{entity.name} <span className="text-caption text-muted">bridge custody, not in the totals · <Link href="/crosschain" className="hover:underline">cross-chain</Link></span></span>
                            : <Link href={selectionHref(window, entity.id)} className="hover:underline" prefetch={false}>{entity.name}</Link>}
                          {entity.kind === 'custody' && <span className="text-caption text-muted">custody</span>}
                        </span>
                      </td>
                      {t ? <>
                        <td className="py-2 px-2 text-right font-mono tabular-nums" title={exactZec(t.depositsZat)}>
                          {formatZec(t.depositsZat)}{u && prices.size > 0 && <span className="block text-caption text-muted">{formatUSD(u.inUsd)}</span>}
                        </td>
                        <td className="py-2 px-2 text-right font-mono tabular-nums" title={exactZec(t.withdrawalsZat)}>
                          {formatZec(t.withdrawalsZat)}{u && prices.size > 0 && <span className="block text-caption text-muted">{formatUSD(u.outUsd)}</span>}
                        </td>
                        <td className={`py-2 px-2 text-right font-mono tabular-nums ${t.netZat > BigInt(0) ? 'text-cipher-orange' : t.netZat < BigInt(0) ? 'text-cipher-green' : ''}`} title={exactZec(t.netZat)}>
                          {formatZec(t.netZat, { signed: true })}{u && prices.size > 0 && <span className="block text-caption text-muted">{formatSignedUSD(u.netUsd)}</span>}
                        </td>
                        <td className="py-2 px-2 text-right font-mono tabular-nums text-secondary">
                          {(() => { const h = heldBy.get(entity.id); return h == null ? '—' : <span title={exactZec(h)}>{formatZec(h)}</span>; })()}
                        </td>
                        <td className="py-2 px-4 sm:px-2 text-right font-mono tabular-nums text-secondary">
                          {(() => { const s = shieldedAfter(entity.id); return s == null ? '—' : formatShare(s); })()}
                        </td>
                      </> : <td colSpan={5} className="py-2 px-4 sm:px-2 text-right text-muted">Unavailable</td>}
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
                  <th className="py-2 px-2 font-normal text-right">USD</th>
                  <th className="py-2 px-2 font-normal">Other side</th>
                  <th className="py-2 px-4 sm:px-2 font-normal">Transaction</th>
                </tr></thead>
                <tbody>
                  {largest.map(e => (
                    <tr key={`${e.txid}-${e.entity}-${e.direction}`} className="border-b border-cipher-border/50">
                      <td className="py-2 px-4 sm:px-2 font-mono tabular-nums text-muted">{e.date}</td>
                      <td className="py-2 px-2">{e.entityName}</td>
                      <td className={`py-2 px-2 text-right font-mono tabular-nums ${e.direction === 'deposit' ? 'text-cipher-orange' : 'text-cipher-green'}`} title={exactZec(e.amountZat)}>
                        {e.direction === 'deposit' ? 'In ' : 'Out '}{formatZec(BigInt(e.amountZat))}
                      </td>
                      <td className="py-2 px-2 text-right font-mono tabular-nums text-secondary">
                        {(() => { const v = usdAt(e.amountZat, e.date, prices); return v == null ? '—' : formatUSD(v); })()}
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
          <p>A deposit is a transaction that pays a labelled exchange wallet without spending from it; a withdrawal spends only from that exchange&apos;s wallets. Moves between an exchange&apos;s own wallets and change are left out. Net in is deposits minus withdrawals: positive means more ZEC went into exchanges, as in our bot&apos;s posts.</p>
          <p>“Moved, not classified” includes fees and the net effect of transactions excluded from In and Out because they mix exchange and unlabelled inputs or move ZEC between two labelled exchanges.</p>
          <p>Held is the balance of the labelled wallets at the end of each UTC day: everything they received minus everything they spent, including moves between an exchange&apos;s own wallets and to other exchanges. It counts only the wallets we have labelled, so it is a floor, not the exchange&apos;s reserves, and labelling a new wallet adds its whole history.</p>
          <p>What happened next follows each transaction one step. Most exchange withdrawals go to transparent addresses. A few go straight into a shielded pool. Both direct withdrawals into a pool and ZEC shielded by the recipient within 7 days count as shielded. ZEC spent onward transparently counts as moved on, and unspent ZEC as held. A deposit is split by the coins that funded it. We do not follow later hops.</p>
          <p>Deposits are often read as coins heading to market and withdrawals as coins moving to self-custody. That is a tendency, not proof: a deposit can be for trading into another coin or collateral, and custody services such as Coinbase Prime and Grayscale hold ZEC rather than trade it.</p>
          <p>Only labelled transparent addresses count. Unlabelled wallets and shielded activity that never touches a labelled address are invisible, so the real totals are higher. The same data is on the <Link href="/docs#exchange-flows-daily" className="text-cipher-gold hover:underline">API</Link> and the <Link href="/docs/mcp" className="text-cipher-gold hover:underline">MCP server</Link>. For swaps to other chains, see <Link href="/crosschain" className="text-cipher-gold hover:underline">cross-chain swaps</Link>.</p>
        </CardBody></Card>
      </div>
    </div>
  );
}
