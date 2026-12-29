/**
 * Quantum readiness view model.
 *
 * Inputs are exact zatoshi integers from two public v1 endpoints:
 * - /v1/shielded-pools/overview: chain value-pool balances (`current.*`).
 * - /v1/transparent/exposed/summary: unspent transparent ZEC whose public key
 *   is on-chain. `total_balance` covers addresses that have spent (or whose key
 *   appeared in a P2PK or bare-multisig script); `combined_total_balance` adds
 *   unspent P2PK and bare-multisig outputs, which have no address.
 *
 * `bonsai` (NU8) is unspent post-quantum Bonsai ZEC. Bonsai coins are part of
 * the transparent pool but are locked to a hash-based key, so they are neither
 * exposed nor "key still hidden".
 *
 * "Key still hidden" is derived as the transparent pool minus the key-on-chain
 * and Bonsai balances. The two sources refresh separately, so it is an approximation and is
 * clamped at zero. A missing source leaves a value null (unknown), never zero.
 */

export const ZAT_PER_ZEC = BigInt(100_000_000);

export interface PoolBalances {
  sprout: bigint | null;
  sapling: bigint | null;
  orchard: bigint | null;
  ironwood: bigint | null;
  transparent: bigint | null;
}

export interface QuantumReadiness {
  pools: PoolBalances;
  /** Transparent ZEC whose public key is already on-chain. */
  exposed: { zat: bigint; addressZat: bigint | null; addresses: number | null; updatedAt: string | null } | null;
  hiddenTransparentZat: bigint | null;
  exposedShare: number | null;
  /** Unspent post-quantum (Bonsai) ZEC; null when the source omits it. */
  bonsaiZat: bigint | null;
  /** Bonsai as a share of the transparent pool. */
  bonsaiShare: number | null;
  /** Transparent ZEC neither exposed nor in Bonsai, as a share of the pool. */
  hiddenShare: number | null;
  /** Ironwood as a share of all shielded ZEC (Sprout, Sapling, Orchard, Ironwood). */
  ironwoodShare: number | null;
  /** Sprout + Sapling + Orchard: pools whose notes ZIP 2005 does not make recoverable. */
  olderShieldedZat: bigint | null;
}

export function toZat(value: unknown): bigint | null {
  if (typeof value === 'bigint') return value >= BigInt(0) ? value : null;
  if (typeof value === 'number' && Number.isSafeInteger(value) && value >= 0) return BigInt(value);
  if (typeof value === 'string' && /^\d+$/.test(value)) return BigInt(value);
  return null;
}

function share(part: bigint | null, whole: bigint | null): number | null {
  if (part === null || whole === null || whole <= BigInt(0)) return null;
  // 1e-9 of the whole (1e-7 %): an early post-quantum share is not truncated to 0.
  return Number((part * BigInt(1_000_000_000)) / whole) / 1_000_000_000;
}

function sum(values: Array<bigint | null>): bigint | null {
  return values.some(value => value === null) ? null : values.reduce<bigint>((total, value) => total + (value as bigint), BigInt(0));
}

export function buildQuantumReadiness(poolOverview: unknown, exposedSummary: unknown): QuantumReadiness {
  const current = (poolOverview as { current?: Record<string, unknown> } | null)?.current ?? {};
  const pools: PoolBalances = {
    sprout: toZat(current.sprout),
    sapling: toZat(current.sapling),
    orchard: toZat(current.orchard),
    ironwood: toZat(current.ironwood),
    transparent: toZat(current.transparent),
  };

  const summary = exposedSummary as Record<string, unknown> | null;
  const exposedZat = summary ? toZat(summary.combined_total_balance) : null;
  const exposed = exposedZat === null ? null : {
    zat: exposedZat,
    addressZat: toZat(summary?.total_balance),
    addresses: typeof summary?.total_addresses === 'number' ? summary.total_addresses : null,
    updatedAt: typeof summary?.last_updated === 'string' ? summary.last_updated : null,
  };

  const bonsaiZat = toZat((summary?.bonsai as Record<string, unknown> | undefined)?.total_balance);
  const notHidden = exposed ? exposed.zat + (bonsaiZat ?? BigInt(0)) : null;
  const hiddenTransparentZat = notHidden !== null && pools.transparent !== null
    ? (pools.transparent > notHidden ? pools.transparent - notHidden : BigInt(0))
    : null;
  const olderShieldedZat = sum([pools.sprout, pools.sapling, pools.orchard]);

  return {
    pools,
    exposed,
    hiddenTransparentZat,
    exposedShare: share(exposed?.zat ?? null, pools.transparent),
    bonsaiZat,
    bonsaiShare: share(bonsaiZat, pools.transparent),
    hiddenShare: share(hiddenTransparentZat, pools.transparent),
    ironwoodShare: share(pools.ironwood, sum([olderShieldedZat, pools.ironwood])),
    olderShieldedZat,
  };
}

/** Compact ZEC for headline figures: 7.45M, 312.6K, 788. */
export function formatCompactZec(zat: bigint | null): string {
  if (zat === null) return '—';
  const zec = Number(zat / ZAT_PER_ZEC) + Number(zat % ZAT_PER_ZEC) / 1e8;
  if (zec >= 1e6) return `${(zec / 1e6).toFixed(2)}M`;
  if (zec >= 1e3) return `${(zec / 1e3).toFixed(1)}K`;
  // Small balances (early post-quantum ZEC, testnet) keep two decimals so
  // 2.5 never reads as 3; whole amounts stay plain.
  if (zec >= 100) return Math.round(zec).toLocaleString('en-US');
  // Below a cent, keep two significant digits so fees never read as 0.
  if (zec > 0 && zec < 0.01) return zec.toLocaleString('en-US', { maximumSignificantDigits: 2 });
  return zec.toLocaleString('en-US', { maximumFractionDigits: 2 });
}

/** A 0–1 share as a percent. Whole percents from 1%; below that, two significant digits, so a non-zero share never reads 0%. */
export function formatShare(value: number | null): string {
  if (value === null || !Number.isFinite(value)) return '—';
  const pct = value * 100;
  if (pct === 0) return '0%';
  if (pct >= 1) return `${Math.round(pct)}%`;
  if (pct < 0.0001) return '<0.0001%';
  return `${pct.toLocaleString('en-US', { maximumSignificantDigits: 2 })}%`;
}

/**
 * Bonsai (ZPQ-B2SB-160, crate zpq-blake2-160 0.4) facts from the
 * valargroup/bonsai README and spec: BLAKE2s and BLAKE2b hashing (it replaced
 * SHA-2 in 0.4), 40-byte public key, 7,812-byte signature, 160-bit target. The
 * parameters changed during review before NU8, so the page shows the date these
 * were read. Ledger timing is the project's p90
 * signing time on a physical Nano S Plus with the Thumb-2 streaming signer
 * (9.46 s; median 8.38 s).
 */
export const BONSAI = {
  url: 'https://bonsai.zakura.com',
  repo: 'https://github.com/valargroup/bonsai',
  signatureBytes: 7812,
  publicKeyBytes: 40,
  securityBits: 160,
  ledgerSignSeconds: 10,
  asOf: 'December 7, 2026',
} as const;

/**
 * Ironwood's post-quantum path. Soundness: in-place upgrade announced by Zcash Labs for January 2027 (no height yet).
 * Privacy: a separate step with no date. Zcash Labs proposed ECDH plus ML-KEM-1024 on 2026-12-24
 * (its own ZIP is still being written), carried in the 1,600-byte action payload drafted for NU9.
 * Xiphos is an earlier draft design for the same job.
 */
export const IRONWOOD_PQ = {
  soundTarget: 'January 2027',
  /** Hinoki, the hash-based proof system announced for NU9 on 2026-12-29. Figures are Zakura's, for a standard payment. */
  hinokiUrl: 'https://zakura.com/pq/hinoki/',
  hinokiAnnouncementUrl: 'https://x.com/ZakuraZcash/status/2137919477241217114',
  hinokiCodeUrl: 'https://github.com/zakura-core/common/tree/main/crates/hinoki',
  hinokiProofKb: 68,
  hinokiProvingMs: 529,
  hinokiVerifyMs: 42,
  hinokiAsOf: 'December 29, 2026',
  privacyProposalUrl: 'https://x.com/ZcashLabs/status/2136137636498788453',
  payloadDraftZipUrl: 'https://github.com/zcash/zips/pull/1605',
  xiphosDraftZipUrl: 'https://github.com/zcash/zips/pull/1499',
  payloadBytes: 1_600,
  /** Compact-sync bytes a wallet downloads per Ironwood action, before the payload. */
  compactActionBytes: 148,
} as const;

/** NU8 (Bonsai) activated on the public Zcash testnet at this block on 2026-12-11. */
export const PUBLIC_TESTNET_NU8_HEIGHT = 4_726_000;

export type BonsaiPhase = 'live' | 'scheduled' | 'testnet' | 'bonsai-testnet';

/**
 * Where Bonsai stands on the network being viewed, from the serving node's
 * upgrade schedule: live once NU8 is active, scheduled once the node reports an
 * NU8 height, otherwise live only on the public testnet. The separate Bonsai
 * Testnet always runs it.
 */
export function bonsaiPhase({ nu8Height, height, bonsaiTestnet = false }:
  { nu8Height: number | null; height: number | null; bonsaiTestnet?: boolean }): BonsaiPhase {
  if (nu8Height !== null && height !== null && height >= nu8Height) return 'live';
  if (bonsaiTestnet) return 'bonsai-testnet';
  if (nu8Height !== null) return 'scheduled';
  return 'testnet';
}

/** Short status for the roadmap and the Bonsai card. */
export const BONSAI_PHASE_LABELS: Record<BonsaiPhase, string> = {
  live: 'Live',
  scheduled: 'Scheduled',
  testnet: 'On testnet',
  'bonsai-testnet': 'Testnet',
};

/**
 * How often every view of the post-quantum supply refreshes. The API serves
 * one per-block figure (server/api/lib/bonsai-supply.js); a shared interval
 * keeps the views on the same block.
 */
export const BONSAI_REFRESH_MS = 60_000;
