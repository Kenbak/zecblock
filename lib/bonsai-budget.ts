/**
 * How to show a Bonsai key's signing budget when the chain cannot tell a
 * regular key (2^21 signatures) from a high-volume key (2^28): both produce the
 * same signature. The count is what we observe; the limit is an assumption.
 *
 * - Up to the regular limit, measure against it: it is the safe assumption,
 *   since a high-volume key is then warned early rather than a wallet key late.
 * - Past it, the key is a high-volume key or an overused regular key, so measure
 *   against the custody limit and say so.
 *
 * The count is a minimum: signatures that never reached the chain (unsent or
 * dropped transactions) also use up the budget.
 */
export interface BonsaiBudgetInput {
  signaturesUsed: number;
  regularKeyLimit: number;
  custodyKeyLimit: number;
}

export type BonsaiBudgetBasis = 'regular' | 'custody';

export interface BonsaiBudgetView {
  used: number;
  basis: BonsaiBudgetBasis;
  limit: number;
  /** Share of `limit` used, 0 to 1 (can exceed 1 past the custody limit). */
  share: number;
  pctLabel: string;
  tone: 'ok' | 'warn' | 'danger';
  pastRegularLimit: boolean;
}

export function formatBudgetPct(share: number): string {
  const pct = share * 100;
  if (pct === 0) return '0%';
  if (pct < 0.01) return '<0.01%';
  return `${pct.toLocaleString('en-US', { maximumFractionDigits: pct < 1 ? 2 : 1 })}%`;
}

export function bonsaiBudgetView({ signaturesUsed, regularKeyLimit, custodyKeyLimit }: BonsaiBudgetInput): BonsaiBudgetView {
  const used = Math.max(0, signaturesUsed);
  const pastRegularLimit = used > regularKeyLimit;
  const basis: BonsaiBudgetBasis = pastRegularLimit ? 'custody' : 'regular';
  const limit = pastRegularLimit ? custodyKeyLimit : regularKeyLimit;
  const share = limit > 0 ? used / limit : 0;
  // Past the regular limit is always a warning: either the key is custody, or
  // a regular key has signed more than it safely can.
  const tone = share >= 0.9 ? 'danger' : share >= 0.5 || pastRegularLimit ? 'warn' : 'ok';
  return { used, basis, limit, share, pctLabel: formatBudgetPct(share), tone, pastRegularLimit };
}
