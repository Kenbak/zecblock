/**
 * Wallets with released Bonsai (post-quantum) support, for /quantum.
 *
 * Editorial list, updated by hand. Add a wallet only with a public release
 * that ships Bonsai support, and link that release as the source. Draft
 * branches, forks and announcements do not count. The wallet must be able to
 * hold Bonsai coins: paying a tu1 address is not enough. `version` is the first
 * release with support, so later updates of a wallet do not make it stale.
 * Re-check on each update.
 */
export interface BonsaiWallet {
  name: string;
  kind: string;
  support: string;
  /** First public release that ships Bonsai support. */
  version: string;
  released: string; // YYYY-MM-DD
  href: string;
  /** A self-hosted image under /public, or the gold-square mark drawn in CSS (zipherd's own mark, as on /zipherd). */
  logo: { src: string } | { mark: 'gold-square' };
}

export const BONSAI_WALLETS_CHECKED = '2026-12-25';

export const BONSAI_WALLETS: BonsaiWallet[] = [
  {
    name: 'Vizor',
    kind: 'Desktop and mobile wallet',
    support: 'Post-quantum vault. Keystone signing since v0.0.69',
    version: 'v0.0.68',
    released: '2026-12-15',
    href: 'https://github.com/chainapsis/vizor-wallet/releases/tag/release/v0.0.68',
    logo: { src: '/brands/vizor.png' },
  },
  {
    name: 'Zodl',
    kind: 'iPhone and Android wallet',
    support: 'Post-quantum transparent addresses and moving funds into them',
    version: '3.23.0',
    released: '2026-12-18',
    href: 'https://github.com/zodl-inc/zodl-android/releases/tag/3.23.0-4446',
    logo: { src: '/brands/zodl.png' },
  },
  {
    name: 'Zkool',
    kind: 'Mobile and desktop wallet',
    support: 'Receives, pays and spends post-quantum coins',
    version: '6.40.1',
    released: '2026-12-17',
    href: 'https://github.com/hhanh00/zkool2/releases/tag/zkool-v6.40.1',
    logo: { src: '/brands/wallets/zkool.png' },
  },
  {
    name: 'Noir Wallet',
    kind: 'Chrome extension',
    support: '“Quantum-Safe” ZEC address, transfers, and moving funds into it',
    version: 'v2.2.0',
    released: '2026-12-13',
    href: 'https://github.com/NoirWallet/noir-wallet/releases/tag/v2.2.0',
    logo: { src: '/brands/orgs/noir-wallet.png' },
  },
  {
    name: 'Zafu',
    kind: 'Chrome extension',
    support: 'Receives on post-quantum addresses, pays them, and shields from them',
    version: 'v29.13.0',
    released: '2026-12-17',
    href: 'https://github.com/rotkonetworks/zafu/releases/tag/v29.13.0',
    logo: { src: '/brands/wallets/zafu.png' },
  },
  {
    name: 'Keystone',
    kind: 'Hardware signer (with Vizor)',
    support: 'Signs post-quantum vault deposits and withdrawals by QR code',
    version: '4.0.6',
    released: '2026-12-22',
    href: 'https://github.com/KeystoneHQ/keystone3-firmware/releases/tag/4.0.6',
    logo: { src: '/brands/orgs/keystone.png' },
  },
  {
    name: 'Zigner',
    kind: 'Offline signer on an Android phone (with Zafu)',
    support: 'Signs post-quantum payments by QR code. Experimental: its developers say not to protect anything of value with it',
    version: 'v0.20.0',
    released: '2026-12-17',
    href: 'https://github.com/rotkonetworks/zigner/releases/tag/v0.20.0',
    logo: { src: '/brands/wallets/zigner.png' },
  },
  {
    name: 'zipherd',
    kind: 'Server wallet',
    support: 'Bonsai addresses and payments from NU8',
    version: 'v0.3.0',
    released: '2026-12-15',
    href: 'https://github.com/atmospherelabs-dev/zipher-server/releases/tag/v0.3.0',
    logo: { mark: 'gold-square' },
  },
];
