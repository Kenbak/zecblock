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

export const BONSAI_WALLETS_CHECKED = '2026-12-16';

export const BONSAI_WALLETS: BonsaiWallet[] = [
  {
    name: 'Vizor',
    kind: 'Desktop and mobile wallet',
    support: 'Optional post-quantum vault once NU8 activates',
    version: 'v0.0.68',
    released: '2026-12-15',
    href: 'https://github.com/chainapsis/vizor-wallet/releases/tag/release/v0.0.68',
    logo: { src: '/brands/vizor.png' },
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
