/**
 * Plain-language summary of the current shielded supply, for page intros that
 * search engines and AI assistants read as server HTML. Source:
 * /v1/shielded-pools/overview (integer zatoshis, decimal strings or numbers).
 */

const ZAT_PER_COIN = BigInt(100_000_000);

const POOLS = [
  { key: 'ironwood', name: 'Ironwood' },
  { key: 'orchard', name: 'Orchard' },
  { key: 'sapling', name: 'Sapling' },
  { key: 'sprout', name: 'Sprout' },
] as const;

export interface PoolSummary {
  shieldedZat: bigint;
  supplyZat: bigint;
  /** Non-empty pools, largest first. */
  pools: { name: string; zat: bigint }[];
  change30dZat: bigint | null;
  updatedAt: string | null;
  height: number | null;
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

function toZat(value: unknown): bigint | null {
  if (typeof value === 'number' && Number.isSafeInteger(value)) return BigInt(value);
  if (typeof value === 'string' && /^-?\d+$/.test(value)) return BigInt(value);
  return null;
}

/** Null when any balance is missing: a partial split would misstate the others. */
export function parsePoolSummary(body: unknown): PoolSummary | null {
  if (!isRecord(body)) return null;
  const data = isRecord(body.data) ? body.data : body;
  const current = isRecord(data.current) ? data.current : null;
  if (!current) return null;
  const shieldedZat = toZat(current.shielded);
  const supplyZat = toZat(current.chainSupply);
  if (shieldedZat == null || supplyZat == null || supplyZat <= BigInt(0) || shieldedZat < BigInt(0)) return null;
  const pools = POOLS.map(pool => ({ name: pool.name, zat: toZat(current[pool.key]) }));
  if (pools.some(pool => pool.zat == null)) return null;
  const nonEmpty = (pools as { name: string; zat: bigint }[])
    .filter(pool => pool.zat > BigInt(0))
    .sort((a, b) => (b.zat > a.zat ? 1 : b.zat < a.zat ? -1 : 0));
  const deltas = isRecord(data.deltas) && isRecord(data.deltas.shielded) ? data.deltas.shielded : null;
  const meta = isRecord(body.meta) ? body.meta : null;
  const height = meta && typeof meta.indexedHeight === 'number' && Number.isSafeInteger(meta.indexedHeight) ? meta.indexedHeight : null;
  const updatedAt = typeof current.updatedAt === 'string' && Number.isFinite(Date.parse(current.updatedAt)) ? current.updatedAt : null;
  return { shieldedZat, supplyZat, pools: nonEmpty, change30dZat: deltas ? toZat(deltas['30d']) : null, updatedAt, height };
}

/** "4.92 million", "240,000", "1,200", "37". Rounded for reading, never for accounting. */
export function roughAmount(zat: bigint): string {
  const coins = Number(zat < BigInt(0) ? -zat : zat) / Number(ZAT_PER_COIN);
  if (coins >= 1_000_000) return `${Number((coins / 1_000_000).toFixed(2))} million`;
  const step = coins >= 10_000 ? 1_000 : coins >= 1_000 ? 100 : 1;
  return (Math.round(coins / step) * step).toLocaleString('en-US');
}

function list(items: string[]): string {
  if (items.length <= 1) return items.join('');
  return `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`;
}

export interface PoolSummaryText {
  lead: string;
  split: string | null;
  change: string | null;
  stamp: string | null;
}

export function describePoolSummary(summary: PoolSummary, currency: string): PoolSummaryText {
  const percent = Math.round(Number((summary.shieldedZat * BigInt(10_000)) / summary.supplyZat) / 100);
  const lead = `Right now about ${roughAmount(summary.shieldedZat)} ${currency}, roughly ${percent}% of the supply, is held in Zcash’s shielded pools.`;

  let split: string | null = null;
  const [top, ...rest] = summary.pools;
  if (top && summary.shieldedZat > BigInt(0)) {
    const opening = top.zat * BigInt(2) > summary.shieldedZat
      ? `Most of it, about ${roughAmount(top.zat)}, is in ${top.name}.`
      : `${top.name} holds the most, about ${roughAmount(top.zat)}.`;
    const others = rest.map((pool, i) => (i === 0 ? `${pool.name} holds about ${roughAmount(pool.zat)}` : `${pool.name} about ${roughAmount(pool.zat)}`));
    split = others.length ? `${opening} ${list(others)}.` : opening;
  }

  let change: string | null = null;
  const delta = summary.change30dZat;
  if (delta != null && (delta >= ZAT_PER_COIN || delta <= -ZAT_PER_COIN)) {
    change = `That is about ${roughAmount(delta)} ${delta > BigInt(0) ? 'more' : 'less'} than a month ago.`;
  }

  let stamp: string | null = null;
  if (summary.updatedAt) {
    const when = new Date(summary.updatedAt);
    const date = when.toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
    const time = when.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'UTC' });
    stamp = summary.height != null
      ? `Last updated ${date} at ${time} UTC, block ${summary.height.toLocaleString('en-US')}.`
      : `Last updated ${date} at ${time} UTC.`;
  }

  return { lead, split, change, stamp };
}
