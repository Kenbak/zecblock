import { getConfiguredNetwork } from '@/lib/network';
import crosslinkNetwork from './crosslink-network.json';

// Auto-detect network based on domain or env variable
function detectNetwork(): 'mainnet' | 'testnet' | 'crosslink' {
  // First check explicit env variable
  const configured = getConfiguredNetwork();
  if (configured === 'mainnet' || configured === 'testnet') return configured;
  if (configured === 'crosslink-testnet') return 'crosslink';

  // Auto-detect from domain (client-side only)
  if (typeof window !== 'undefined') {
    const hostname = window.location.hostname;
    if (hostname.includes('crosslink')) return 'crosslink';
    if (hostname.includes('testnet.')) return 'testnet';
    if (['zecblock.com', 'www.zecblock.com', 'cipherscan.app', 'www.cipherscan.app'].includes(hostname)) return 'mainnet';
  }

  // Default to testnet for local dev
  return 'testnet';
}

// Network configuration
export const NETWORK = detectNetwork();

export const isMainnet = NETWORK === 'mainnet';
export const isTestnet = NETWORK === 'testnet';
export const isCrosslink = NETWORK === 'crosslink';

// Currency display
export const CURRENCY = isCrosslink ? 'CTAZ' : isMainnet ? 'ZEC' : 'TAZ';

// Network display
export const NETWORK_LABEL = process.env.NEXT_PUBLIC_NETWORK_LABEL?.trim()
  || (isCrosslink ? 'CROSSLINK' : isMainnet ? 'MAINNET' : 'TESTNET');

// RPC config (server-side only)
export const RPC_CONFIG = {
  url: process.env.ZCASH_RPC_URL || (isMainnet ? 'http://localhost:8232' : 'http://localhost:18232'),
  cookie: process.env.ZCASH_RPC_COOKIE || '',
};

// Network colors
export const NETWORK_COLOR = isCrosslink ? 'text-cipher-purple' : isMainnet ? 'text-cipher-yellow' : 'text-gray-400';

// Domain URLs
export const MAINNET_URL = 'https://zecblock.com';
export const TESTNET_URL = 'https://testnet.zecblock.com';
export const CROSSLINK_URL = 'https://crosslink.zecblock.com';

// Crosslink staking constants (from zebra-consensus)
export const STAKING_DAY_PERIOD = crosslinkNetwork.stakingPeriod;
export const STAKING_DAY_WINDOW = crosslinkNetwork.stakingWindow;
export const STAKING_ACTION_DELAY_BLOCKS = crosslinkNetwork.stakingActionDelay;

// Known network upgrade activation heights
export interface NetworkUpgrade {
  name: string;
  zip: string;
  description: string;
  link?: string;
  linkText?: string;
  badge?: string;
  /** A governance height (vote snapshot, miner poll), not a protocol upgrade; changes the countdown wording. */
  kind?: 'governance';
}

export const NETWORK_UPGRADES: Record<number, NetworkUpgrade> = {
  3428143: {
    name: 'Ironwood (NU6.3)',
    zip: 'ZIP-258',
    description: 'Activates the Ironwood shielded pool with enhanced cryptographic foundations. ZEC holders can migrate from Orchard to Ironwood via ZIP-318 turnstile transactions.',
    link: '/ironwood',
  },
  3459350: {
    name: 'NU7 Coinholder Vote — Snapshot',
    zip: '',
    description: 'Eligibility snapshot for the NU7 coinholder vote. Spendable Ironwood funds at this height qualify to vote on issuance smoothing, Sprout deprecation, 25-second blocks, and upgrade schedule.',
    link: '/governance/nu7',
    linkText: 'View vote details →',
    badge: 'SNAPSHOT',
    kind: 'governance',
  },
  3591200: {
    name: 'NU7.1 Miner Poll — Voting Opens',
    zip: '',
    description: 'First block of the NU7.1 miner sentiment poll. From here to block 3,629,650, each block counts with the ballot in its coinbase.',
    link: '/governance/nu7-1-miner-poll',
    linkText: 'See the miner poll tally →',
    badge: 'POLL',
    kind: 'governance',
  },
  3629650: {
    name: 'NU7.1 Miner Poll — Voting Closes',
    zip: '',
    description: 'Last block of the NU7.1 miner sentiment poll. The tally is final once this block has 100 confirmations.',
    link: '/governance/nu7-1-miner-poll',
    linkText: 'See the miner poll tally →',
    badge: 'POLL',
    kind: 'governance',
  },
  3722500: {
    name: 'Sapling Pause Miner Poll — Voting Opens',
    zip: '',
    description: 'First block of the miner poll on pausing Sapling withdrawals. From here to block 3,753,600, each block counts with the ballot in its coinbase.',
    link: '/governance/sapling-pause-miner-poll',
    linkText: 'See the miner poll tally →',
    badge: 'POLL',
    kind: 'governance',
  },
  3753600: {
    name: 'Sapling Pause Miner Poll — Voting Closes',
    zip: '',
    description: 'Last block of the miner poll on pausing Sapling withdrawals. The tally is final once this block has 100 confirmations.',
    link: '/governance/sapling-pause-miner-poll',
    linkText: 'See the miner poll tally →',
    badge: 'POLL',
    kind: 'governance',
  },
  4134000: {
    name: 'Ironwood (NU6.3)',
    zip: 'ZIP-258',
    description: 'Activates the Ironwood shielded pool with enhanced cryptographic foundations. ZEC holders can migrate from Orchard to Ironwood via ZIP-318 turnstile transactions.',
    link: '/ironwood',
  },
};

export const STAKING_ACTIVATION_HEIGHT = crosslinkNetwork.stakingActivationHeight;
