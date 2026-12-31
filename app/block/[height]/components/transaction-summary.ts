interface BlockTransaction {
  vin?: { coinbase?: boolean }[];
  vout?: { valueZat: number }[];
  sapling_spend_count?: number;
  sapling_output_count?: number;
  orchard_actions?: number;
  ironwood_actions?: number;
  value_balance_sapling?: number | string;
  value_balance_orchard?: number | string;
  value_balance_ironwood?: number | string;
  has_sprout?: boolean;
  fee?: number | string | null;
  total_input?: number | string | null;
  total_output?: number | string | null;
}

export function transactionCounts(tx: BlockTransaction) {
  const coinbase = tx.vin?.[0]?.coinbase;
  const actions = (tx.orchard_actions || 0) + (tx.ironwood_actions || 0);
  return {
    inputs: coinbase ? 0 : tx.vin?.length ?? 0,
    outputs: tx.vout?.length ?? 0,
    shieldedInputs: coinbase ? 0 : (tx.sapling_spend_count || 0) + actions,
    shieldedOutputs: (tx.sapling_output_count || 0) + actions,
  };
}

function poolBalances(tx: BlockTransaction) {
  return {
    sap: Number(tx.value_balance_sapling || 0),
    orc: Number(tx.value_balance_orchard || 0),
    irn: Number(tx.value_balance_ironwood || 0),
  };
}

export function sourcePoolLabel(tx: BlockTransaction): string | null {
  const { sap, orc, irn } = poolBalances(tx);
  if (orc > 0) return 'Orchard';
  if (sap > 0) return 'Sapling';
  if (irn > 0) return 'Ironwood';
  return null;
}

function hasTransparentOutput(tx: BlockTransaction): boolean {
  return tx.vout?.some(o => o.valueZat > 0) ?? false;
}

export function destPoolLabel(tx: BlockTransaction): string | null {
  const { sap, orc, irn } = poolBalances(tx);
  if (irn < 0) return 'Ironwood';
  if (orc < 0) return 'Orchard';
  if (sap < 0) return 'Sapling';

  // No pool shows a net arrival and no transparent output exists either —
  // by the binding-signature balance equation (public, even for fully-shielded
  // txs), whatever nominally "left" the source pool can only have covered the
  // fee. It never actually left the pool: a self-contained spend-and-return,
  // not an unknown destination, so show the source pool as the destination
  // too rather than "—" (which reads as "hidden/unknown").
  if (!hasTransparentOutput(tx)) {
    const source = sourcePoolLabel(tx);
    if (source) return source;
  }
  return null;
}

/**
 * Net value entering Sprout. The API gives no Sprout balance, but inputs,
 * outputs, fee and the other pools are public, so the rest went into Sprout.
 * Zero when any of them is unknown.
 */
function sproutDeposit(tx: BlockTransaction): number {
  if (!tx.has_sprout || tx.fee == null || tx.total_input == null || tx.total_output == null) return 0;
  const { sap, orc, irn } = poolBalances(tx);
  return Math.max(0, Number(tx.total_input) + sap + orc + irn - Number(tx.total_output) - Number(tx.fee));
}

/**
 * The transparent-side value balance is public consensus data (needed for
 * the binding-signature balance equation), not a private spend — same rule
 * as the tx-detail and homepage tables. A fully-shielded tx has genuinely no
 * known amount and gets RedactedAmount instead of a fabricated number.
 *
 * Pool-to-pool migrations (Orchard -> Ironwood) are a special case: source
 * and destination value balances net to ~0 when summed, but the destination
 * pool's balance alone is the publicly-known migration amount — same rule
 * tx-summary/TxHeroFlow use for the MIGRATION tx type.
 */
export function knownAmountZat(tx: BlockTransaction): number | null {
  const isCoinbase = Boolean(tx.vin?.[0]?.coinbase);
  const transparentOut = (tx.vout || []).reduce((sum, o) => sum + o.valueZat, 0);
  const { sap, orc, irn } = poolBalances(tx);

  const source = sourcePoolLabel(tx);
  const dest = destPoolLabel(tx);
  if (source && dest && source !== dest && transparentOut === 0) {
    const destVb = dest === 'Ironwood' ? irn : dest === 'Orchard' ? orc : sap;
    return Math.abs(destVb);
  }

  const valueBalanceZat = sap + orc + irn;
  const shieldedDeposit = Math.max(0, -valueBalanceZat) + sproutDeposit(tx);
  const total = transparentOut + shieldedDeposit;
  if (total > 0) return total;
  if (isCoinbase) return total; // legitimately zero
  return null;
}
