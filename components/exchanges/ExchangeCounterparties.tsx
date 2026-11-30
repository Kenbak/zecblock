import { COUNTERPARTY_LABEL, counterpartyShares, exactZec, formatShare, formatZec, type Counterparty, type CounterpartySums } from '@/lib/exchange-flows-view';

// Transaction-type colours used across the explorer (mempool, transaction lists).
const SWATCH: Record<Counterparty, string> = {
  shielded: 'rgb(var(--tx-shielded-rgb))',
  transparent: 'rgb(var(--tx-transparent-rgb))',
  mixed: 'rgb(var(--tx-mixed-rgb))',
};

/**
 * Where withdrawals went and where deposits came from, by the pool type of the
 * other side of each transaction. Exact zatoshis on hover; bars are shares.
 */
export function ExchangeCounterparties({ sums }: { sums: CounterpartySums }) {
  const rows = [
    { key: 'withdrawals' as const, label: 'Withdrawn to', noun: 'withdrawals', ...counterpartyShares(sums.withdrawals) },
    { key: 'deposits' as const, label: 'Deposited from', noun: 'deposits', ...counterpartyShares(sums.deposits) },
  ];
  return (
    <div className="space-y-5">
      {rows.map(row => (
        <div key={row.key}>
          <div className="flex items-baseline justify-between gap-3 mb-2">
            <h3 className="text-sm text-secondary">{row.label}</h3>
            <span className="font-mono text-sm tabular-nums text-muted" title={exactZec(row.total)}>{formatZec(row.total)}</span>
          </div>
          <div className="flex h-3 w-full overflow-hidden rounded-full bg-cipher-border/40" role="img"
            aria-label={`${row.label}: ${row.parts.map(p => `${COUNTERPARTY_LABEL[p.key]} ${formatShare(p.share)}`).join(', ')}`}>
            {row.parts.filter(p => p.share > 0).map(p => (
              <div key={p.key} style={{ width: `${p.share * 100}%`, background: SWATCH[p.key] }} title={`${COUNTERPARTY_LABEL[p.key]}: ${exactZec(p.zat)}`} />
            ))}
          </div>
          <ul className="mt-2 grid grid-cols-3 gap-2 text-caption">
            {row.parts.map(p => (
              <li key={p.key} title={exactZec(p.zat)}>
                <span className="flex items-center gap-1.5 text-muted">
                  <span className="inline-block h-2 w-2 rounded-full" style={{ background: SWATCH[p.key] }} aria-hidden="true" />
                  {COUNTERPARTY_LABEL[p.key]}
                </span>
                <span className="block font-mono tabular-nums text-primary">{formatShare(p.share)}</span>
                <span className="block font-mono tabular-nums text-muted">{formatZec(p.zat)} · {p.count.toLocaleString('en-US')} {row.noun}</span>
              </li>
            ))}
          </ul>
        </div>
      ))}
    </div>
  );
}
