import { CROSSLINK_URL, MAINNET_URL, TESTNET_URL } from './config';
import type { NavigationNetwork } from './navigation';
import { detectAddressType } from './zcash';

const sites = {
  mainnet: new URL(MAINNET_URL),
  testnet: new URL(TESTNET_URL),
  crosslink: new URL(CROSSLINK_URL),
};
const aliases: Record<string, URL> = {
  'www.zecblock.com': sites.mainnet,
  'cipherscan.app': sites.mainnet,
  'www.cipherscan.app': sites.mainnet,
  'crosslink.cipherscan.app': sites.crosslink,
};

function explorerHref(input: string, network: NavigationNetwork): string | null {
  const link = /^https?:\/\//i.test(input) ? input : 'https://' + input;
  // Only a hostname and optional port may precede the path.
  if (!/^https?:\/\/[a-z0-9.-]+(?::\d+)?(?:[/?#]|$)/i.test(link)) return null;
  try {
    const url = new URL(link);
    if (url.port || url.pathname.startsWith('//')) return null;
    const site = Object.values(sites).find(candidate => candidate.hostname === url.hostname)
      ?? (Object.hasOwn(aliases, url.hostname) ? aliases[url.hostname] : null);
    if (!site) return null;
    const path = url.pathname + url.search + url.hash;
    return site === sites[network] ? path : site.origin + path;
  } catch {
    return null;
  }
}

export const isHexPrefixed = (value: string) => /^0x/i.test(value);

/** Normalize the input and resolve direct destinations before the search box tries other lookups. */
export function parseSearchInput(query: string, network: NavigationNetwork): { value: string; href?: string } {
  const value = query.trim();
  // An address has 40 or 64 digits; a hash can lose leading zeros on some chains.
  if (network === 'mainnet' && /^0x[a-f0-9]{40,64}$/i.test(value))
    return { value, href: `/crosschain?period=all&search=${value}#swaps` };

  const height = value.replace(/^#[ \u00a0\u202f]*/, '');
  if (/^\d+$/.test(height)) return { value: height };
  if (/^\d{1,3}([, \u00a0\u202f])\d{3}(?:\1\d{3})*$/.test(height) || /^\d{1,3}(?:\.\d{3}){2,}$/.test(height)) {
    return { value: height.replace(/\D/g, '') };
  }

  if (/^zcash:/i.test(value)) {
    const [recipient] = value.slice(6).split('?');
    let address = recipient || new URLSearchParams(value.slice(7)).get('address') || '';
    // QR codes carry Bech32 addresses in capitals; Base58 (t1, t3) is case-sensitive.
    if (/^(?:U|ZS|ZTESTSAPLING|TEX|TU)[A-Z0-9]+$/.test(address)) address = address.toLowerCase();
    if (/^[a-z0-9]+$/i.test(address) && detectAddressType(address) !== 'invalid') return { value: address };
  }

  const href = explorerHref(value, network);
  return href ? { value, href } : { value };
}
