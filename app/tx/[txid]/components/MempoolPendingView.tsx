'use client';

import { useEffect, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { CURRENCY, isCrosslink } from '@/lib/config';
import { getNetworkLabel } from '@/lib/network';
import { useApiQuery } from '@/hooks/useApiQuery';
import { Card, CardBody } from '@/components/ui/Card';
import { Badge, StatusBadge } from '@/components/ui/Badge';
import { TxTypeBadge, TX_CATEGORY_CONFIG, type TxCategory } from '@/components/ui/TxTypeBadge';
import { RedactedAmount } from '@/components/ui/RedactedAmount';
import { NetworkIcon } from '@/components/icons/common';
import { FlowChain, type FlowNode } from './FlowChain';
import { formatWait, waitVerdict, type ConfirmationWaits } from '@/lib/confirmation-waits';

/** Shape of `/v1/mempool/:txid` → `transaction` (server/api/routes/transactions/tx-mempool.js). */
export interface MempoolTx {
  txid?: string;
  size?: number;
  type?: 'transparent' | 'shielded' | 'mixed';
  version?: number;
  vinCount?: number;
  voutCount?: number;
  bonsaiInputs?: number;
  bonsaiOutputs?: number;
  saplingSpendCount?: number;
  saplingOutputCount?: number;
  orchardActions?: number;
  ironwoodActions?: number;
  totalOutput?: number;
  outputs?: Array<{ address: string | null; value: number; bonsai?: boolean }>;
  /** Earliest live receipt by ZecBlock's own nodes (ISO), or null when none recorded it arriving. */
  firstReceivedAt?: string | null;
}

interface MempoolPendingViewProps {
  txid: string;
  mempoolTx: MempoolTx;
  /** Left the mempool, not yet indexed: almost certainly mined into a block. */
  mempoolConfirming: boolean;
}

// The page re-checks the mempool and the indexer on this cadence (useTransactionPage).
const POLL_SECONDS = 5;
const MAX_DESTINATIONS = 3;

const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString()} ${n === 1 ? one : many}`;

function poolNode(category: TxCategory, label: string): FlowNode {
  const { color, icon } = TX_CATEGORY_CONFIG[category];
  return { kind: 'pool', label, color, icon };
}

/** Same pool order the confirmed page uses: newest pool first. */
function activeShieldedCategory(tx: MempoolTx): TxCategory {
  if (tx.ironwoodActions) return 'ironwood';
  if (tx.orchardActions) return 'orchard';
  if (tx.saplingSpendCount || tx.saplingOutputCount) return 'sapling';
  return 'shielded';
}

function typeCategory(tx: MempoolTx): TxCategory {
  if (tx.type === 'mixed') return 'mixed';
  if (tx.type === 'shielded') return activeShieldedCategory(tx);
  return 'transparent';
}

/**
 * Pending transactions have no prevout data yet, so the source side shows
 * what the node does report — input counts per pool — instead of addresses.
 * Orchard/Ironwood actions are both spends and outputs, so they sit on both sides.
 */
function buildFlow(tx: MempoolTx) {
  const sources: FlowNode[] = [];
  const destinations: FlowNode[] = [];
  const transparentIn = (tx.vinCount ?? 0) - (tx.bonsaiInputs ?? 0);

  if (transparentIn > 0) sources.push(poolNode('transparent', plural(transparentIn, 'transparent input')));
  if (tx.bonsaiInputs) sources.push(poolNode('bonsai', plural(tx.bonsaiInputs, 'post-quantum input')));
  if (tx.saplingSpendCount) sources.push(poolNode('sapling', 'Sapling Pool'));
  if (tx.orchardActions) sources.push(poolNode('orchard', 'Orchard Pool'));
  if (tx.ironwoodActions) sources.push(poolNode('ironwood', 'Ironwood Pool'));

  const addressed = (tx.outputs ?? []).filter((o): o is { address: string; value: number } => Boolean(o.address));
  addressed.slice(0, MAX_DESTINATIONS).forEach((o) => destinations.push({ kind: 'address', address: o.address }));
  if (addressed.length > MAX_DESTINATIONS) destinations.push({ kind: 'more', count: addressed.length - MAX_DESTINATIONS });
  if (tx.bonsaiOutputs) destinations.push(poolNode('bonsai', plural(tx.bonsaiOutputs, 'post-quantum output')));
  if (tx.saplingOutputCount) destinations.push(poolNode('sapling', 'Sapling Pool'));
  if (tx.orchardActions) destinations.push(poolNode('orchard', 'Orchard Pool'));
  if (tx.ironwoodActions) destinations.push(poolNode('ironwood', 'Ironwood Pool'));

  if (sources.length === 0) sources.push({ kind: 'unknown' });
  if (destinations.length === 0) destinations.push({ kind: 'unknown' });
  return { sources, destinations, addressed };
}

type StepState = 'done' | 'active' | 'todo';

function Step({ label, detail, state, tone }: { label: string; detail?: ReactNode; state: StepState; tone: 'yellow' | 'green' }) {
  const activeText = tone === 'green' ? 'text-cipher-green' : 'text-cipher-yellow';
  const activeBar = tone === 'green' ? 'bg-cipher-green' : 'bg-cipher-yellow';
  const text = state === 'done' ? 'text-cipher-green' : state === 'active' ? activeText : 'text-muted';
  const bar = state === 'done' ? 'bg-cipher-green' : state === 'active' ? `${activeBar} animate-pulse` : 'bg-cipher-border';
  return (
    <li className="min-w-0" aria-current={state === 'active' ? 'step' : undefined}>
      <div className={`h-1 rounded-full ${bar}`} />
      <div className={`mt-3 text-caption sm:text-xs font-mono tracking-wider uppercase ${text}`}>
        {state === 'done' ? '✓ ' : ''}{label}
      </div>
      {detail && <div className="text-xs text-muted mt-1 truncate">{detail}</div>}
    </li>
  );
}

function useNow(enabled: boolean) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!enabled) return;
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [enabled]);
  return now;
}

/** "Waiting 42s · typical 33s · 9 in 10 under 80s", only once seven days of waits exist. */
function WaitComparison({ firstReceivedAt, now }: { firstReceivedAt: string; now: number }) {
  const waitsQuery = useApiQuery<ConfirmationWaits>('/v1/mempool/waits', { days: 7 }, { enabled: !isCrosslink, refreshInterval: 300_000 });
  const waits = waitsQuery.data;
  const since = Date.parse(firstReceivedAt);
  if (!waits?.ready || !Number.isFinite(since)) return null;
  const overall = waits.totals.overall;
  const elapsed = Math.max(0, Math.floor((now - since) / 1000));
  const verdict = waitVerdict(elapsed, overall);
  if (!verdict) return null;
  return (
    <div className="mt-5 flex flex-wrap items-center gap-x-3 gap-y-1.5 text-sm" role="status">
      <span className="font-mono tabular-nums text-primary">Waiting {formatWait(elapsed)}</span>
      <span className="text-muted">·</span>
      <span className="text-secondary">typical {formatWait(overall.waitSeconds.median)}</span>
      <span className="text-muted">·</span>
      <span className="text-secondary">9 in 10 under {formatWait(overall.waitSeconds.p90)}</span>
      <Badge color={verdict === 'slower' ? 'orange' : 'green'} variant="subtle">
        {verdict === 'slower' ? 'Slower than usual' : 'Normal'}
      </Badge>
      <Link href="/mempool#waits" className="text-caption text-muted hover:text-primary transition-colors">Last 7 days →</Link>
    </div>
  );
}

function LifecycleCard({ txid, confirming, firstReceivedAt }: { txid: string; confirming: boolean; firstReceivedAt?: string | null }) {
  // Same resources the stats bar already polls, so these share its cache entries.
  const tipQuery = useApiQuery<Array<{ height?: number | string; timestamp?: number; block_time?: number }>>(
    '/v1/blocks', { limit: 1 }, { refreshInterval: 15_000 },
  );
  const networkQuery = useApiQuery<{ mining?: { avgBlockTime?: number } }>(
    '/v1/network/stats', undefined, { enabled: !isCrosslink, refreshInterval: 30_000 },
  );
  const mempoolQuery = useApiQuery<{ count?: number; transactions?: Array<{ txid?: string; type?: string }> }>(
    '/v1/mempool', undefined, { refreshInterval: 15_000 },
  );
  const now = useNow(true);

  const tip = tipQuery.data?.[0];
  const tipHeight = tip?.height != null ? Number(tip.height) : null;
  const tipTime = Number(tip?.timestamp ?? tip?.block_time ?? 0);
  const sinceTip = tipTime > 0 ? Math.max(0, Math.floor(now / 1000 - tipTime)) : null;
  const avgBlockTime = networkQuery.data?.mining?.avgBlockTime ?? null;
  const progress = sinceTip != null && avgBlockTime ? Math.min(100, (sinceTip / avgBlockTime) * 100) : null;

  const mempoolCount = mempoolQuery.data?.count ?? null;
  const mempoolTxs = (mempoolQuery.data?.transactions ?? []).slice(0, 24);
  const tone = confirming ? 'green' : 'yellow';

  return (
    <Card>
      <CardBody>
        <ol className="grid grid-cols-2 sm:grid-cols-4 gap-x-4 gap-y-5" aria-label="Transaction lifecycle">
          <Step label="Broadcast" detail="Seen by our node" state="done" tone={tone} />
          <Step
            label="Mempool"
            detail={confirming ? 'Left the mempool' : mempoolCount != null ? `${plural(mempoolCount, 'transaction')} waiting` : undefined}
            state={confirming ? 'done' : 'active'}
            tone={tone}
          />
          <Step
            label="In a block"
            detail={confirming ? 'Indexing…' : tipHeight != null ? `Next: #${(tipHeight + 1).toLocaleString()}` : undefined}
            state={confirming ? 'active' : 'todo'}
            tone={tone}
          />
          <Step label="Confirmed" state="todo" tone={tone} />
        </ol>

        {!confirming && (sinceTip != null || mempoolTxs.length > 0) && (
          <div className="mt-7 grid gap-6 sm:grid-cols-[minmax(0,1fr)_auto] items-end">
            {sinceTip != null && (
              <div className="min-w-0">
                <div className="flex flex-col sm:flex-row sm:justify-between gap-1 sm:gap-3 text-caption font-mono text-muted tracking-wider uppercase mb-2">
                  <span>Last block {sinceTip}s ago</span>
                  <span>
                    {avgBlockTime ? `avg ${Math.round(avgBlockTime)}s` : ''}
                  </span>
                </div>
                {progress != null && (
                  <div
                    className="h-1.5 rounded-full bg-cipher-border/50 overflow-hidden"
                    role="progressbar"
                    aria-label="Time since the last block, relative to the average block time"
                    aria-valuemin={0}
                    aria-valuemax={100}
                    aria-valuenow={Math.round(progress)}
                  >
                    <div className="h-full bg-cipher-yellow transition-[width] duration-1000 ease-linear" style={{ width: `${progress}%` }} />
                  </div>
                )}
              </div>
            )}
            {mempoolTxs.length > 0 && (
              <div>
                <div className="text-caption font-mono text-muted tracking-wider uppercase mb-2">
                  <Link href="/mempool" className="hover:text-primary transition-colors">Mempool now →</Link>
                </div>
                <div className="flex flex-wrap gap-1 max-w-[16rem]">
                  {mempoolTxs.map((m, i) => {
                    const self = m.txid === txid;
                    const cls = self
                      ? 'bg-cipher-yellow ring-2 ring-cipher-yellow/30'
                      : m.type === 'shielded' || m.type === 'mixed'
                        ? 'bg-cipher-shielded/40'
                        : 'bg-cipher-border';
                    return <span key={m.txid ?? i} className={`w-3.5 h-3.5 rounded-sm ${cls}`} title={self ? 'This transaction' : undefined} />;
                  })}
                </div>
              </div>
            )}
          </div>
        )}
        {!confirming && firstReceivedAt && <WaitComparison firstReceivedAt={firstReceivedAt} now={now} />}
      </CardBody>
    </Card>
  );
}

export function MempoolPendingView({ txid, mempoolTx: tx, mempoolConfirming }: MempoolPendingViewProps) {
  const category = typeCategory(tx);
  const { sources, destinations, addressed } = buildFlow(tx);
  const transparentOut = tx.totalOutput ?? 0;
  const fullyShielded = tx.type === 'shielded';
  const facts = [
    `${(tx.size ?? 0).toLocaleString()} bytes`,
    tx.version != null ? `v${tx.version}` : null,
    tx.saplingSpendCount ? plural(tx.saplingSpendCount, 'Sapling spend') : null,
    tx.saplingOutputCount ? plural(tx.saplingOutputCount, 'Sapling output') : null,
    tx.orchardActions ? plural(tx.orchardActions, 'Orchard action') : null,
    tx.ironwoodActions ? plural(tx.ironwoodActions, 'Ironwood action') : null,
  ].filter(Boolean);

  // The dashed border alone marks the amount as unconfirmed; the timeline above says the rest.
  const amount = (
    <span className="rounded-lg border border-dashed border-cipher-yellow/40 px-3.5 py-2">
      {fullyShielded || transparentOut <= 0 ? (
        <RedactedAmount className="text-sm font-mono font-semibold" />
      ) : (
        <span className="text-sm font-mono font-semibold text-primary tabular-nums">
          {transparentOut.toFixed(4)} {CURRENCY}
        </span>
      )}
    </span>
  );

  const summary = fullyShielded
    ? `Fully shielded ${TX_CATEGORY_CONFIG[category].label.toLowerCase()} transaction; amounts and addresses stay encrypted.`
    : tx.type === 'mixed'
      ? `Moves value between the transparent and shielded pools; ${transparentOut.toFixed(4)} ${CURRENCY} is the transparent output only.`
      : `Transparent transfer of ${transparentOut.toFixed(4)} ${CURRENCY} to ${plural(addressed.length, 'address', 'addresses')}.`;

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pt-4 pb-6 sm:pt-6 sm:pb-12 animate-fade-in">
      <div className="flex flex-wrap items-center gap-2 mb-4 animate-fade-in-up">
        <Badge color="muted" icon={<NetworkIcon />} variant="subtle">{getNetworkLabel()}</Badge>
        <StatusBadge status="pending" variant="subtle" />
        <TxTypeBadge category={category} />
      </div>

      <div className="mb-4 animate-fade-in-up">
        <LifecycleCard txid={txid} confirming={mempoolConfirming} firstReceivedAt={tx.firstReceivedAt} />
      </div>

      <Card className="animate-fade-in-up stagger-2">
        <CardBody>
          <div className="space-y-4">
            <div className="flex justify-center">
              <FlowChain sources={sources} destinations={destinations} amount={amount} />
            </div>
            <p className="text-sm text-muted leading-relaxed">{summary}</p>

            {/* Per-output amounts only add information when there is more than one output. */}
            {addressed.length > 1 && (
              <div className="space-y-2">
                {addressed.map((out, i) => (
                  <div key={`${out.address}-${i}`} className="flex items-center justify-between gap-3 py-2 px-3 rounded-lg bg-glass-2">
                    <Link
                      href={`/address/${out.address}`}
                      prefetch={false}
                      className="text-xs font-mono text-cipher-gold hover:underline truncate min-w-0"
                    >
                      {out.address}
                    </Link>
                    <span className="text-xs font-mono text-primary tabular-nums shrink-0">
                      {out.value.toFixed(8)} {CURRENCY}
                    </span>
                  </div>
                ))}
              </div>
            )}

            <div className="flex flex-col sm:flex-row sm:justify-between gap-1 pt-3 border-t border-cipher-border text-xs font-mono text-muted">
              <span>{facts.join(' · ')}</span>
              <span>Block, time and fee appear once mined · checked every {POLL_SECONDS}s</span>
            </div>
          </div>
        </CardBody>
      </Card>
    </div>
  );
}
