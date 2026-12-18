/** Shape of `/v1/mempool/waits` (server/api/lib/confirmation-waits.js). */
export interface WaitShare { pct: number | null; numerator: number; denominator: number }
export interface WaitStats {
  transactions: number;
  waitSeconds: { p10: number | null; median: number | null; p90: number | null; p99: number | null };
  nextBlock: WaitShare;
  withinTwoBlocks: WaitShare;
}
export interface WaitPoint extends WaitStats {
  date: string;
  partial: boolean;
  recorded: boolean;
  coveragePct: number | null;
  p10Seconds: number | null;
  medianSeconds: number | null;
  p90Seconds: number | null;
  nextBlockPct: number | null;
}
export interface ConfirmationWaits {
  network: string;
  window: { days: number; from: string; to: string; todayPartial: boolean };
  recordingSince: string | null;
  completeDays: number;
  ready: boolean;
  totals: {
    overall: WaitStats;
    byFeePerAction: Record<'under400PerAction' | 'from400To4999PerAction' | 'atLeast5000PerAction' | 'unknown', WaitStats>;
    byKind: Record<'transparent' | 'mixed' | 'fullyShielded', WaitStats>;
    byLogicalActions: Record<'2' | '3to5' | '6to10' | '11plus' | 'unknown', WaitStats>;
    byMempoolDepth: Record<'0' | '1to9' | '10to49' | '50plus' | 'unknown', WaitStats>;
  };
  points: WaitPoint[];
  coverage: {
    blocks: { total: number; covered: number; uncovered: { notWatching: number; blockNotSeen: number } };
    transactions: { measured: number; unseen: number; censored: number; inconsistent: number; inUncoveredBlocks: number };
    observers: { recordingNow: number; medianArrivalSpreadMs: number | null };
  };
  methodology: string;
}

/** Per-transaction wait on `/v1/transactions/:txid` → `confirmationWait`. */
export interface TransactionWait {
  status: 'measured' | 'unseen' | 'censored' | 'inconsistent';
  seconds: number | null;
  blocks: number | null;
  observerCount: number;
}

export const READY_DAYS = 7;

export function formatWait(seconds: number | null | undefined): string {
  if (seconds == null || !Number.isFinite(seconds)) return '—';
  const s = Math.max(0, Math.round(seconds));
  if (s < 120) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 120) return `${m}m ${String(s % 60).padStart(2, '0')}s`;
  return `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, '0')}m`;
}

/**
 * Compares a pending transaction's wait so far with recent history.
 * `slower` only past the 90th percentile: nine in ten recent transactions
 * were mined sooner. Not a prediction.
 */
export function waitVerdict(elapsedSeconds: number, overall: WaitStats): 'typical' | 'slower' | null {
  const { median, p90 } = overall.waitSeconds;
  if (median == null || p90 == null) return null;
  return elapsedSeconds > p90 ? 'slower' : 'typical';
}

export const FEE_BUCKET_LABELS: Record<keyof ConfirmationWaits['totals']['byFeePerAction'], string> = {
  under400PerAction: 'Under 400 zat / action',
  from400To4999PerAction: '400–4,999 zat / action',
  atLeast5000PerAction: '5,000+ zat / action',
  unknown: 'Unknown',
};
export const KIND_LABELS: Record<keyof ConfirmationWaits['totals']['byKind'], string> = {
  transparent: 'Transparent',
  mixed: 'Mixed',
  fullyShielded: 'Fully shielded',
};

/**
 * Whether paying more bought a shorter wait. Only the two fee groups that
 * meet the node's 400 zat/action policy are compared, and only when both have
 * percentiles: "no" when their middle 80% ranges overlap and medians are
 * within 5 s, "yes" when the higher fee group's p90 is below the lower one's
 * median, otherwise unclear.
 */
export function feeEffect(totals: ConfirmationWaits['totals']): 'none' | 'faster' | 'unclear' | null {
  const low = totals.byFeePerAction.from400To4999PerAction.waitSeconds;
  const high = totals.byFeePerAction.atLeast5000PerAction.waitSeconds;
  if ([low.p10, low.median, low.p90, high.p10, high.median, high.p90].some((v) => v == null)) return null;
  if (high.p90! < low.median!) return 'faster';
  const overlap = high.p10! <= low.p90! && low.p10! <= high.p90!;
  return overlap && Math.abs(high.median! - low.median!) <= 5 ? 'none' : 'unclear';
}
