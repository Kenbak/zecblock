/**
 * Trailing Finality Certificate (TFC) helpers shared by the Crosslink home,
 * /chain and /network views.
 *
 * Identifier spaces: `/v1/crosslink/bft-tip` `votedBlockHash` (also `tfcHash`)
 * and `/v1/crosslink/bft-chain` `referenced_hash` are TFC hashes, both
 * stored and returned in the same (reversed) order. Neither is a PoW block
 * hash, so a TFC hash must only ever be compared with another TFC hash.
 * Which PoW height a TFC finalizes is not stored; PoW finality is read from
 * the node's finalized height instead.
 */

export interface TfcDecision {
  referenced_hash: string;
  signature_count: number;
  pow_blocks_in_decision: number;
  first_seen_at_pow_height: number;
  last_seen_at_pow_height: number;
  signer_keys: string[];
}

export interface TfcTip {
  votedBlockHash?: string | null;
  tfcHash?: string | null;
  signatureCount?: number;
  signers?: Array<{ pub_key: string | null }>;
  timestamp?: number;
}

const HEX_32 = /^[a-f0-9]{64}$/;

/** The current TFC hash from a bft-tip payload (lowercase), or null. */
export function tipTfcHash(tip: TfcTip | null | undefined): string | null {
  const value = tip?.tfcHash ?? tip?.votedBlockHash;
  if (typeof value !== 'string') return null;
  const hash = value.toLowerCase();
  return HEX_32.test(hash) ? hash : null;
}

/**
 * Index of the bft-chain decision that is the current TFC tip, or -1 when the
 * tip has not yet been referenced by an indexed PoW block (the indexer trails
 * the node) or no tip is known.
 */
export function tipDecisionIndex(tip: TfcTip | null | undefined, decisions: readonly TfcDecision[]): number {
  const hash = tipTfcHash(tip);
  if (!hash) return -1;
  return decisions.findIndex(decision => decision.referenced_hash?.toLowerCase() === hash);
}

/**
 * PoW finality comes from the indexer's per-block status or the node's
 * finalized height, never from a TFC hash. Either source saying final wins:
 * the indexed list and the node status are polled separately and can lag
 * each other.
 */
export function powFinality(
  height: number,
  finalizedHeight: number | null | undefined,
  indexedStatus?: string | null,
): 'finalized' | 'pending' | 'unknown' {
  if (indexedStatus === 'Finalized') return 'finalized';
  const knownHeight = typeof finalizedHeight === 'number' && Number.isFinite(finalizedHeight);
  if (knownHeight && height <= finalizedHeight) return 'finalized';
  return knownHeight || typeof indexedStatus === 'string' ? 'pending' : 'unknown';
}

export type ChainFreshness = 'live' | 'delayed' | 'stalled' | 'unavailable';

/** A poll older than this many ms means the view is no longer live. */
export const CHAIN_POLL_STALE_MS = 45_000;
/** Crosslink testnet mines every few seconds; an unchanged tip this long is a stall. */
export const CHAIN_TIP_STALL_MS = 5 * 60_000;

/**
 * Freshness of a live chain view from what it actually received: when its
 * last successful refresh landed and when the PoW tip last moved.
 */
export function chainFreshness({ now, lastSuccessAt, tipChangedAt }: {
  now: number;
  lastSuccessAt: number | null;
  tipChangedAt: number | null;
}): ChainFreshness {
  if (lastSuccessAt === null) return 'unavailable';
  if (now - lastSuccessAt > CHAIN_POLL_STALE_MS) return 'delayed';
  if (tipChangedAt !== null && now - tipChangedAt > CHAIN_TIP_STALL_MS) return 'stalled';
  return 'live';
}
