// Only aggregate visits to these public landing pages. Never send identifiers,
// questions, search parameters, fragments, or arbitrary paths to analytics.
// Zift (formerly Ask) stays out: the privacy policy says it is excluded.
const PUBLIC_PAGES = new Set([
  '/', '/about', '/press', '/learn', '/learn/build', '/docs', '/tools', '/charts', '/network',
  '/network/attestations', '/network/wallet-servers', '/mining', '/pools', '/privacy', '/privacy-risks',
  '/ironwood', '/turnstile', '/zodl', '/pulse', '/crosschain', '/exchanges', '/usage-clock',
  '/valuation', '/blocks', '/txs', '/mempool', '/newsletter', '/governance',
  '/rich-list', '/network/nodes', '/network/block-speed', '/network/upgrades', '/reorgs',
  '/mining/orphans', '/mining/concentration', '/quantum', '/calendar', '/privacy/wallets',
  '/cards', '/zipherd', '/research',
  '/privacy-policy', '/terms',
]);
export function analyticsPageUrl(raw: string): string | null {
  try {
    const url = new URL(raw);
    if (!['https:', 'http:'].includes(url.protocol) || !PUBLIC_PAGES.has(url.pathname)) return null;
    return `${url.origin}${url.pathname}`;
  } catch { return null; }
}
