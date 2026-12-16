import { displayPubkey } from './utils';

/** One batch request for every finalizer's TFC signing over the last 500 blocks. */
export const PARTICIPATION_QUERY = { window: 500 } as const;
export const PARTICIPATION_REFRESH_MS = 60_000;

interface ParticipationRow {
  pub_key?: unknown;
  participation_pct?: unknown;
}

/** Map `/v1/crosslink/participation` rows by lowercase key, in both byte orders. */
export function participationByKey(payload: unknown): Record<string, number> {
  const rows = (payload as { finalizers?: unknown } | null)?.finalizers;
  const next: Record<string, number> = {};
  if (!Array.isArray(rows)) return next;
  for (const row of rows as ParticipationRow[]) {
    if (typeof row?.pub_key !== 'string' || typeof row.participation_pct !== 'number' || !Number.isFinite(row.participation_pct)) continue;
    const key = row.pub_key.toLowerCase();
    next[key] = row.participation_pct;
    // Roster identities and stored signer keys are both raw hex; accept the
    // reversed (GUI) order too so a byte-order mismatch cannot blank the column.
    const reversed = displayPubkey(key).toLowerCase();
    if (!(reversed in next)) next[reversed] = row.participation_pct;
  }
  return next;
}
