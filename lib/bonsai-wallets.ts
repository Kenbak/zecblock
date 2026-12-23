/**
 * Wallets with released Bonsai (post-quantum) support, for /quantum.
 *
 * Editorial list, updated by hand. Add a wallet only with a public release
 * that ships Bonsai support, and link that release as the source. Draft
 * branches, forks and announcements do not count. Re-check on each update.
 */
export interface BonsaiWallet {
  name: string;
  kind: string;
  support: string;
  version: string;
  released: string; // YYYY-MM-DD
  href: string;
  /** A self-hosted image under /public, or the gold-square mark drawn in CSS (zipherd's own mark, as on /zipherd). */
  logo: { src: string } | { mark: 'gold-square' };
}

export const BONSAI_WALLETS_CHECKED = '2026-12-23';

export const BONSAI_WALLETS: BonsaiWallet[] = [
  {
    name: 'Vizor',
    kind: 'Desktop and mobile wallet',
    support: 'Post-quantum vault, including Keystone signing from v0.0.69',
    version: 'v0.0.69',
    released: '2026-12-16',
    href: 'https://github.com/chainapsis/vizor-wallet/releases/tag/release/v0.0.69',
    logo: { src: '/brands/vizor.png' },
  },
  {
    name: 'Zodl',
    kind: 'Android wallet',
    support: 'Post-quantum transparent addresses and moving funds into them',
    version: '3.23.0',
    released: '2026-12-18',
    href: 'https://github.com/zodl-inc/zodl-android/releases/tag/3.23.0-4446',
    logo: { src: '/brands/zodl.png' },
  },
  {
    name: 'Keystone',
    kind: 'Hardware signer (with Vizor)',
    support: 'Signs post-quantum vault deposits and withdrawals by QR code',
    version: 'firmware 4.0.6',
    released: '2026-12-22',
    href: 'https://github.com/KeystoneHQ/keystone3-firmware/releases/tag/4.0.6',
    logo: { src: '/brands/orgs/keystone.png' },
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
