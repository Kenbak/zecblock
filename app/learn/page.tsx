import Link from 'next/link';
import Image from 'next/image';
import { PageHeader } from '@/components/ui/SectionHeader';
import { PageSectionNav } from '@/components/PageSectionNav';
import { getBaseUrl, getNetwork } from '@/lib/seo';
import { community, moreWallets, teams, quantumIntro, quantumNote, quantumStates } from '@/lib/learn-resources';
import { MarketSectionIcon, NetworkSectionIcon, NewsletterSectionIcon, ServerSectionIcon } from '@/components/icons/home-section';
import styles from './learn.module.css';
import { PrivacyTerminal } from './PrivacyTerminal';
import { Arrow, Destination, ResourceList, SectionTitle, SectionTransition } from './ui';

const sections = [
  { id: 'start', label: 'Start here' },
  { id: 'wallets', label: 'Wallets' },
  { id: 'get-zec', label: 'Get ZEC' },
  { id: 'privacy', label: 'Privacy basics' },
  { id: 'build', label: 'Build' },
  { id: 'reading', label: 'Further reading' },
  { id: 'resources', label: 'Ecosystem' },
];

function Shield() {
  return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" width="24" height="24" aria-hidden="true"><path d="M12 3 4 6v6c0 5 8 9 8 9s8-4 8-9V6l-8-3Z" /><path d="m8 12 3 3 5-6" /></svg>;
}

export default function LearnPage() {
  const base = getBaseUrl();
  const schema = {
    '@context': 'https://schema.org', '@type': 'WebPage', '@id': `${base}/learn#webpage`,
    url: `${base}/learn`, name: 'Learn Zcash: wallets, privacy and resources',
    description: 'Understand shielded Zcash, choose a wallet, get ZEC and explore tools for building on the network.',
    isPartOf: { '@id': `${base}/#website` }, publisher: { '@id': 'https://zecblock.com/#organization' },
    about: { '@type': 'Thing', name: 'Zcash' },
  };
  return <div className={`max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 sm:py-12 ${styles.page}`}>
    <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(schema).replace(/</g, '\\u003c') }} />
    <section id="start" className={styles.section}>
      <div className={styles.introGrid}>
        <div className={styles.intro}>
          <PageHeader eyebrow="LEARN_ZCASH" title="Learn Zcash" subtitle="Private payments. Public verification. Explore Zcash, choose a wallet and connect with the people building it." className={styles.heroHeader} />
          <p>Shielded Zcash payments keep the sender, recipient and amount private on the public blockchain. Zero-knowledge proofs let the network verify payments without publishing those details. See what stays public in the <Link href="/" className={styles.textLink}>Zcash explorer</Link>.</p>
          <div className={styles.heroActions}>
            <Destination href="/learn/build" className={`${styles.button} ${styles.primaryButton}`}>Build on Zcash <Arrow /></Destination>
            <Destination href="https://forum.zcashcommunity.com/" className={styles.button}>Join the forum <Arrow external /></Destination>
            <Destination href="https://discord.gg/zcash" className={styles.button}>Join Discord <Arrow external /></Destination>
          </div>
        </div>
        <PrivacyTerminal />
      </div>
      <PageSectionNav sections={sections} ariaLabel="Learn Zcash sections" className={styles.heroNav} />
      <ol className={styles.steps} aria-label="Get started with Zcash">
        <li><a href="#wallets"><span className={styles.stepIndex}>01</span><span><strong>Choose a wallet</strong><span>Keep your keys. Receive shielded ZEC.</span></span><Arrow /></a></li>
        <li><a href="#get-zec"><span className={styles.stepIndex}>02</span><span><strong>Get some ZEC</strong><span>Receive a payment or swap crypto.</span></span><Arrow /></a></li>
        <li><a href="#privacy"><span className={styles.stepIndex}>03</span><span><strong>Make a private payment</strong><span>Use a shielded balance and recipient.</span></span><Arrow /></a></li>
      </ol>
    </section>

    <section id="wallets" className={styles.section}>
      <SectionTitle number="01" title="Your wallet comes first" description="Two featured ways to hold your own keys and use shielded Zcash." />
      <div className={styles.twoColumns}>
        <article className={styles.wallet}>
          <div className={styles.walletHeading}><h3 className={styles.walletIdentity}><Image src="/brands/zodl.png" alt="" width={40} height={40} className={styles.walletLogo} />Zodl</h3><span className={styles.meta}>iOS · Android</span></div>
          <p>A mobile Zcash wallet from ZODL, formerly called Zashi. Receive payments, shield a transparent balance and send encrypted notes.</p>
          <div className={styles.features}><span>Self-custody</span><span>Shielded payments</span><span>In-wallet swaps</span></div>
          <Destination href="https://zodl.com/download/" className={styles.button}>Get Zodl <Arrow external /></Destination>
        </article>
        <article className={styles.wallet}>
          <div className={styles.walletHeading}><h3 className={styles.walletIdentity}><Image src="/brands/vizor.png" alt="" width={40} height={40} className={styles.walletLogo} />Vizor</h3><span className={styles.meta}>Mobile · Desktop</span></div>
          <p>A Zcash wallet from the team behind Keplr. Manage shielded payments, contacts and multiple accounts across mobile and desktop.</p>
          <div className={styles.features}><span>Self-custody</span><span>Shielded payments</span><span>In-wallet swaps</span></div>
          <Destination href="https://vizor.cash/" className={styles.button}>Get Vizor <Arrow external /></Destination>
        </article>
      </div>
      <div className={styles.moreWallets}><h3>More wallets with shielded ZEC</h3><ResourceList items={moreWallets} /></div>
      <div className={styles.sectionNote}><p>Back up your recovery phrase offline. It controls your funds; ZecBlock never needs it.</p></div>
      <SectionTransition href="#get-zec" label="Get ZEC" />
    </section>

    <section id="get-zec" className={styles.section}>
      <SectionTitle number="02" title="Get ZEC into your wallet" description="Start with your wallet’s receive address, then choose how to fund it." />
      <div className={styles.funding}>
        <div className={styles.fundingMain}>
          <span className={styles.eyebrow}>Receive or withdraw</span>
          <h3>Send ZEC to your wallet</h3>
          <p>Receive a payment, or withdraw from an exchange or service that supports Zcash.</p>
          <ol><li>Copy the receive address from your wallet.</li><li>Check the service supports its address type and the correct network.</li><li>If it arrives as transparent ZEC, shield it in your wallet before making a private payment.</li></ol>
          <p className={styles.small}>Review fees and the final receive amount before confirming.</p>
        </div>
        <div className={styles.fundingAside}>
          <span className={styles.eyebrow}>Swap from another chain</span>
          <h3>CipherSwap</h3>
          <p>Swap crypto from another chain into ZEC, powered by NEAR Intents. Zodl and Vizor also have swaps built in.</p>
          <Destination href="https://cipherswap.app/" className={`${styles.button} ${styles.primaryButton}`}>Open CipherSwap <Arrow external /></Destination>
          <p className={styles.small}>CipherSwap is made by Atmosphere Labs, the team behind ZecBlock. The source-chain payment can remain public: receiving ZEC does not make the whole swap private.</p>
        </div>
      </div>
      <SectionTransition href="#privacy" label="Privacy basics" />
    </section>

    <section id="privacy" className={styles.section}>
      <SectionTitle number="03" title="Understand what stays private" description="The essentials first. Open a topic when you want the detail." />
      <div className={styles.twoColumns}>
        <figure className={styles.comparison}>
          <div className={styles.comparisonHeading}><span>On the public blockchain</span><Shield /></div>
          <table className={styles.comparisonTable}><caption className="sr-only">Visibility of transparent and fully shielded payment details</caption><thead><tr><th scope="col">Payment details</th><th scope="col">Transparent</th><th scope="col" className={styles.gold}>Fully shielded</th></tr></thead><tbody>
          {['Addresses', 'Amount'].map(label => <tr key={label}><th scope="row">{label}</th><td>Visible</td><td className={styles.gold}>Private</td></tr>)}
          <tr><th scope="row">Validity</th><td>Verified</td><td>Verified</td></tr></tbody></table>
          <figcaption>Shielding and deshielding expose public boundary amounts. Transaction existence, fees and some metadata remain visible.</figcaption>
          <span className={styles.watermark}>zecblock.com</span>
        </figure>
        <div className={styles.details}>
          <details><summary>How does ZEC move between public and private?</summary>        <div>

          <div className={styles.flow}><span>Transparent</span><span aria-hidden="true">→</span><strong>Shielded</strong><span className={styles.flowLabel}>Shielding</span></div>
          <div className={styles.flow}><strong>Shielded</strong><span aria-hidden="true">→</span><strong>Shielded</strong><span className={styles.flowLabel}>Private payment</span></div>
          <div className={styles.flow}><strong>Shielded</strong><span aria-hidden="true">→</span><span>Transparent</span><span className={styles.flowLabel}>Deshielding</span></div>
          <p>Entering or leaving a pool exposes the public side of the transaction. Transfers inside a shielded pool are not a visible address-to-address trail.</p>
          <Link href="/pools" className={styles.textLink}>Explore shielded pools <Arrow /></Link>

        </div></details>
          <details><summary>Which address should I use?</summary><div><p>Use the receive address your wallet recommends. A Unified Address can bundle multiple receiver types; the sender’s wallet chooses a compatible receiver. The prefix alone does not guarantee a fully shielded payment.</p><dl className={styles.addressTypes}><div><dt>Unified</dt><dd><code>u1</code> mainnet · <code>utest1</code> testnet</dd></div><div><dt>Sapling</dt><dd><code>zs</code> mainnet · <code>ztestsapling</code> testnet</dd></div><div><dt>Transparent</dt><dd><code>t1 / t3</code> mainnet · <code>tm / t2</code> testnet</dd></div><div><dt>Exchange-only transparent (TEX)</dt><dd><code>tex1</code> mainnet · <code>textest1</code> testnet</dd></div><div><dt>Post-quantum transparent</dt><dd><code>tu1</code> mainnet · <code>tutest1</code> testnet</dd></div></dl><p>These are prefixes, not payment addresses. Confirm shielded delivery in your wallet before sending.</p><Link href="/quantum" className={styles.textLink}>Post-quantum addresses on Zcash <Arrow /></Link></div></details>
          <details><summary>Offline signing and multisig: are they private?</summary><div><p>Not on their own. Offline signing describes where the key is used. Multisig describes how many approvals a spend needs. Both are security features, not privacy features.</p><p>A transparent ZEC payment still exposes its addresses and amount, however it was signed or approved. Privacy comes from sending between shielded addresses.</p></div></details>
          <details><summary>What are the different shielded pools?</summary><div><p>Sprout, Sapling, Orchard and Ironwood are generations of Zcash’s shielded value pools. They hold the same currency, ZEC, with different protocol capabilities and wallet support. Ironwood is the newest and the only one open to new deposits. ZEC can still leave Sapling and Orchard; Sprout is frozen.</p><p>Balances and movements at pool boundaries are public aggregates. They do not expose individual shielded balances.</p>{getNetwork() !== 'crosslink-testnet' && <Link href="/ironwood" className={styles.textLink}>Explore Ironwood <Arrow /></Link>}</div></details>
          <details><summary>What can an explorer actually see?</summary><div><p>Transparent addresses have public balances and activity. Shielded addresses do not have a publicly queryable balance or transaction history.</p><p>Similar amounts and timing around pool boundaries can suggest a possible link, but cannot prove a transfer or common ownership.</p><Link href="/privacy-risks" className={styles.textLink}>Understand public privacy signals <Arrow /></Link></div></details>
          <details><summary>Encrypted memos and viewing keys</summary><div><p>Shielded payments can include encrypted memos. A compatible viewing key can disclose the activity it covers without granting spending authority. Treat it as sensitive financial information.</p><p>You do not need to share a key to use an explorer. If you choose to inspect your own encrypted transaction, use the dedicated tool and read its key-handling explanation.</p><Link href="/decrypt" className={styles.textLink}>Open memo decryption <Arrow /></Link></div></details>
          <details><summary>Does shielding hide my internet connection?</summary><div><p>On-chain privacy and network privacy are separate. Wallet servers and other network services may see connection metadata such as an IP address.</p><p>Tools such as Tor or Nym can address parts of that exposure, depending on how your wallet connects.</p><div className={styles.inlineLinks}><Destination href="https://www.torproject.org/" className={styles.textLink}>Tor <Arrow external /></Destination><Destination href="https://nym.com/" className={styles.textLink}>Nym <Arrow external /></Destination></div></div></details>
        </div>
      </div>
      <div id="post-quantum" className={styles.quantum}>
        <h3>What about quantum computers?</h3>
        <p>{quantumIntro}</p>
        <ul>{quantumStates.map(item => <li key={item.name}>
          <span className={styles.quantumHead}><code>{item.prefix}</code><span className={styles.status} data-live={item.status === 'Live' || undefined}>{item.status}</span></span>
          <strong>{item.name}</strong><p>{item.text}</p>
        </li>)}</ul>
        <div className={styles.quantumFoot}><p>{quantumNote}</p><div className={styles.inlineLinks}><Link href="/quantum" className={styles.textLink}>Follow the upgrade <Arrow /></Link><Link href="/quantum#bonsai-wallets" className={styles.textLink}>Wallets with Bonsai <Arrow /></Link></div></div>
      </div>
      <SectionTransition href="#build" label="Build on Zcash" />
    </section>

    <section id="build" className={styles.section}>
      <SectionTitle number="04" title="Build on Zcash" description="Tools for developers and people who run their own servers." />
      <div className={styles.buildTeaser}>
        <ul>
          <li><strong>Start locally</strong><span>A private test chain, an SDK and free testnet ZEC.</span></li>
          <li><strong>Run infrastructure</strong><span>Full nodes, indexers and wallet servers.</span></li>
          <li><strong>Build wallets and apps</strong><span>Libraries, tools and the protocol specification.</span></li>
          <li><strong>Follow the research</strong><span>Finality, scaling, network privacy and post-quantum work.</span></li>
        </ul>
        <div className={styles.inlineLinks}>
          <Destination href="/learn/build" className={`${styles.button} ${styles.primaryButton}`}>Open the builder guide <Arrow /></Destination>
          <Destination href="/docs" className={styles.button}>API docs <Arrow /></Destination>
        </div>
      </div>
      <SectionTransition href="#reading" label="Further reading" />
    </section>

    <section id="reading" className={styles.section}>
      <SectionTitle number="05" title="Go beyond the basics" description="Longer reads on the technology, the ideas and the case for private money." />
      <div className={styles.readingGrid}>
        <article className={styles.readingCard}>
          <span className={styles.eyebrow}>Guide · Maxime Desalle</span>
          <h3>Mastering Zcash</h3>
          <p>An extended introduction to Zcash, its privacy technology and the ideas behind it. A place to settle in and go deeper.</p>
          <Destination href="https://maxdesalle.com/mastering-zcash/" className={styles.textLink}>Read Mastering Zcash <Arrow external /></Destination>
        </article>
        <article className={styles.readingCard}>
          <span className={styles.eyebrow}>Investment thesis · Frank Braun</span>
          <h3>The case for Zcash</h3>
          <p>Frank Braun’s personal investment thesis, exploring financial privacy and Zcash’s potential. Read it as the author’s perspective, with figures in their original date context.</p>
          <Destination href="https://frankbraun.org/zecbag/" className={styles.textLink}>Read Frank Braun’s thesis <Arrow external /></Destination>
        </article>
        <article className={styles.readingCard}>
          <span className={styles.eyebrow}>Investor guide · ZEC Desk</span>
          <h3>Zcash for investors</h3>
          <p>An independently run, open-source site on the investment case for Zcash: the thesis, the critiques, the history, live data and the post-quantum roadmap. It cites and dates its sources.</p>
          <Destination href="https://zecdesk.com/" className={styles.textLink}>Visit ZEC Desk <Arrow external /></Destination>
        </article>
      </div>
      <SectionTransition href="#resources" label="Explore the ecosystem" />
    </section>

    <section id="resources" className={styles.section}>
      <SectionTitle number="06" title="People and projects moving Zcash forward" description="People, projects and references to help you go further." />
      <div className={styles.teamGrid}><h3>Teams building Zcash</h3><ResourceList items={teams} /></div>
      <div className={styles.communityGrid}><h3>Community &amp; ecosystem</h3><ResourceList items={community} /></div>
      <div className={styles.related}>
        <h3>Explore on ZecBlock</h3>
        <ResourceList items={[
          { name: 'Network nodes', description: 'Peers and the software they run.', href: '/network/nodes', icon: <NetworkSectionIcon /> },
          ...(getNetwork() === 'mainnet' ? [{ name: 'Wallet servers', description: 'Public servers that light wallets use.', href: '/network/wallet-servers', icon: <ServerSectionIcon /> }] : []),
          { name: 'Charts', description: 'Zcash network data over time.', href: '/charts', icon: <MarketSectionIcon /> },
          { name: 'Weekly newsletter', description: 'The week in Zcash.', href: '/newsletter', icon: <NewsletterSectionIcon /> },
        ]} />
      </div>
    </section>
  </div>;
}
