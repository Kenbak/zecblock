import { isBonsaiTestnet } from '@/lib/network';

export const HOME_FEED_TYPES = ['blocks', 'shielded', 'transactions', 'reorgs', 'miners', 'software', 'ironwood', 'poolsChart', 'pqStats', 'pqTransactions'] as const;
export type HomeFeedType = typeof HOME_FEED_TYPES[number];

/**
 * Post-quantum (Bonsai) feeds. They are valid saved choices everywhere, but
 * the card only offers and shows them while post-quantum views are visible
 * (see usePostQuantumVisibility): always on test networks, on mainnet once a
 * Bonsai coin exists. A saved one that is not visible falls back to the
 * slot default.
 */
export const POST_QUANTUM_HOME_FEEDS: readonly HomeFeedType[] = ['pqStats', 'pqTransactions'];

export function isPostQuantumHomeFeed(type: HomeFeedType): boolean {
  return POST_QUANTUM_HOME_FEEDS.includes(type);
}

export interface HomeFeedDefaults { left: HomeFeedType; right: HomeFeedType }

/** The Bonsai Testnet leads with its post-quantum activity; every other network with blocks and shielded activity. */
export function homeFeedDefaults(bonsaiTestnet: boolean): HomeFeedDefaults {
  return bonsaiTestnet ? { left: 'blocks', right: 'pqTransactions' } : { left: 'blocks', right: 'shielded' };
}

/** This build's slot defaults: the one source for app/page.tsx and the bootstrap script. */
export const HOME_FEED_DEFAULTS = homeFeedDefaults(isBonsaiTestnet());

export const HOME_FEED_STORAGE_KEYS = { left: 'cipherscan-home-card-left', right: 'cipherscan-home-card-right' } as const;

function homeFeedSlots(defaults: HomeFeedDefaults) {
  return [
    { key: HOME_FEED_STORAGE_KEYS.left, defaultType: defaults.left, attribute: 'data-home-left-pending' },
    { key: HOME_FEED_STORAGE_KEYS.right, defaultType: defaults.right, attribute: 'data-home-right-pending' },
  ];
}

export function homeFeedPendingAttribute(storageKey: string): string | undefined {
  return homeFeedSlots(HOME_FEED_DEFAULTS).find(slot => slot.key === storageKey)?.attribute;
}

// Only returning visitors with a different saved feed need to conceal the
// default table. This parser-time guard runs independently of Next's chunks.
// A failed chunk reveals the useful server snapshot immediately; a stalled
// hydration may conceal it for at most five seconds. Default/invalid/denied
// preferences never hide content or start a timer. No per-user server cache.
export function homeFeedPreferenceBootstrap(defaults: HomeFeedDefaults): string {
  return `(() => {
  if (location.pathname !== '/') return;
  const root = document.documentElement;
  const pending = [];
  for (const slot of ${JSON.stringify(homeFeedSlots(defaults))}) {
    try {
      const saved = localStorage.getItem(slot.key);
      if (${JSON.stringify(HOME_FEED_TYPES)}.includes(saved) && saved !== slot.defaultType) {
        root.setAttribute(slot.attribute, '');
        pending.push(slot.attribute);
      }
    } catch {}
  }
  if (!pending.length) return;
  let deadline;
  const cleanup = () => {
    clearTimeout(deadline);
    window.removeEventListener('error', onError, true);
    window.removeEventListener('unhandledrejection', onRejection);
    document.removeEventListener('home-feed-ready', onReady);
  };
  const showDefaults = () => {
    for (const attribute of pending) root.removeAttribute(attribute);
    cleanup();
  };
  const onReady = () => {
    if (pending.every(attribute => !root.hasAttribute(attribute))) cleanup();
  };
  const onError = event => {
    const script = event.target;
    const source = script?.tagName === 'SCRIPT' ? script.src : event.filename;
    if (typeof source === 'string' && source.includes('/_next/')) showDefaults();
  };
  const onRejection = event => {
    if (/ChunkLoadError|Loading chunk|Failed to fetch dynamically imported module/i.test(String(event.reason?.message || event.reason || ''))) showDefaults();
  };
  window.addEventListener('error', onError, true);
  window.addEventListener('unhandledrejection', onRejection);
  document.addEventListener('home-feed-ready', onReady);
  deadline = setTimeout(showDefaults, 5000);
})();`;
}

export const HOME_FEED_PREFERENCE_BOOTSTRAP = homeFeedPreferenceBootstrap(HOME_FEED_DEFAULTS);

/**
 * Height of the non-table home feed cards (charts, stat blocks), so they line
 * up with the table feeds beside them. The value lives in globals.css next to
 * the home table row height it is derived from; 336.5px is the fallback
 * outside the home page.
 */
export const HOME_FEED_CARD_HEIGHT = 'var(--home-feed-card-height, 336.5px)';
