import {
  DEPOSIT_TRACE, TRACE_LABEL, WITHDRAWAL_TRACE, exactZec, formatShare, formatZec, traceShares,
  type DepositTrace, type TraceSums, type WithdrawalTrace,
} from '@/lib/exchange-flows-view';

type Key = WithdrawalTrace | DepositTrace;

// Shielded uses the explorer's shielded colour; the transparent outcomes use
// its transaction-type greys, and block rewards the mining purple.
const SWATCH: Record<Key, string> = {
  shielded: 'rgb(var(--tx-shielded-rgb))',
  moved: 'rgb(var(--tx-transparent-rgb))',
  transparent: 'rgb(var(--tx-transparent-rgb))',
  held: 'rgb(var(--tx-mixed-rgb))',
  mining: 'rgb(var(--color-purple-rgb))',
  post_quantum: 'rgb(var(--color-pq-rgb))',
};

/** One side: the shielded share as the headline, the split as a bar, the rest as one line. */
function Panel<K extends Key>({ title, side, keys, labels = {}, noun }: {
  title: string; side: Record<K | 'pending', { zat: bigint; count: number }>;
  keys: readonly K[]; labels?: Partial<Record<K, string>>; noun: string;
}) {
  const label = (k: K) => labels[k] ?? TRACE_LABEL[k];
  const { total, parts } = traceShares(side, keys);
  const hover = (p: { key: K; zat: bigint; count: number }) => `${label(p.key)}: ${exactZec(p.zat)} · ${p.count.toLocaleString('en-US')} ${noun}`;
  const shielded = parts.find(p => p.key === 'shielded');
  return (
    <div>
      <p className="text-caption text-muted">{title}</p>
      {total === BigInt(0) || !shielded ? <p className="mt-2 text-sm text-muted">Nothing traced in this window yet.</p> : (
        <>
          <p className="mt-1 flex items-baseline gap-2" title={hover(shielded)}>
            <span className="font-mono text-2xl tabular-nums" style={{ color: SWATCH.shielded }}>{formatShare(shielded.share)}</span>
            <span className="text-sm text-secondary">shielded</span>
          </p>
          <div className="mt-3 flex h-2 w-full overflow-hidden rounded-full bg-cipher-border/40" role="img"
            aria-label={`${title}: ${parts.map(p => `${label(p.key)} ${formatShare(p.share)}`).join(', ')}`}>
            {parts.filter(p => p.share > 0).map(p => (
              <div key={p.key} style={{ width: `${p.share * 100}%`, background: SWATCH[p.key] }} title={hover(p)} />
            ))}
          </div>
          <ul className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-caption text-muted">
            {parts.filter(p => p.key !== 'shielded').map(p => (
              <li key={p.key} className="flex items-center gap-1.5" title={hover(p)}>
                <span className="inline-block h-2 w-2 shrink-0 rounded-full" style={{ background: SWATCH[p.key] }} aria-hidden="true" />
                {label(p.key)} <span className="font-mono tabular-nums text-secondary">{formatShare(p.share)}</span>
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}

/**
 * One step beyond each exchange event: what withdrawn ZEC did within the
 * window, and where deposited ZEC came from. Exact amounts on hover.
 * Block rewards only shows when non-zero: on mainnet transparent coinbase
 * must be shielded before it is spent, so it cannot fund a deposit directly.
 */
export function ExchangeTraces({ sums, windowDays }: { sums: TraceSums; windowDays: number }) {
  const showMining = sums.deposits.mining.zat > BigInt(0);
  // Post-quantum (Bonsai, NU8) shows only once it carries value, as block rewards do.
  const depositKeys = DEPOSIT_TRACE.filter(k => (k !== 'mining' || showMining) && (k !== 'post_quantum' || sums.deposits.post_quantum.zat > BigInt(0)));
  const withdrawalKeys = WITHDRAWAL_TRACE.filter(k => k !== 'post_quantum' || sums.withdrawals.post_quantum.zat > BigInt(0));
  const pending = sums.withdrawals.pending;
  return (
    <div>
      <div className="grid gap-6 md:grid-cols-2 md:gap-10">
        <Panel title="ZEC in · funded from" side={sums.deposits} keys={depositKeys} noun="deposits"
          labels={showMining ? {} : { transparent: 'Transparent' }} />
        <Panel title={`ZEC out · next ${windowDays} days`} side={sums.withdrawals} keys={withdrawalKeys} noun="withdrawals" />
      </div>
      {pending.zat > BigInt(0) && (
        <p className="mt-4 text-caption text-muted" title={exactZec(pending.zat)}>
          {formatZec(pending.zat)} out in the last {windowDays} days is not followed yet.
        </p>
      )}
    </div>
  );
}
