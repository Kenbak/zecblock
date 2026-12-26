/**
 * What the pending page knows after each poll. Leaving our node's mempool does
 * not prove a transaction was mined: it can also have been dropped, so only a
 * confirmed index record counts as a confirmation.
 */
export const LEFT_MEMPOOL_GRACE_MS = 120_000;

/** `/v1/transactions/:txid` also answers 200 for `stale` and `unknown` records. */
export type IndexAnswer = 'confirmed' | 'not-confirmed' | 'unavailable';

/** True or false when our node answered, null when it could not be asked. */
export type MempoolAnswer = boolean | null;

export type PendingStep =
  | { kind: 'confirmed' }
  /** `leftAt` is when the transaction was first missing, or null while pending. */
  | { kind: 'waiting'; leftAt: number | null }
  | { kind: 'gone' };

export function indexAnswer(httpStatus: number, recordStatus?: unknown): IndexAnswer {
  if (httpStatus === 404) return 'not-confirmed';
  if (httpStatus < 200 || httpStatus > 299) return 'unavailable';
  return recordStatus === 'confirmed' ? 'confirmed' : 'not-confirmed';
}

export function nextPendingStep(
  leftAt: number | null,
  index: IndexAnswer,
  inMempool: MempoolAnswer,
  now: number,
): PendingStep {
  if (index === 'confirmed') return { kind: 'confirmed' };
  // Back in the mempool, for example after a reorg: pending again.
  if (inMempool === true) return { kind: 'waiting', leftAt: null };
  // An outage says nothing about the transaction, so it never ends the wait.
  if (inMempool === null || index === 'unavailable') return { kind: 'waiting', leftAt };
  if (leftAt === null) return { kind: 'waiting', leftAt: now };
  return now - leftAt > LEFT_MEMPOOL_GRACE_MS ? { kind: 'gone' } : { kind: 'waiting', leftAt };
}
