/**
 * Decoy padding for raw-transaction requests.
 *
 * After a viewing key matches transactions locally, the inbox scan has to
 * download those transactions in full to decrypt their memos. Asking the
 * server for only the matching ids tells it exactly which shielded
 * transactions belong to one person. Instead, every request mixes the real
 * ids with decoys drawn from transactions the scan has already seen in the
 * same block range, shuffles them, and pads the request to a fixed size, so
 * the server sees a uniform batch and cannot tell real ids from decoys.
 */

/** Server-side limit on ids per /api/tx/raw/batch request. */
export const MAX_BATCH = 100;
/** Default decoys per real transaction (server's chance of guessing = 1 / (k + 1)). */
export const DEFAULT_DECOYS = 9;
const POOL_LIMIT = 8192;

export type RandomInt = (maxExclusive: number) => number;

/** Uniform integer in [0, maxExclusive) from the platform CSPRNG, without modulo bias. */
export const secureRandomInt: RandomInt = maxExclusive => {
  if (!Number.isSafeInteger(maxExclusive) || maxExclusive < 1 || maxExclusive > 2 ** 32) throw new Error('Invalid random bound');
  const limit = Math.floor(2 ** 32 / maxExclusive) * maxExclusive;
  const buffer = new Uint32Array(1);
  do globalThis.crypto.getRandomValues(buffer); while (buffer[0] >= limit);
  return buffer[0] % maxExclusive;
};

/** Fisher-Yates shuffle in place using the given random source. */
export function shuffle<T>(items: T[], random: RandomInt): T[] {
  for (let i = items.length - 1; i > 0; i--) {
    const j = random(i + 1);
    [items[i], items[j]] = [items[j], items[i]];
  }
  return items;
}

/** Decoys per transaction, validated and clamped so one real id plus decoys fits a request. */
export function normalizeDecoys(decoys: number | undefined): number {
  if (decoys === undefined) return DEFAULT_DECOYS;
  if (!Number.isSafeInteger(decoys) || decoys < 0) throw new Error('Invalid decoy count');
  return Math.min(decoys, MAX_BATCH - 1);
}

/** Most real ids that can share one request while each keeps its full set of decoys. */
export function realPerRequest(decoys: number): number {
  return Math.max(1, Math.floor(MAX_BATCH / (decoys + 1)));
}

/**
 * Request size for a given number of real ids. Real counts are rounded up to a
 * power of two (capped by realPerRequest) so the batch size reveals only a
 * coarse bucket, never the exact number of matches.
 */
export function paddedSize(realCount: number, decoys: number): number {
  if (decoys === 0) return realCount;
  const cap = realPerRequest(decoys);
  let bucket = 1;
  while (bucket < realCount) bucket *= 2;
  return Math.min(MAX_BATCH, Math.min(bucket, cap) * (decoys + 1));
}

/** Bounded pool of transaction ids seen in streamed compact blocks. */
export class DecoyPool {
  private ids: string[] = [];
  private index = new Set<string>();
  private next = 0;

  get size() { return this.ids.length; }

  add(txid: string) {
    if (this.index.has(txid)) return;
    if (this.ids.length < POOL_LIMIT) {
      this.ids.push(txid);
    } else {
      // Ring buffer: replace the oldest id so decoys stay close to the current block range.
      this.index.delete(this.ids[this.next]);
      this.ids[this.next] = txid;
      this.next = (this.next + 1) % POOL_LIMIT;
    }
    this.index.add(txid);
  }

  /** Up to `count` distinct ids, none of which appear in `exclude`. */
  sample(count: number, exclude: Set<string>, random: RandomInt): string[] {
    const candidates = this.ids.filter(id => !exclude.has(id));
    const picked: string[] = [];
    while (picked.length < count && candidates.length) {
      const j = random(candidates.length);
      picked.push(candidates[j]);
      candidates[j] = candidates[candidates.length - 1];
      candidates.pop();
    }
    return picked;
  }
}

/**
 * Builds one padded, shuffled request from real ids. `exclude` must hold every
 * real id found so far so a user's own transaction is never used as a decoy.
 */
export function buildPaddedRequest(real: string[], pool: DecoyPool, decoys: number, exclude: Set<string>, random: RandomInt) {
  const target = paddedSize(real.length, decoys);
  const filler = pool.sample(Math.max(0, target - real.length), exclude, random);
  const txids = shuffle([...real, ...filler], random);
  return { txids, decoyCount: filler.length };
}
