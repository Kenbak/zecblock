import { CROSSLINK_URL, MAINNET_URL, TESTNET_URL } from './config';
import type { NavigationNetwork } from './navigation';
import { detectAddressType } from './zcash';

const sites = {
  mainnet: new URL(MAINNET_URL),
  testnet: new URL(TESTNET_URL),
  crosslink: new URL(CROSSLINK_URL),
};
const mainnetAliases = ['www.zecblock.com', 'cipherscan.app', 'www.cipherscan.app'];

function explorerHref(input: string, network: NavigationNetwork): string | null {
  const link = /^https?:\/\//i.test(input) ? input : 'https://' + input;
  // Only a hostname and optional port may precede the path.
  if (!/^https?:\/\/[a-z0-9.-]+(?::\d+)?(?:[/?#]|$)/i.test(link)) return null;
  try {
    const url = new URL(link);
    if (url.port || url.pathname.startsWith('//')) return null;
    const site = mainnetAliases.includes(url.hostname) ? sites.mainnet
      : Object.values(sites).find(candidate => candidate.hostname === url.hostname);
    if (!site) return null;
    const path = url.pathname + url.search + url.hash;
    return site === sites[network] ? path : site.origin + path;
  } catch {
    return null;
  }
}

// An explicit null href means a pasted link with no explorer destination.
export function parseSearchInput(query: string, network: NavigationNetwork): { value: string; href?: string | null } {
  const value = query.trim();
  const height = value.replace(/^#[ \u00a0\u202f]*/, '');
  if (/^\d+$/.test(height)) return { value: height };
  if (/^\d{1,3}([, \u00a0\u202f])\d{3}(?:\1\d{3})*$/.test(height) || /^\d{1,3}(?:\.\d{3}){2,}$/.test(height)) {
    return { value: height.replace(/\D/g, '') };
  }

  if (/^zcash:/i.test(value)) {
    const [recipient, params] = value.slice(6).split('?');
    const address = recipient || new URLSearchParams(params).get('address');
    if (address && /^[a-z0-9]+$/i.test(address) && detectAddressType(address) !== 'invalid') return { value: address };
  }

  const bareDomain = /^(?:[^\s./?#]+\.)+[a-z]+(?:[/:?#]|$)/i;
  if (bareDomain.test(value) || /^(?:[a-z][\w+.-]*:\/\/|javascript:|\/\/)/i.test(value)) {
    return { value, href: explorerHref(value, network) };
  }
  return { value };
}
