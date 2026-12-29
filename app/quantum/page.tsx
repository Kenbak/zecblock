import Link from 'next/link';
import Image from 'next/image';
import { Badge } from '@/components/ui/Badge';
import { PageAbout } from '@/components/HomeAbout';
import { CURRENCY, isMainnet, isTestnet } from '@/lib/config';
import { BONSAI_TESTNET_NAME, isBonsaiTestnet, tryPostQuantumHref } from '@/lib/network';
import { getApiUrl } from '@/lib/api-config';
import { readApiData } from '@/lib/api-client';
import { fetchWithDeadline, getServerRenderFetchTimeoutMs } from '@/lib/server-fetch';
import { buildPageMetadata, getBaseUrl } from '@/lib/seo';
import { BalancesNote, Fact, QuantumHero, QuantumPanels, type QuantumInitial } from './QuantumLive';
import { ExposedHolders } from './ExposedHolders';
import { ExposureBreakdown } from './ExposureBreakdown';
import { BONSAI_WALLETS_CHECKED } from '@/lib/bonsai-wallets';
import { getBonsaiWallets } from '@/lib/bonsai-wallets-server';
import { BonsaiStatusBadge } from './Nu8Countdown';
import { ChapterHeader, PostQuantumChapters, QuantumSectionNav } from './QuantumChapters';
import { BONSAI, PUBLIC_TESTNET_NU8_HEIGHT, IRONWOOD_PQ, bonsaiPhase, buildQuantumReadiness } from '@/lib/quantum-readiness';
import { getUpgradeStats } from '@/lib/network-upgrades-server';

/** Only builds that run a post-quantum faucet have a try page. */
const tryHref = tryPostQuantumHref();

export const revalidate = 300;

const TITLE = 'Zcash Quantum Readiness: Post-Quantum Progress | ZecBlock';
const DESCRIPTION = 'Track Zcash’s post-quantum progress: recoverable ZEC in Ironwood, Bonsai hash-based signatures for transparent ZEC, and Hinoki, the post-quantum proofs planned for Ironwood in NU9.';

export function generateMetadata() {
  return buildPageMetadata({ title: TITLE, description: DESCRIPTION, path: '/quantum', index: true, networks: ['mainnet', 'testnet'] });
}

/**
 * The key summary is recomputed for each chain tip and takes a few seconds when
 * cold, so it gets a longer deadline and a second attempt: the first one warms
 * the API cache. This page is regenerated in the background (ISR), so the wait
 * is not in a visitor's request path.
 */
const KEY_SUMMARY_ATTEMPTS = 2;
const KEY_SUMMARY_TIMEOUT_MS = 4_000;

async function fetchData(path: string, attempts = 1, minTimeoutMs = 0): Promise<unknown> {
  const timeoutMs = Math.max(getServerRenderFetchTimeoutMs(), minTimeoutMs);
  for (let attempt = 0; attempt < attempts; attempt++) {
    try {
      const res = await fetchWithDeadline(`${getApiUrl()}${path}`, { next: { revalidate: 300 } }, timeoutMs);
      if (res.ok) return await readApiData(res);
    } catch {
      // Try again, then fall back to the unavailable state.
    }
  }
  return null;
}

// A private devnet (pqnet) names itself, e.g. "PQ DEVNET" → "PQ devnet".
const devnetLabel = process.env.NEXT_PUBLIC_NETWORK_LABEL?.trim();
const networkName = isMainnet ? 'Mainnet'
  : isBonsaiTestnet() ? BONSAI_TESTNET_NAME
  : devnetLabel ? devnetLabel.replace(/\bDEVNET\b/, 'devnet') : 'Testnet';
/** Mid-sentence form: "mainnet", "testnet", or the devnet's own name. */
const networkNameInline = devnetLabel && !isMainnet ? networkName : networkName.toLowerCase();
const ironwood = 'rgb(var(--color-ironwood-rgb))';
const gold = 'rgb(var(--color-gold-rgb))';

export default async function QuantumPage() {
  // Mainnet and testnet both render live data; NU8 post-quantum coins arrive
  // on testnet first. Testnet stays noindex (see generateMetadata) and is
  // left out of the sitemap, per the testnet SEO policy.
  if (!isMainnet && !isTestnet) {
    return (
      <div className="min-h-screen py-8 sm:py-12 px-4">
        <div className="max-w-3xl mx-auto card text-center py-12">
          <h1 className="type-page font-sans text-primary mb-4">Quantum Readiness Available on Mainnet and Testnet</h1>
          <p className="text-muted mb-6">Post-quantum progress is tracked for Zcash mainnet and testnet funds.</p>
          <a href="https://zecblock.com/quantum" className="btn btn-md btn-primary">View on Mainnet</a>
        </div>
      </div>
    );
  }

  const [pools, exposed, upgradeStats, bonsaiWallets] = await Promise.all([
    fetchData('/v1/shielded-pools/overview'),
    fetchData('/v1/transparent/exposed/summary', KEY_SUMMARY_ATTEMPTS, KEY_SUMMARY_TIMEOUT_MS),
    getUpgradeStats(),
    getBonsaiWallets(),
  ]);
  // Bonsai is live where NU8 is active on the serving node (public testnet
  // since block 4,726,000), and always on the Bonsai Testnet.
  const nu8Height = upgradeStats?.mining.schedule.nu8Height ?? null;
  const phase = bonsaiPhase({ nu8Height, height: upgradeStats?.blockchain.height ?? null, bonsaiTestnet: isBonsaiTestnet() });
  const testnetNu8 = `#${PUBLIC_TESTNET_NU8_HEIGHT.toLocaleString('en-US')}`;
  const data = buildQuantumReadiness(pools, exposed);
  const initial: QuantumInitial = { pools, exposed, renderedAt: Date.now() };
  const base = getBaseUrl();
  const url = `${base}/quantum`;
  const schema = {
    '@context': 'https://schema.org', '@graph': [
      { '@type': 'WebPage', '@id': `${url}#webpage`, url, name: 'Zcash quantum readiness', description: DESCRIPTION, isPartOf: { '@id': `${base}/#website` }, publisher: { '@id': 'https://zecblock.com/#organization' }, mainEntity: { '@id': `${url}#dataset` }, breadcrumb: { '@id': `${url}#breadcrumb` } },
      { '@type': 'Dataset', '@id': `${url}#dataset`, url, name: 'Zcash post-quantum readiness data', description: `${networkName} ${CURRENCY} in the Ironwood pool, and transparent ${CURRENCY} on addresses whose public key has or has not appeared on-chain, or in post-quantum coins.`, creator: { '@id': 'https://zecblock.com/#organization' }, isPartOf: { '@id': `${base}/#website` }, ...(data.exposed?.updatedAt ? { dateModified: data.exposed.updatedAt } : {}) },
      { '@type': 'BreadcrumbList', '@id': `${url}#breadcrumb`, itemListElement: [{ '@type': 'ListItem', position: 1, name: 'Dashboard', item: `${base}/` }, { '@type': 'ListItem', position: 2, name: 'Quantum readiness', item: url }] },
    ],
  };

  return (
    <>
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 sm:py-12">
        <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(schema).replace(/</g, '\\u003c') }} />
        {/* One page header: the roadmap hero carries the H1, the intro and the network badge. */}
        <QuantumHero initial={initial} bonsaiPhase={phase}
          badge={<Badge color="muted" variant="subtle">{networkName}</Badge>}
          intro={`How exposed ${CURRENCY} is to a future quantum computer, how much has moved to post-quantum coins, and what comes next. Live ${networkNameInline} data.`} />

        <QuantumSectionNav />

        <section id="today" className="mb-12 scroll-mt-28" aria-labelledby="today-heading">
          <ChapterHeader id="today" eyebrow="TODAY" title={`Where ${CURRENCY} stands today`}>
            Transparent and shielded {CURRENCY} face different quantum risks. These balances show how much falls on each side.
          </ChapterHeader>
          <QuantumPanels initial={initial} />
          <div className="-mt-4 mb-6"><BalancesNote initial={initial} networkName={networkNameInline} /></div>
          <ExposureBreakdown />
          <ExposedHolders variant="preview" />
        </section>

        <PostQuantumChapters />

        <section id="upgrades" className="mb-12 scroll-mt-28" aria-labelledby="upgrades-heading">
          <ChapterHeader id="upgrades" eyebrow="HOW_IT_WORKS" title="How the upgrades work">
          Three separate changes: post-quantum signatures for transparent {CURRENCY}, then post-quantum soundness and privacy for Ironwood.
        </ChapterHeader>
        <div className="grid gap-6 lg:grid-cols-2">
          <section id="bonsai" className="card card-static flex flex-col scroll-mt-28">
            <div className="flex items-center gap-3 mb-4">
              <Image src="/brands/zakura.svg" alt="Zakura" width={32} height={32} className="rounded-md" />
              {/* Live where NU8 is active on this network (or on the Bonsai Testnet). */}
              <BonsaiStatusBadge phase={phase} />
            </div>
            <h3 className="type-section text-primary font-sans mb-3">Bonsai: post-quantum signatures</h3>
            <p className="type-prose text-secondary">
              {phase === 'live'
                ? <>Bonsai is Zakura’s signature scheme for transparent ZEC. It went live on {networkNameInline} with NU8 at block <Link href={`/block/${nu8Height}`} prefetch={false} className="text-primary hover:underline">#{nu8Height!.toLocaleString('en-US')}</Link>. It relies on BLAKE2 hash functions instead of elliptic curves.</>
                : phase === 'scheduled'
                ? <>Bonsai is Zakura’s signature scheme for transparent ZEC. It activates on {networkNameInline} with NU8 at block #{nu8Height!.toLocaleString('en-US')}. It relies on BLAKE2 hash functions instead of elliptic curves.</>
                : phase === 'testnet'
                ? <>Bonsai is Zakura’s signature scheme for transparent ZEC. It went live on the public Zcash testnet with NU8 at block {testnetNu8} and comes to mainnet with NU8. It relies on BLAKE2 hash functions instead of elliptic curves.</>
                : <>Bonsai is Zakura’s signature scheme for transparent ZEC, live on this testnet for testing. It relies on BLAKE2 hash functions instead of elliptic curves.</>}
            </p>
            <div className="grid grid-cols-2 gap-3 mt-5">
              <Fact value={`${BONSAI.signatureBytes.toLocaleString('en-US')} bytes`} label="Signature" />
              <Fact value={`${BONSAI.publicKeyBytes} bytes`} label="Public key" />
              <Fact value={`${BONSAI.securityBits}-bit`} label="Security target" />
              <Fact value={`~${BONSAI.ledgerSignSeconds} s`} label="Signing on a Ledger Nano S Plus" />
            </div>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 mt-auto pt-5 text-caption">
              {isTestnet && tryHref && <Link href={tryHref} className="text-primary hover:underline">Try a post-quantum payment →</Link>}
              <a href={BONSAI.url} target="_blank" rel="noopener noreferrer" className="text-primary hover:underline">bonsai.zakura.com ↗</a>
              <a href={BONSAI.repo} target="_blank" rel="noopener noreferrer" className="text-secondary hover:text-primary">Specification ↗</a>
              <a href="https://zakura.com/nu8/" target="_blank" rel="noopener noreferrer" className="text-secondary hover:text-primary">Zakura NU8 dashboard ↗</a>
              <span className="text-muted">Spec figures as of {BONSAI.asOf}</span>
            </div>
          </section>

          <section id="ironwood-pq" className="card card-static flex flex-col scroll-mt-28">
            <div className="flex items-center gap-3 mb-4">
              <svg viewBox="0 0 32 32" className="w-8 h-8" aria-hidden="true">
                <rect width="32" height="32" rx="6" fill="rgb(var(--color-ironwood-rgb) / 0.12)" />
                <path d="M8 11h9M6 16h13M10 21h7" stroke={ironwood} strokeWidth="2" strokeLinecap="round" />
                <path d="M21 11l5 5-5 5" stroke={ironwood} strokeWidth="2" fill="none" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
              <Badge color="gold" variant="subtle">Target: {IRONWOOD_PQ.soundTarget}</Badge>
            </div>
            <h3 className="type-section text-primary font-sans mb-3">Hinoki: post-quantum proofs for Ironwood</h3>
            <p className="type-prose text-secondary">
              Hinoki is Zakura’s hash-based proof system, announced for NU9. It replaces Zcash’s elliptic-curve proofs, so a quantum computer could not counterfeit shielded ZEC. There is no new pool: ZEC in Ironwood stays in Ironwood and remains spendable.
            </p>
            <div className="grid grid-cols-2 gap-3 mt-5">
              <Fact value={`~${IRONWOOD_PQ.hinokiProofKb} KB`} label="Proof for a standard payment" />
              <Fact value={`${IRONWOOD_PQ.hinokiProvingMs} ms`} label="Proving on an iPhone 16e" />
              <Fact value={`${IRONWOOD_PQ.hinokiVerifyMs} ms`} label="Verification" />
              <Fact value="BLAKE2" label="Hash function it relies on" />
            </div>
            <ul className="mt-5 space-y-3">
              {[
                'Existing notes get a one-time “key switch” inside Ironwood. It ties them to a post-quantum key, and hardware wallets can approve it without exposing the spending key.',
                'No activation block is set yet. Hinoki protects the supply; hiding payments from a quantum computer is the separate privacy proposal below.',
              ].map(text => (
                <li key={text} className="flex gap-3 rounded-lg border border-cipher-border p-4 text-caption text-secondary font-sans">
                  <span aria-hidden="true" className="mt-1.5 w-1.5 h-1.5 rounded-full shrink-0" style={{ background: ironwood }} />
                  <span>{text}</span>
                </li>
              ))}
            </ul>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 mt-auto pt-5 text-caption">
              <a href={IRONWOOD_PQ.hinokiUrl} target="_blank" rel="noopener noreferrer" className="text-primary hover:underline">How Hinoki works ↗</a>
              <a href={IRONWOOD_PQ.hinokiAnnouncementUrl} target="_blank" rel="noopener noreferrer" className="text-secondary hover:text-primary">Announcement ↗</a>
              <a href={IRONWOOD_PQ.hinokiCodeUrl} target="_blank" rel="noopener noreferrer" className="text-secondary hover:text-primary">Code ↗</a>
              <span className="text-muted">Zakura’s figures as of {IRONWOOD_PQ.hinokiAsOf}</span>
            </div>
          </section>

          <section id="ironwood-privacy" className="card card-static scroll-mt-28 lg:col-span-2">
            <div className="flex items-center gap-3 mb-4">
              <svg viewBox="0 0 32 32" className="w-8 h-8" aria-hidden="true">
                <rect width="32" height="32" rx="6" fill="rgb(var(--color-ironwood-rgb) / 0.12)" />
                <path d="M10 15h12v8H10zM12.5 15v-2.5a3.5 3.5 0 0 1 7 0V15" stroke={ironwood} strokeWidth="2" fill="none" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
              <Badge color="muted" variant="subtle">Proposed, no date</Badge>
            </div>
            <h3 className="type-section text-primary font-sans mb-3">Ironwood: post-quantum privacy</h3>
            <p className="type-prose text-secondary max-w-3xl">
              Shielded payments are encrypted with an elliptic-curve key exchange. Someone who knows your address could save the chain today and read your payments later with a quantum computer. Zcash Labs proposes adding <span className="whitespace-nowrap">ML-KEM-1024</span>, a post-quantum key exchange standardized by NIST, next to the current one. An attacker would have to break both.
            </p>
            <div className="grid gap-3 mt-5 sm:grid-cols-3">
              <Fact value="ML-KEM-1024" label="Added to today’s key exchange" />
              <Fact value={`${IRONWOOD_PQ.payloadBytes.toLocaleString('en-US')} bytes`} label="Extra data in every Ironwood action" />
              <Fact value={`${((IRONWOOD_PQ.compactActionBytes + IRONWOOD_PQ.payloadBytes) / IRONWOOD_PQ.compactActionBytes).toFixed(1)}×`} label="Wallet sync download per action, against today" />
            </div>
            <p className="mt-5 text-caption text-secondary max-w-3xl">
              It would protect new payments to new addresses, not payments already on-chain. The extra data is a draft for NU9, and the encryption still needs its own ZIP. Xiphos is another draft design for the same job.
            </p>
            <div className="flex flex-wrap gap-x-4 gap-y-1 pt-5 text-caption">
              <a href={IRONWOOD_PQ.privacyProposalUrl} target="_blank" rel="noopener noreferrer" className="text-primary hover:underline">Zcash Labs proposal ↗</a>
              <a href={IRONWOOD_PQ.payloadDraftZipUrl} target="_blank" rel="noopener noreferrer" className="text-secondary hover:text-primary">Payload draft ZIP ↗</a>
              <a href={IRONWOOD_PQ.xiphosDraftZipUrl} target="_blank" rel="noopener noreferrer" className="text-secondary hover:text-primary">Xiphos draft ZIPs ↗</a>
            </div>
          </section>
        </div>

        </section>

        <section id="get-ready" className="mb-8 scroll-mt-28" aria-labelledby="get-ready-heading">
          <ChapterHeader id="get-ready" eyebrow="GET_READY" title="What you can do today">
            Steps any holder can take now, while the post-quantum upgrades roll out.
          </ChapterHeader>
          <ol className="grid gap-4 md:grid-cols-3">
            {[
              { n: '1', title: 'Move ZEC into Ironwood', body: 'ZIP 2005 asks wallets to move funds, transparent included, into recoverable Ironwood notes.', href: '/ironwood', cta: 'Ironwood tracker' },
              { n: '2', title: 'Avoid reusing transparent addresses', body: 'Spending puts an address’s public key on-chain. Receiving payments and change on fresh addresses keeps more coins behind a hash.', href: '/learn', cta: 'Learn Zcash' },
              { n: '3', title: 'Follow the network upgrades', body: 'Bonsai shipped with NU8 and Hinoki is planned for NU9. Track activation heights and node readiness.', href: '/network/upgrades', cta: 'Network upgrades' },
            ].map(step => (
              <li key={step.n} className="card card-compact card-static flex flex-col">
                <span className="w-7 h-7 rounded-full grid place-items-center font-mono text-sm mb-4"
                  style={{ background: 'rgb(var(--color-gold-rgb) / 0.12)', color: gold }}>{step.n}</span>
                <p className="text-primary font-medium font-sans">{step.title}</p>
                <p className="text-caption text-secondary mt-1 flex-1">{step.body}</p>
                <Link href={step.href} className="text-caption text-primary hover:underline mt-4">{step.cta} →</Link>
              </li>
            ))}
          </ol>

          <div id="bonsai-wallets" className="card card-static mt-6 scroll-mt-28">
            <h3 className="type-section text-primary font-sans">Wallets with Bonsai support</h3>
            <p className="mt-2 text-sm text-secondary max-w-2xl">
              Released software that can hold {CURRENCY} in post-quantum Bonsai coins. Bonsai coins are transparent: balances and payments are public.
            </p>
            <div className="mt-4 overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-left text-caption text-muted">
                    <th scope="col" className="py-2 pr-3 sm:pr-4 font-normal">Wallet</th>
                    <th scope="col" className="py-2 pr-3 sm:pr-4 font-normal">Bonsai support</th>
                    <th scope="col" className="py-2 font-normal text-right">Latest</th>
                  </tr>
                </thead>
                <tbody>
                  {bonsaiWallets.map(w => (
                    <tr key={w.name} className="border-t border-cipher-border/60 align-top">
                      <td className="py-3 pr-3 sm:pr-4">
                        <span className="flex items-center gap-3">
                          {'src' in w.logo ? (
                            // eslint-disable-next-line @next/next/no-img-element -- small self-hosted brand mark
                            <img src={w.logo.src} alt="" width={32} height={32} className="h-8 w-8 shrink-0 rounded-lg object-contain" loading="lazy" />
                          ) : (
                            <span aria-hidden="true" className="flex h-8 w-8 shrink-0 items-center justify-center">
                              <span className="block h-6 w-6" style={{ background: 'rgb(var(--color-gold-rgb))' }} />
                            </span>
                          )}
                          <span className="min-w-0">
                            <span className={`block text-primary font-medium${'mark' in w.logo ? ' font-mono' : ''}`}>{w.name}</span>
                            <span className="block text-caption text-muted">{w.kind}</span>
                          </span>
                        </span>
                      </td>
                      <td className="py-3 pr-3 sm:pr-4 text-secondary">{w.support}</td>
                      <td className="py-3 text-right whitespace-nowrap">
                        <a href={w.href} target="_blank" rel="noopener noreferrer" className="font-mono text-primary hover:underline">{w.version}</a>
                        <span className="block text-caption text-muted">{w.released}</span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="mt-4 text-caption text-muted">
              Listed only with a public release that can hold Bonsai coins. Versions are each wallet’s latest release on GitHub. Zingo can pay post-quantum addresses but not receive on them yet. Ledger signing is not released yet. Wallet list checked {BONSAI_WALLETS_CHECKED}.
            </p>
            <p className="mt-3 text-sm">
              <a href={BONSAI.url} target="_blank" rel="noopener noreferrer" className="text-primary hover:underline">Learn how Bonsai works at bonsai.zakura.com ↗</a>
            </p>
          </div>
        </section>

      </div>
      <PageAbout path="/quantum" />
    </>
  );
}
