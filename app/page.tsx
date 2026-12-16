import { readApiData } from '@/lib/api-client';
import Link from 'next/link';
import { SearchBar } from '@/components/SearchBar';
import { HomeBlocksProvider } from '@/components/HomeBlocksProvider';
import { SectionHeader } from '@/components/ui/SectionHeader';
import { BlockSectionIcon, MempoolSectionIcon, NetworkSectionIcon } from '@/components/icons/home-section';
import { HomeFeedCard } from '@/components/HomeFeedCard';
import { HOME_FEED_DEFAULTS, HOME_FEED_STORAGE_KEYS } from '@/lib/home-feed-preferences';
import { RelativeTimeProvider } from '@/components/RelativeTime';
import { RecentMempool } from '@/components/RecentMempool';
import { CrosslinkStats } from '@/components/CrosslinkStats';
import { StakingDayBanner } from '@/components/StakingDayBanner';
import { CrosslinkRecentBlocks } from '@/components/crosslink/CrosslinkRecentBlocks';
import { RecentTfcs } from '@/components/crosslink/RecentTfcs';
import { FinalizerRosterPreview } from '@/components/crosslink/FinalizerRosterPreview';
import { PulseWidget } from '@/components/PulseWidget';
import { HomeAbout } from '@/components/HomeAbout';
import { getHomeAbout } from '@/lib/home-about';
import { getApiUrl } from '@/lib/api-config';
import { isCrosslink, isTestnet } from '@/lib/config';
import { CROSSLINK_LATEST_RELEASE_URL } from '@/lib/crosslink-links';
import { fetchWithDeadline } from '@/lib/server-fetch';
import { retainLastGoodOrBuildFallback } from '@/lib/isr-fallback';
import { buildPageMetadata, getBaseUrl, getNetwork, getSiteCopy } from '@/lib/seo';
import { BONSAI_TESTNET_NAME, isBonsaiTestnet, isPrivateDevnet } from '@/lib/network';
import type { Metadata } from 'next';

export const revalidate = 30;

// A private devnet (such as pqnet) names itself instead of the public testnet.
const devnetLabel = isPrivateDevnet() ? process.env.NEXT_PUBLIC_NETWORK_LABEL!.trim().replace(/\bDEVNET\b/, 'Devnet') : null;
const bonsaiTestnet = isBonsaiTestnet();
const homeMetadata = buildPageMetadata({
  ...getSiteCopy(),
  ...(devnetLabel ? {
    title: `Zcash ${devnetLabel} Explorer`,
    description: `Blocks, transactions and post-quantum (Bonsai) coins on the Zcash ${devnetLabel}, a private test network.`,
  } : bonsaiTestnet ? {
    title: `Zcash ${BONSAI_TESTNET_NAME} Explorer`,
    description: `Blocks, transactions and post-quantum (Bonsai) coins on the Zcash ${BONSAI_TESTNET_NAME}, a fork of Zcash Testnet with NU8 active. Its coins have no value.`,
  } : {}),
  path: '/',
  indexOnTestnet: true,
});

export const metadata: Metadata = {
  ...homeMetadata,
  alternates: {
    ...homeMetadata.alternates,
    types: { ...homeMetadata.alternates?.types, 'application/rss+xml': `${getBaseUrl()}/newsletter/rss` },
  },
};

interface Block {
  height: number;
  hash: string;
  timestamp: number;
  transactions: number;
  size: number;
  finality?: string | null;
}

interface ShieldedTx {
  txid: string;
  blockHeight: number;
  blockTime: number;
  hasSapling: boolean;
  hasOrchard: boolean;
  hasIronwood: boolean;
  saplingSpendCount: number;
  saplingOutputCount: number;
  orchardActions: number;
  ironwoodActions: number;
  vinCount: number;
  voutCount: number;
  valueBalanceSapling: number;
  valueBalanceOrchard: number;
  valueBalanceIronwood: number;
  type: 'fully-shielded' | 'partial';
}

const API_URL = getApiUrl();

function upstreamError(context: string, status: number): Error {
  return new Error(`${context} returned HTTP ${status}`);
}

async function getRecentBlocks(): Promise<Block[]> {
  try {
    const response = await fetchWithDeadline(`${API_URL}/v1/blocks?limit=5`, {
      next: { revalidate: 30, tags: ['chain-tip'] },
    });

    if (!response.ok) throw upstreamError('Recent blocks', response.status);

    const data = await readApiData(response);
    if (!Array.isArray(data)) throw new Error('Recent blocks payload is malformed');
    return data.map((b: any) => ({
      height: parseInt(b.height),
      hash: b.hash,
      timestamp: parseInt(b.timestamp),
      transactions: parseInt(b.transaction_count),
      size: parseInt(b.size),
      finality: typeof b.finality_status === 'string' ? b.finality_status : null,
    }));
  } catch (error) {
    console.error('Error fetching blocks:', error);
    return retainLastGoodOrBuildFallback([], error, 'homepage recent blocks');
  }
}

async function getRecentShieldedTxs(): Promise<ShieldedTx[]> {
  try {
    const response = await fetchWithDeadline(`${API_URL}/v1/transactions/shielded-summary?limit=5`, {
      next: { revalidate: 30, tags: ['chain-tip'] },
    });

    if (!response.ok) throw upstreamError('Recent shielded transactions', response.status);

    const data = await readApiData(response);
    if (!Array.isArray(data.transactions)) {
      throw new Error('Recent shielded transactions payload is malformed');
    }
    return data.transactions;
  } catch (error) {
    console.error('Error fetching shielded txs:', error);
    return retainLastGoodOrBuildFallback([], error, 'homepage recent shielded transactions');
  }
}

const crosslinkMode = isCrosslink;
const homeAbout = getHomeAbout(getNetwork());
// The testnet FAQ describes public Testnet, not a devnet or the Bonsai Testnet.
const shownAbout = isPrivateDevnet() || bonsaiTestnet ? null : homeAbout;

// Server snapshots only feed the slot whose default uses them; the
// post-quantum defaults (Bonsai Testnet) load client-side.
// Crosslink renders no home feed cards, so it skips that snapshot.
const shieldedDefault = !crosslinkMode && (HOME_FEED_DEFAULTS.left === 'shielded' || HOME_FEED_DEFAULTS.right === 'shielded');

export default async function Home() {
  const [initialBlocks, initialShieldedTxs] = await Promise.all([
    getRecentBlocks(),
    shieldedDefault ? getRecentShieldedTxs() : Promise.resolve(undefined),
  ]);

  return (
    <HomeBlocksProvider initialBlocks={initialBlocks}>
    <div className="home-page">
      {/* Full-bleed hero band. The band, not the container, owns the hero's
          vertical rhythm, and it deliberately has no border of its own, so it
          does not add a fourth chrome edge under the nav. No `overflow: hidden` here: the search suggestions
          dropdown is absolutely positioned inside and must escape the band. */}
      <section className="home-hero-band">
        {/* z-index so the search dropdown sits above the widgets below. */}
        <div className="home-hero relative z-30 max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="home-introduction">
            <h1 className="text-primary">
              {crosslinkMode
                ? 'The Zcash Crosslink Explorer'
                : devnetLabel
                  ? `The Zcash ${devnetLabel} Explorer (TAZ)`
                : bonsaiTestnet
                  ? `The Zcash ${BONSAI_TESTNET_NAME} Explorer`
                : isTestnet
                  ? 'The Zcash Testnet Explorer (TAZ)'
                  : 'The Zcash Explorer'}
            </h1>
            <p className="home-hero-intro text-secondary">
              {crosslinkMode
                ? 'Explore the Zcash Crosslink hybrid PoW/PoS feature net. Track blocks, finality certificates, finalizers and staking periods in real time.'
                : devnetLabel
                  ? 'Search blocks, transactions and post-quantum (Bonsai) coins on a private Zcash test network. Its data resets whenever the network does.'
                : bonsaiTestnet
                  ? 'Search blocks, transactions and post-quantum (Bonsai) coins on the Zcash Bonsai Testnet: Zcash Testnet’s history, with NU8 post-quantum payments active. Its TAZ have no value.'
                : isTestnet
                  ? 'Search TAZ blocks, transactions, and addresses on the Zcash testnet. Monitor pending transactions and network activity before using mainnet.'
                  : 'Explore Zcash with ZecBlock, an open-source Zcash explorer. Search blocks, transactions and addresses, and understand shielded pools.'}
            </p>
          </div>

          {/* Input contents stay left-aligned inside the centred column. */}
          <div className="home-command">
            <SearchBar />
          </div>
        </div>
      </section>

      <div className="home-body max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pb-8 sm:pb-10 lg:pb-12">
      {crosslinkMode ? (
        <>
          {/* Consensus first: PoW vs finalized tip, gap, roster and stake, then the staking period. */}
          <section aria-label="Crosslink consensus" className="relative z-10 space-y-3">
            <CrosslinkStats />
            <StakingDayBanner compact />
            <div className="flex flex-wrap justify-end gap-x-5 gap-y-1">
              <Link href="/learn/crosslink" className="text-xs font-mono text-muted hover:text-primary transition-colors">
                Learn Crosslink →
              </Link>
              <a
                href={CROSSLINK_LATEST_RELEASE_URL}
                target="_blank"
                rel="noopener noreferrer"
                className="text-xs font-mono text-muted hover:text-primary transition-colors"
              >
                Get the latest node release →
              </a>
            </div>
          </section>

          <RelativeTimeProvider initialNow={Date.now()}>
            <div className="home-feeds home-table-section grid grid-cols-1 lg:grid-cols-2 gap-8 mt-10 sm:mt-12">
              <div className="min-w-0">
                <SectionHeader label="RECENT_BLOCKS" icon={<BlockSectionIcon />} size="lg" />
                <CrosslinkRecentBlocks
                  footer={
                    <Link href="/blocks" className="text-xs sm:text-sm font-mono text-muted hover:text-primary transition-colors">
                      View all
                    </Link>
                  }
                />
              </div>
              <div className="min-w-0">
                <SectionHeader label="RECENT_TFCS" icon={<NetworkSectionIcon />} size="lg" />
                <RecentTfcs
                  footer={
                    <Link href="/chain" className="text-xs sm:text-sm font-mono text-muted hover:text-primary transition-colors">
                      Open chain view
                    </Link>
                  }
                />
              </div>
            </div>
          </RelativeTimeProvider>

          <div className="home-table-section mt-10 sm:mt-12 lg:mt-16">
            <SectionHeader label="VOTING_FINALIZERS" size="lg" />
            <FinalizerRosterPreview
              footer={
                <Link href="/validators" className="text-xs sm:text-sm font-mono text-muted hover:text-primary transition-colors">
                  All finalizers and candidates
                </Link>
              }
            />
          </div>
        </>
      ) : (
        <RelativeTimeProvider initialNow={Date.now()}>
          <div className="home-feeds home-table-section grid grid-cols-1 lg:grid-cols-2 gap-8">
            <HomeFeedCard
              storageKey={HOME_FEED_STORAGE_KEYS.left}
              defaultType={HOME_FEED_DEFAULTS.left}
              initialShieldedTxs={HOME_FEED_DEFAULTS.left === 'shielded' ? initialShieldedTxs : undefined}
            />
            <HomeFeedCard
              storageKey={HOME_FEED_STORAGE_KEYS.right}
              defaultType={HOME_FEED_DEFAULTS.right}
              initialShieldedTxs={HOME_FEED_DEFAULTS.right === 'shielded' ? initialShieldedTxs : undefined}
            />
          </div>
        </RelativeTimeProvider>
      )}

      {/* Network Pulse — floating widget */}
      {!crosslinkMode && <PulseWidget />}

      {/* Pending Mempool — fixed, not customizable: always the baseline
          "what's about to confirm" view regardless of what the two cards
          above are set to. */}
      <div className="home-mempool home-table-section mt-10 sm:mt-12 lg:mt-16">
        <SectionHeader label="MEMPOOL" icon={<MempoolSectionIcon />} live size="lg" />
        <RecentMempool
          footer={
            <Link href="/mempool" className="text-xs sm:text-sm font-mono text-muted hover:text-primary transition-colors">
              View all
            </Link>
          }
        />
      </div>
      {homeAbout && shownAbout && <HomeAbout about={homeAbout} />}
      </div>
    </div>
    </HomeBlocksProvider>
  );
}
