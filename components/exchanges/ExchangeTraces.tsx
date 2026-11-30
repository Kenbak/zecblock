import {
  DEPOSIT_TRACE, TRACE_LABEL, WITHDRAWAL_TRACE, exactZec, formatShare, formatZec, traceShares,
  type DepositTrace, type TraceSums, type WithdrawalTrace,
} from '@/lib/exchange-flows-view';

// Shielded uses the explorer's shielded colour; the transparent outcomes use
// its transaction-type greys, and block rewards the mining purple.
// Block rewards only shows when non-zero: on mainnet transparent coinbase
// must be shielded before it is spent, so it cannot fund a deposit directly.
const SWATCH: Record<WithdrawalTrace | DepositTrace, string> = {
  shielded: 'rgb(var(--tx-shielded-rgb))',
  moved: 'rgb(var(--tx-transparent-rgb))',
  transparent: 'rgb(var(--tx-transparent-rgb))',
  held: 'rgb(var(--tx-mixed-rgb))',
  mining: 'rgb(var(--color-purple-rgb))',
};

function Row<K extends WithdrawalTrace | DepositTrace>({ title, hint, side, keys, noun, pendingNote, labels = {} }: {
  title: string; hint: string; side: TraceSums['withdrawals'] | TraceSums['deposits']; keys: readonly K[]; noun: string; pendingNote: string;
  labels?: Partial<Record<K, string>>;
}) {
  const label = (k: K) => labels[k] ?? TRACE_LABEL[k];
  const { total, pending, parts } = traceShares(side as Record<K | 'pending', { zat: bigint; count: number }>, keys);
  return (
    <div>
      <div className="flex items-baseline justify-between gap-3">
        <h3 className="text-sm text-secondary">{title}</h3>
        <span className="font-mono text-sm tabular-nums text-muted" title={exactZec(total)}>{formatZec(total)}</span>
      </div>
      <p className="text-caption text-muted mb-2">{hint}</p>
      {total > BigInt(0) ? (
        <div className="flex h-3 w-full overflow-hidden rounded-full bg-cipher-border/40" role="img"
          aria-label={`${title}: ${parts.map(p => `${label(p.key)} ${formatShare(p.share)}`).join(', ')}`}>
          {parts.filter(p => p.share > 0).map(p => (
            <div key={p.key} style={{ width: `${p.share * 100}%`, background: SWATCH[p.key] }} title={`${label(p.key)}: ${exactZec(p.zat)}`} />
          ))}
        </div>
      ) : <p className="text-caption text-muted">Nothing traced in this window yet.</p>}
      <ul className={`mt-2 grid gap-2 text-caption ${keys.length === 2 ? 'grid-cols-2' : 'grid-cols-3'}`}>
        {parts.map(p => (
          <li key={p.key} title={exactZec(p.zat)}>
            <span className="flex items-center gap-1.5 text-muted">
              <span className="inline-block h-2 w-2 shrink-0 rounded-full" style={{ background: SWATCH[p.key] }} aria-hidden="true" />
              {label(p.key)}
            </span>
            <span className="block font-mono tabular-nums text-primary">{formatShare(p.share)}</span>
            <span className="block font-mono tabular-nums text-muted">{formatZec(p.zat)} · {p.count.toLocaleString('en-US')} {noun}</span>
          </li>
        ))}
      </ul>
      {pending.zat > BigInt(0) && (
        <p className="mt-2 text-caption text-muted" title={exactZec(pending.zat)}>
          Not in the shares yet: {formatZec(pending.zat)} in {pending.count.toLocaleString('en-US')} {noun} {pendingNote}.
        </p>
      )}
    </div>
  );
}

/**
 * One step beyond each exchange event: what withdrawn ZEC did within the
 * window, and where deposited ZEC came from. Exact zatoshis on hover.
 */
export function ExchangeTraces({ sums, windowDays }: { sums: TraceSums; windowDays: number }) {
  const showMining = sums.deposits.mining.zat > BigInt(0);
  const depositKeys = showMining ? DEPOSIT_TRACE : DEPOSIT_TRACE.filter(k => k !== 'mining');
  return (
    <div className="space-y-6">
      <Row title={`Withdrawn, then within ${windowDays} days`} keys={WITHDRAWAL_TRACE} side={sums.withdrawals} noun="withdrawals"
        hint="Shielded: the receiving address moved it into a shielded pool. Moved on: spent onward transparently. Held: not spent within the window."
        pendingNote={`not traced yet (a withdrawal is followed once it is ${windowDays} days old)`} />
      <Row title="Deposited from" keys={depositKeys} side={sums.deposits} labels={showMining ? {} : { transparent: 'Transparent' }} noun="deposits"
        hint="Where the deposited ZEC came from in the deposit transaction itself: a shielded pool or transparent coins."
        pendingNote="not traced yet" />
    </div>
  );
}
