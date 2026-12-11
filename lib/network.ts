export type AppNetwork = 'mainnet' | 'testnet' | 'crosslink-testnet';

/**
 * Normalize the build-time network selector in one place so metadata, API
 * routing, and visible network labels cannot disagree.
 */
export function getConfiguredNetwork(): AppNetwork | undefined {
  const configured = process.env.NEXT_PUBLIC_NETWORK;

  if (configured === 'mainnet' || configured === 'testnet') {
    return configured;
  }

  // `crosslink` is a legacy deployment value. New configuration should use
  // the explicit `crosslink-testnet` name documented in DEPLOYMENT.md.
  if (configured === 'crosslink' || configured === 'crosslink-testnet') {
    return 'crosslink-testnet';
  }

  return undefined;
}

/**
 * The one visible "which network am I looking at" label — used by every
 * page-level network badge (tx detail, block detail, …) so they can't drift
 * into different wording for the same three states.
 */
/**
 * A private devnet (such as Valar's post-quantum pqnet) is built in testnet
 * mode and names itself through NEXT_PUBLIC_NETWORK_LABEL. Its Regtest block
 * timestamps can be synthetic, so wall-clock freshness checks do not apply.
 */
export function isPrivateDevnet(): boolean {
  return Boolean(process.env.NEXT_PUBLIC_NETWORK_LABEL?.trim()) && !isBonsaiTestnet();
}

/**
 * The Bonsai Testnet: Valar's public NU8 network forked from Zcash Testnet,
 * with post-quantum (Bonsai) payments active. Built in testnet mode with
 * NEXT_PUBLIC_NETWORK_VARIANT=bonsai-testnet. Unlike a private devnet it has
 * real block times and is long-lived, so it is not treated as one.
 */
export function isBonsaiTestnet(): boolean {
  return process.env.NEXT_PUBLIC_NETWORK_VARIANT?.trim() === 'bonsai-testnet';
}

/**
 * Where to try a post-quantum payment from this network: this site's own page
 * where post-quantum payments and a faucet run (Bonsai Testnet, private
 * devnets), otherwise the Bonsai Testnet's page. Public testnet has NU8 but no
 * post-quantum faucet, so it links out rather than through a redirect.
 */
export function tryPostQuantumHref(): string {
  return isBonsaiTestnet() || isPrivateDevnet() ? '/try-post-quantum' : 'https://bonsai-testnet.zecblock.com/try-post-quantum';
}

/** The network's name in sentences and headings, e.g. "Bonsai Testnet". */
export const BONSAI_TESTNET_NAME = 'Bonsai Testnet';

export function getNetworkLabel(): string {
  // A private devnet built in testnet mode (such as Valar's post-quantum
  // pqnet) names itself instead of claiming to be the public testnet.
  const override = process.env.NEXT_PUBLIC_NETWORK_LABEL?.trim();
  if (override) return override;
  const network = getConfiguredNetwork();
  if (network === 'testnet') return 'ZCASH TESTNET (TAZ)';
  if (network === 'crosslink-testnet') return 'ZCASH CROSSLINK TESTNET';
  return 'ZCASH MAINNET';
}

/**
 * Public API helpers append their own `/v1/...` paths. Accept the legacy
 * Crosslink setting that ended in `/api`, but normalize every configured base
 * to an origin-style URL so callers cannot accidentally request `/v1/v1/...`.
 */
export function normalizeApiBaseUrl(value: string): string {
  const withoutTrailingSlashes = value.trim().replace(/\/+$/, '');
  return withoutTrailingSlashes.replace(/\/(?:api|v1)$/i, '');
}
