/**
 * Wallets with released Bonsai (post-quantum) support, for /quantum.
 *
 * Editorial list, updated by hand. Add a wallet only with a public release
 * that ships Bonsai support. Draft branches, forks and announcements do not
 * count. The wallet must be able to hold Bonsai coins: paying a tu1 address is
 * not enough. The page shows each wallet's latest GitHub release, read by our
 * server (lib/bonsai-wallets-server.ts); the release written here is what it
 * shows when GitHub cannot be read.
 */
export interface WalletRelease {
  version: string;
  released: string; // YYYY-MM-DD
  href: string;
}

export interface BonsaiWallet extends WalletRelease {
  name: string;
  kind: string;
  support: string;
  /** GitHub repository whose releases are the wallet's versions. */
  repo: string;
  /** A self-hosted image under /public, or the gold-square mark drawn in CSS (zipherd's own mark, as on /zipherd). */
  logo: { src: string } | { mark: 'gold-square' };
}

const versionNumbers = (version: string) => version.replace(/^v/, '').split('.').map(Number);

function isOlder(a: string, b: string): boolean {
  const [x, y] = [versionNumbers(a), versionNumbers(b)];
  const i = x.findIndex((n, k) => n !== y[k]);
  return i !== -1 && x[i] < y[i];
}

/**
 * The wallet with the release GitHub reports as latest. Anything unexpected
 * (a prerelease, a tag without a version, a link outside the repository, an
 * older version) keeps the release written in the list.
 */
export function withLatestRelease(wallet: BonsaiWallet, release: unknown): BonsaiWallet {
  if (!release || typeof release !== 'object') return wallet;
  const { tag_name: tag, html_url: href, published_at: at, draft, prerelease } = release as Record<string, unknown>;
  if (draft || prerelease || typeof tag !== 'string' || typeof href !== 'string' || typeof at !== 'string') return wallet;
  const version = tag.match(/(?:^|[/-])(v?\d+\.\d+\.\d+)(?:-\d+)?$/)?.[1];
  if (!version || !/^\d{4}-\d{2}-\d{2}T/.test(at)) return wallet;
  if (!href.startsWith(`https://github.com/${wallet.repo}/releases/tag/`)) return wallet;
  if (isOlder(version, wallet.version)) return wallet;
  return { ...wallet, version, released: at.slice(0, 10), href };
}

export const BONSAI_WALLETS_CHECKED = '2026-12-25';

export const BONSAI_WALLETS: BonsaiWallet[] = [
  {
    name: 'Vizor',
    kind: 'Desktop and mobile wallet',
    support: 'Post-quantum vault, also with a Keystone signer',
    repo: 'chainapsis/vizor-wallet',
    version: 'v0.0.73',
    released: '2026-12-24',
    href: 'https://github.com/chainapsis/vizor-wallet/releases/tag/release/v0.0.73',
    logo: { src: '/brands/vizor.png' },
  },
  {
    name: 'Zodl',
    kind: 'iPhone and Android wallet',
    support: 'Post-quantum transparent addresses and moving funds into them',
    repo: 'zodl-inc/zodl-android',
    version: '3.24.0',
    released: '2026-12-23',
    href: 'https://github.com/zodl-inc/zodl-android/releases/tag/3.24.0-4530',
    logo: { src: '/brands/zodl.png' },
  },
  {
    name: 'Zkool',
    kind: 'Mobile and desktop wallet',
    support: 'Receives, pays and spends post-quantum coins',
    repo: 'hhanh00/zkool2',
    version: 'v6.41.0',
    released: '2026-12-22',
    href: 'https://github.com/hhanh00/zkool2/releases/tag/zkool-v6.41.0',
    logo: { src: '/brands/wallets/zkool.png' },
  },
  {
    name: 'Noir Wallet',
    kind: 'Chrome extension',
    support: '“Quantum-Safe” ZEC address, transfers, and moving funds into it',
    repo: 'NoirWallet/noir-wallet',
    version: 'v2.3.1',
    released: '2026-12-24',
    href: 'https://github.com/NoirWallet/noir-wallet/releases/tag/v2.3.1',
    logo: { src: '/brands/orgs/noir-wallet.png' },
  },
  {
    name: 'Zafu',
    kind: 'Chrome extension',
    support: 'Receives on post-quantum addresses, pays them, and shields from them',
    repo: 'rotkonetworks/zafu',
    version: 'v30.0.0',
    released: '2026-12-17',
    href: 'https://github.com/rotkonetworks/zafu/releases/tag/v30.0.0',
    logo: { src: '/brands/wallets/zafu.png' },
  },
  {
    name: 'Keystone',
    kind: 'Hardware signer (with Vizor)',
    support: 'Signs post-quantum vault deposits and withdrawals by QR code',
    repo: 'KeystoneHQ/keystone3-firmware',
    version: '4.0.6',
    released: '2026-12-22',
    href: 'https://github.com/KeystoneHQ/keystone3-firmware/releases/tag/4.0.6',
    logo: { src: '/brands/orgs/keystone.png' },
  },
  {
    name: 'Zigner',
    kind: 'Offline signer on an Android phone (with Zafu)',
    support: 'Signs post-quantum payments by QR code. Experimental: its developers say not to protect anything of value with it',
    repo: 'rotkonetworks/zigner',
    version: 'v0.20.0',
    released: '2026-12-17',
    href: 'https://github.com/rotkonetworks/zigner/releases/tag/v0.20.0',
    logo: { src: '/brands/wallets/zigner.png' },
  },
  {
    name: 'zipherd',
    kind: 'Server wallet',
    support: 'Bonsai addresses and payments from NU8',
    repo: 'atmospherelabs-dev/zipher-server',
    version: 'v0.6.5',
    released: '2026-12-23',
    href: 'https://github.com/atmospherelabs-dev/zipher-server/releases/tag/v0.6.5',
    logo: { mark: 'gold-square' },
  },
];
