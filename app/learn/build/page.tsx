import Image from 'next/image';
import { PageHeader } from '@/components/ui/SectionHeader';
import { PageSectionNav } from '@/components/PageSectionNav';
import { buildPageMetadata, getBaseUrl, getNetwork } from '@/lib/seo';
import { deployments, devTools, indexers, LEARN_CHECKED_ON, libraries, nodes, research, walletServers } from '@/lib/learn-resources';
import styles from '../learn.module.css';
import { Arrow, Destination, ResourceList, SectionTitle } from '../ui';

export const metadata = buildPageMetadata({
  title: 'Build on Zcash: Nodes, Indexers, SDKs & Tools | ZecBlock',
  description: 'Developer guide to Zcash: run a local test chain, get testnet ZEC, choose a full node, indexer or wallet server, and find libraries, tools and research.',
  path: '/learn/build', networks: ['mainnet'], index: true,
});

const sections = [
  { id: 'start', label: 'Start locally' },
  { id: 'infrastructure', label: 'Run infrastructure' },
  { id: 'apps', label: 'Build wallets & apps' },
  { id: 'research', label: 'Research' },
];

export default function LearnBuildPage() {
  const base = getBaseUrl();
  const schema = {
    '@context': 'https://schema.org', '@type': 'TechArticle', '@id': `${base}/learn/build#article`,
    url: `${base}/learn/build`, headline: 'Build on Zcash', description: metadata.description, dateModified: LEARN_CHECKED_ON,
    isPartOf: { '@id': `${base}/#website` }, publisher: { '@id': 'https://zecblock.com/#organization' },
  };
  return <div className={`max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 sm:py-12 ${styles.page}`}>
    <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(schema).replace(/</g, '\\u003c') }} />
    <PageHeader eyebrow="BUILD_ON_ZCASH" title="Build on Zcash" subtitle="From a test chain on your laptop to your own node, wallet or app. New to Zcash? Start with the basics first." actions={<Destination href="/learn" className="btn btn-sm btn-secondary">Learn Zcash <Arrow /></Destination>} />
    <PageSectionNav sections={sections} ariaLabel="Build on Zcash sections" className={`${styles.heroNav} ${styles.pageNav}`} />

    <section id="start" className={styles.section}>
      <SectionTitle number="01" title="Start locally" description="Test without real money, then find people to build with." />
      <ol className={styles.buildSteps} aria-label="Start building on Zcash">
        <li>
          <span className={styles.meta}>Run a test chain</span>
          <h3 className={styles.buildIdentity}><Image src="/brands/zakura.svg" alt="" width={32} height={32} className={styles.projectLogo} /><span>Thus Spoke Zakura</span></h3>
          <p>A private Zcash chain on your machine, with wallets, funding and block controls.</p>
          <Destination href="https://github.com/zcashlabs/thus-spoke-zakura" className={styles.textLink}>Start locally <Arrow external /></Destination>
        </li>
        <li>
          <span className={styles.meta}>Write your first app</span>
          <h3 className={styles.buildIdentity}><Image src="/brands/zcash-labs.png" alt="" width={32} height={32} className={styles.projectLogo} /><span>zcash.js</span></h3>
          <p>An experimental TypeScript SDK for chain queries and local wallets.</p>
          <Destination href="https://github.com/zcashlabs/zcashjs" className={styles.textLink}>Explore the SDK <Arrow external /></Destination>
        </li>
        <li>
          <span className={styles.meta}>Get testnet ZEC</span>
          <h3 className={styles.buildIdentity}><Image src="/brands/zcash.png" alt="" width={32} height={32} className={styles.projectLogo} /><span>Free TAZ</span></h3>
          <p>Ask Valar Group’s faucet for up to 0.125 TAZ a day, or mine it in your browser.</p>
          <div className={styles.buildLinks}>
            <Destination href="https://faucet.testnet.valargroup.dev/" className={styles.textLink}>Faucet <Arrow external /></Destination>
            <Destination href="https://pool.tazminer.com/" className={styles.textLink}>Browser mining <Arrow external /></Destination>
            <Destination href="https://testnet.zecblock.com/" className={styles.textLink}>Testnet explorer <Arrow external /></Destination>
          </div>
        </li>
        <li>
          <span className={styles.meta}>Find people</span>
          <h3 className={styles.buildIdentity}><Image src="/brands/zypherpunk.jpg" alt="" width={32} height={32} className={styles.projectLogo} /><span>Zypherpunk</span></h3>
          <p>Build and learn with the Zcash Labs developer community.</p>
          <Destination href="https://x.com/zypherpunks/status/2110032705119232296" className={styles.textLink}>Explore Zypherpunk <Arrow external /></Destination>
        </li>
      </ol>
      <p className={styles.testnetNote}>TAZ is testnet ZEC and has no monetary value. Use your wallet’s testnet address.</p>
    </section>

    <section id="infrastructure" className={styles.section}>
      <SectionTitle number="02" title="Run infrastructure" description="A full node checks the chain. An indexer serves wallets and apps. A wallet server holds keys and makes payments." />
      <div className={styles.twoColumns}>
        <div className={styles.stack}>
          <div className={styles.directory}><h3>Full nodes</h3><ResourceList items={nodes} /></div>
          <div className={styles.directory}><h3>Ready-made setups</h3><ResourceList items={deployments} /></div>
        </div>
        <div className={styles.stack}>
          <div className={styles.directory}><h3>Indexers &amp; light-wallet servers</h3><ResourceList items={indexers} /></div>
          <div className={styles.directory}><h3>Wallet servers</h3><ResourceList items={walletServers} /></div>
        </div>
      </div>
      <div className={styles.sectionNote}><p>Still on zcashd? It has reached end of life. Zakura and Zebra are maintained full nodes.</p>{getNetwork() === 'mainnet' && <Destination href="/network/wallet-servers" className={styles.textLink}>Check public wallet servers <Arrow /></Destination>}</div>
    </section>

    <section id="apps" className={styles.section}>
      <SectionTitle number="03" title="Build wallets & apps" description="Libraries, tools and data for your own product." />
      <div className={styles.twoColumns}>
        <div className={styles.directory}><h3>Libraries</h3><ResourceList items={libraries} /></div>
        <div className={styles.directory}><h3>Tools &amp; references</h3><ResourceList items={devTools} /></div>
      </div>
      <div className={styles.sectionNote}><p>Need chain data? The ZecBlock API is free and needs no key.</p><div className={styles.inlineLinks}><Destination href="/docs" className={styles.textLink}>API docs <Arrow /></Destination><Destination href="/docs/mcp" className={styles.textLink}>MCP server for AI assistants <Arrow /></Destination></div></div>
    </section>

    <section id="research" className={styles.section}>
      <SectionTitle number="04" title="Research" description="Work on finality, scaling, network privacy and post-quantum security. Read each project’s status before you rely on it." />
      <div className={styles.teamGrid}><ResourceList items={research} /></div>
      <p className={`${styles.checked} mt-6`}>Projects checked on <time dateTime={LEARN_CHECKED_ON}>December 23, 2026</time>. A listing is not an endorsement or a security review.</p>
    </section>
  </div>;
}
