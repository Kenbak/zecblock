import Link from 'next/link';
import Image from 'next/image';
import type { ReactNode } from 'react';
import { PageHeader } from '@/components/ui/SectionHeader';
import { Badge } from '@/components/ui/Badge';
import { PageAbout } from '@/components/HomeAbout';
import { CURRENCY, isMainnet, isTestnet } from '@/lib/config';
import { BONSAI_TESTNET_NAME, isBonsaiTestnet, isPrivateDevnet } from '@/lib/network';
import { getApiUrl } from '@/lib/api-config';
import { readApiData } from '@/lib/api-client';
import { fetchWithDeadline, getServerRenderFetchTimeoutMs } from '@/lib/server-fetch';
import { buildPageMetadata, getBaseUrl } from '@/lib/seo';
import { Lattice } from './Lattice';
import { PostQuantumSupplyChart } from './PostQuantumSupplyChart';
import { QuantumStats } from './QuantumStats';
import { PostQuantumNetwork } from './PostQuantumNetwork';
import { BONSAI, TACHYON, buildQuantumReadiness, formatCompactZec, formatShare, type QuantumReadiness } from '@/lib/quantum-readiness';

export const revalidate = 300;

const TITLE = 'Zcash Quantum Readiness: Post-Quantum Progress | ZecBlock';
const DESCRIPTION = 'Track Zcash’s post-quantum progress: recoverable ZEC in Ironwood, Bonsai hash-based signatures for transparent ZEC, and Tachyon’s path to post-quantum privacy.';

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
const green = 'rgb(var(--color-green-rgb))';
const pq = 'rgb(var(--color-pq-rgb))';

function formatUtc(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return null;
  return `${date.toLocaleString('en-US', { month: 'short', day: 'numeric', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'UTC' })} UTC`;
}

function Stage({ step, name, status, statusColor, title, value, caption, href }: {
  step: string; name: string; status: string; statusColor: 'green' | 'gold';
  title: string; value: string; caption: string; href: string;
}) {
  const dot = statusColor === 'green' ? green : gold;
  return (
    <Link href={href} className="block h-full rounded-xl focus-visible:outline-2">
      <div className="relative h-full rounded-xl border border-cipher-border bg-cipher-card p-5 transition-colors hover:border-cipher-border-alpha">
        <div className="flex items-center justify-between gap-3 mb-4">
          <span className="type-label text-muted uppercase">{step} · {name}</span>
          <span className="inline-flex items-center gap-1.5 type-label uppercase" style={{ color: dot }}>
            <span className="relative flex w-2 h-2">
              {statusColor === 'green' && <span className="absolute inset-0 rounded-full animate-ping opacity-60" style={{ background: dot }} />}
              <span className="relative w-2 h-2 rounded-full" style={{ background: dot }} />
            </span>
            {status}
          </span>
        </div>
        <p className="text-primary font-sans text-base font-medium leading-snug mb-5">{title}</p>
        <p className="type-metric tabular-nums text-primary">{value}</p>
        <p className="text-caption text-muted mt-1">{caption}</p>
      </div>
    </Link>
  );
}

function PoolTotal({ value, caption }: { value: string; caption: string }) {
  return (
    <div className="mb-5">
      <p className="type-metric tabular-nums text-primary">{value} <span className="text-muted text-base">{CURRENCY}</span></p>
      <p className="text-caption text-muted mt-1">{caption}</p>
    </div>
  );
}

function Panel({ eyebrow, title, children, footer }: { eyebrow: string; title: string; children: ReactNode; footer?: ReactNode }) {
  return (
    <section className="card card-static flex flex-col">
      <p className="type-label text-muted uppercase mb-2"><span className="opacity-50" aria-hidden="true">{'>'}</span> {eyebrow}</p>
      <h2 className="type-section text-primary font-sans mb-6">{title}</h2>
      <div className="flex-1">{children}</div>
      {footer && <div className="mt-6 pt-4 border-t border-cipher-border text-caption text-secondary">{footer}</div>}
    </section>
  );
}

function Unavailable({ children }: { children: ReactNode }) {
  return <p className="font-sans text-muted" role="status">{children}</p>;
}

function Fact({ value, label }: { value: string; label: string }) {
  return (
    <div className="rounded-lg border border-cipher-border p-4">
      <p className="font-mono text-xl text-primary tabular-nums">{value}</p>
      <p className="text-caption text-muted mt-1">{label}</p>
    </div>
  );
}

/** A hash tree drawn as a bonsai: root at the base, branches of hashes, leaves as one-time keys. */
function HashTree() {
  const width = 360, base = 300, levels = 5, rise = 56;
  const nodes: Array<{ x: number; y: number; level: number; index: number }> = [];
  for (let level = 0; level < levels; level++) {
    const count = 2 ** level;
    const spread = 30 + level * 80;
    for (let index = 0; index < count; index++) {
      const x = width / 2 + (count === 1 ? 0 : (index / (count - 1) - 0.5) * spread);
      nodes.push({ x, y: base - level * rise - (level === levels - 1 ? (index % 2) * 10 : 0), level, index });
    }
  }
  const at = (level: number, index: number) => nodes.find(node => node.level === level && node.index === index)!;
  const edges = nodes.filter(node => node.level > 0).map(node => ({ child: node, parent: at(node.level - 1, Math.floor(node.index / 2)) }));
  return (
    <svg viewBox={`0 0 ${width} 330`} className="w-full h-auto" aria-hidden="true">
      <defs>
        <linearGradient id="q-branch" x1="0" y1="1" x2="0" y2="0">
          <stop offset="0%" stopColor={gold} stopOpacity="0.9" />
          <stop offset="100%" stopColor={ironwood} stopOpacity="0.35" />
        </linearGradient>
        <radialGradient id="q-leaf">
          <stop offset="0%" stopColor={ironwood} stopOpacity="1" />
          <stop offset="100%" stopColor={ironwood} stopOpacity="0" />
        </radialGradient>
      </defs>
      <path d={`M ${width / 2} ${base + 26} L ${width / 2} ${base}`} stroke={gold} strokeWidth="3" strokeLinecap="round" />
      <path d={`M ${width / 2 - 70} ${base + 28} Q ${width / 2} ${base + 22} ${width / 2 + 70} ${base + 28}`} stroke={gold} strokeOpacity="0.35" strokeWidth="1.5" fill="none" />
      {edges.map(({ child, parent }) => (
        <path key={`${child.level}-${child.index}`}
          d={`M ${parent.x} ${parent.y} C ${parent.x} ${parent.y - rise * 0.55}, ${child.x} ${child.y + rise * 0.45}, ${child.x} ${child.y}`}
          stroke="url(#q-branch)" strokeWidth={Math.max(3.2 - child.level * 0.6, 0.8)} fill="none" strokeLinecap="round" />
      ))}
      {nodes.filter(node => node.level < levels - 1).map(node => (
        <rect key={`n-${node.level}-${node.index}`} x={node.x - 3.5} y={node.y - 3.5} width="7" height="7" rx="1.5"
          fill="var(--color-bg)" stroke={gold} strokeOpacity="0.9" strokeWidth="1.2" />
      ))}
      {nodes.filter(node => node.level === levels - 1).map(node => (
        <g key={`l-${node.index}`}>
          <circle cx={node.x} cy={node.y} r="11" fill="url(#q-leaf)" opacity="0.35">
            <animate attributeName="opacity" values="0.15;0.5;0.15" dur={`${3 + (node.index % 4) * 0.7}s`} begin={`${(node.index * 0.37) % 3}s`} repeatCount="indefinite" />
          </circle>
          <circle cx={node.x} cy={node.y} r="3" fill={ironwood} />
        </g>
      ))}
    </svg>
  );
}

function Hero({ data }: { data: QuantumReadiness }) {
  const ironwoodKnown = data.pools.ironwood !== null;
  return (
    <section className="relative overflow-hidden rounded-2xl border border-cipher-border bg-cipher-card px-5 py-8 sm:px-10 sm:py-12 mb-8">
      {/* Lattice backdrop: hash-based security, drawn as a quiet grid that fades out. */}
      <div aria-hidden="true" className="pointer-events-none absolute inset-0 opacity-[0.07]"
        style={{ backgroundImage: 'linear-gradient(currentColor 1px, transparent 1px), linear-gradient(90deg, currentColor 1px, transparent 1px)', backgroundSize: '28px 28px', maskImage: 'radial-gradient(ellipse at 80% 0%, black 10%, transparent 70%)', WebkitMaskImage: 'radial-gradient(ellipse at 80% 0%, black 10%, transparent 70%)' }} />
      <div aria-hidden="true" className="pointer-events-none absolute -top-32 -right-24 w-[28rem] h-[28rem] rounded-full blur-3xl opacity-20"
        style={{ background: `radial-gradient(circle, ${gold}, transparent 65%)` }} />
      <div className="relative">
        <div className="grid lg:grid-cols-[1fr_340px] gap-8 items-end">
          <div>
            <p className="type-label uppercase mb-4" style={{ color: gold }}>Post-quantum roadmap</p>
            <p className="font-sans text-3xl sm:text-5xl font-semibold tracking-tight text-primary max-w-3xl leading-[1.1]">
              Zcash is going <span className="bg-clip-text text-transparent" style={{ backgroundImage: `linear-gradient(90deg, ${gold}, ${ironwood})` }}>post&#8209;quantum</span>.
            </p>
            <p className="type-prose text-secondary mt-4 max-w-xl">
              Ironwood notes are built to be recoverable after a quantum transition. Hash-based signatures for transparent ZEC are proposed, and Tachyon is building toward post-quantum privacy.
            </p>
          </div>
          <div className="hidden lg:block -mb-4"><HashTree /></div>
        </div>
        <div className="relative mt-8 grid gap-4 md:grid-cols-3">
          <Stage step="01" name="Ironwood" status="Live" statusColor="green" href="/ironwood"
            title="Shielded notes built to be quantum-recoverable"
            value={formatCompactZec(data.pools.ironwood)}
            caption={ironwoodKnown ? `${CURRENCY} in Ironwood` : 'Balance temporarily unavailable'} />
          <Stage step="02" name="Bonsai" status={isBonsaiTestnet() ? 'Testnet' : 'Proposed'} statusColor={isBonsaiTestnet() ? 'green' : 'gold'} href="#bonsai"
            title="Hash-based signatures for transparent ZEC"
            value={`${BONSAI.securityBits}-bit`} caption="SPHINCS-style, built on BLAKE2" />
          <Stage step="03" name="Tachyon" status="Building" statusColor="gold" href="#tachyon"
            title="A new shielded pool, moving to hash-based cryptography"
            value="PQ sound" caption="Post-quantum privacy by design" />
        </div>
      </div>
    </section>
  );
}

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

  const [pools, exposed] = await Promise.all([
    fetchData('/v1/shielded-pools/overview'),
    fetchData('/v1/transparent/exposed/summary', KEY_SUMMARY_ATTEMPTS, KEY_SUMMARY_TIMEOUT_MS),
  ]);
  const data = buildQuantumReadiness(pools, exposed);
  const base = getBaseUrl();
  const url = `${base}/quantum`;
  const keyDataAsOf = formatUtc(data.exposed?.updatedAt);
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
        <PageHeader eyebrow="POST_QUANTUM" title="Quantum readiness"
          subtitle={`The steps Zcash is taking toward post-quantum security, with live ${networkNameInline} balances.`}
          actions={<Badge color="muted" variant="subtle">{networkName}</Badge>} />

        <Hero data={data} />

        <div className="grid gap-6 lg:grid-cols-2 mb-8">
          <Panel eyebrow="TRANSPARENT_POOL" title="Public keys vs hidden keys"
            footer={<>Spending from a transparent address publishes its public key. An address that has never spent keeps its key behind a hash. Post-quantum signatures matter most for keys that are already on-chain.</>}>
            {data.exposed ? (
              <>
                <PoolTotal value={formatCompactZec(data.pools.transparent)} caption="in the transparent pool" />
                <Lattice color={gold} cellValue={formatCompactZec(data.pools.transparent === null ? null : data.pools.transparent / BigInt(200))}
                  label={`${formatShare(data.exposedShare)} of transparent ZEC has a public key on-chain`}
                  segments={[
                    { label: 'Public key on-chain', value: formatCompactZec(data.exposed.zat), share: data.exposedShare, shareText: formatShare(data.exposedShare) },
                    ...(data.bonsaiZat !== null && data.bonsaiZat > BigInt(0)
                      ? [{ label: 'Post-quantum', value: formatCompactZec(data.bonsaiZat), share: data.bonsaiShare, shareText: formatShare(data.bonsaiShare), color: pq }]
                      : []),
                    { label: 'Key still hidden', value: data.hiddenTransparentZat === null ? '—' : `≈ ${formatCompactZec(data.hiddenTransparentZat)}`, share: data.hiddenShare, shareText: formatShare(data.hiddenShare), hollow: true },
                  ]} />
              </>
            ) : <Unavailable>Transparent key data is temporarily unavailable.</Unavailable>}
          </Panel>

          <Panel eyebrow="SHIELDED_POOLS" title="Ironwood vs older pools"
            footer={<>Since NU6.3, every Ironwood note is built for a future Recovery Protocol (ZIP 2005). The ZIP calls this a necessary step toward quantum security, not the finish line. <Link href="/ironwood" className="text-primary hover:underline">Track the migration →</Link></>}>
            {data.pools.ironwood !== null && data.ironwoodShare !== null && data.olderShieldedZat !== null ? (
              <>
                <PoolTotal value={formatCompactZec(data.pools.ironwood + data.olderShieldedZat)} caption="in the shielded pools" />
                <Lattice color={ironwood} cellValue={formatCompactZec((data.pools.ironwood + data.olderShieldedZat) / BigInt(200))}
                  label={`${formatShare(data.ironwoodShare)} of shielded ZEC is in Ironwood`}
                  segments={[
                    { label: 'Ironwood, recoverable', value: formatCompactZec(data.pools.ironwood), share: data.ironwoodShare, shareText: formatShare(data.ironwoodShare) },
                    { label: 'Older pools', value: formatCompactZec(data.olderShieldedZat), share: 1 - data.ironwoodShare, shareText: formatShare(1 - data.ironwoodShare), hollow: true },
                  ]} />
              </>
            ) : <Unavailable>Pool balances are temporarily unavailable.</Unavailable>}
          </Panel>
        </div>

        <PostQuantumSupplyChart />

        <QuantumStats />

        <PostQuantumNetwork />

        <div className="grid gap-6 lg:grid-cols-2 mb-8">
          <section id="bonsai" className="card card-static flex flex-col scroll-mt-28">
            <div className="flex items-center gap-3 mb-4">
              <Image src="/brands/zakura.svg" alt="Zakura" width={32} height={32} className="rounded-md" />
              {/* On the Bonsai Testnet the scheme is live: this network is where it is being tested. */}
              {isBonsaiTestnet()
                ? <Badge color="green" variant="subtle">Testnet</Badge>
                : <Badge color="gold" variant="subtle">Proposed</Badge>}
            </div>
            <h2 className="type-section text-primary font-sans mb-3">Bonsai: post-quantum signatures</h2>
            <p className="type-prose text-secondary">
              Bonsai is Zakura’s proposed signature scheme for transparent ZEC{isBonsaiTestnet() ? <>, live on this testnet for testing</> : null}. It relies on BLAKE2 hash functions instead of elliptic curves. It is at research stage, and Zakura’s stated goal is to ship it to Zcash within weeks.
            </p>
            <div className="grid grid-cols-2 gap-3 mt-5">
              <Fact value={`${BONSAI.signatureBytes.toLocaleString('en-US')} bytes`} label="Signature" />
              <Fact value={`${BONSAI.publicKeyBytes} bytes`} label="Public key" />
              <Fact value={`${BONSAI.securityBits}-bit`} label="Security target" />
              <Fact value={`~${BONSAI.ledgerSignSeconds} s`} label="Signing on a Ledger Nano S Plus" />
              {data.bonsaiZat !== null && data.bonsaiZat > BigInt(0) && (
                <div className="col-span-2"><Fact value={`${formatCompactZec(data.bonsaiZat)} ${CURRENCY}`} label={`Already post-quantum on ${networkNameInline}`} /></div>
              )}
            </div>
            {/* Post-quantum payments run on Bonsai Testnet: try one there (in-site there, linked from elsewhere). */}
            <div className="mt-5 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-cipher-pq/30 bg-cipher-pq/5 px-4 py-3">
              <p className="text-sm text-secondary">Sign a real Bonsai transaction in your browser on {BONSAI_TESTNET_NAME}.</p>
              {isBonsaiTestnet() || isPrivateDevnet()
                ? <Link href="/quantum/try" className="text-sm font-medium text-cipher-pq hover:underline">Try it →</Link>
                : <a href="https://bonsai-testnet.zecblock.com/quantum/try" className="text-sm font-medium text-cipher-pq hover:underline">Try it ↗</a>}
            </div>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 mt-auto pt-5 text-caption">
              <a href={BONSAI.url} target="_blank" rel="noopener noreferrer" className="text-primary hover:underline">bonsai.zakura.com ↗</a>
              <a href={BONSAI.repo} target="_blank" rel="noopener noreferrer" className="text-secondary hover:text-primary">Specification ↗</a>
              <span className="text-muted">Figures as of {BONSAI.asOf}</span>
            </div>
          </section>

          <section id="tachyon" className="card card-static flex flex-col scroll-mt-28">
            <div className="flex items-center gap-3 mb-4">
              <svg viewBox="0 0 32 32" className="w-8 h-8" aria-hidden="true">
                <rect width="32" height="32" rx="6" fill="rgb(var(--color-ironwood-rgb) / 0.12)" />
                <path d="M8 11h9M6 16h13M10 21h7" stroke={ironwood} strokeWidth="2" strokeLinecap="round" />
                <path d="M21 11l5 5-5 5" stroke={ironwood} strokeWidth="2" fill="none" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
              <Badge color="gold" variant="subtle">In development</Badge>
            </div>
            <h2 className="type-section text-primary font-sans mb-3">Tachyon: post-quantum privacy</h2>
            <p className="type-prose text-secondary">
              Tachyon is the scaling upgrade for shielded Zcash, now in development. It separates how wallets deliver payments from what goes on-chain, which the project says removes quantum-vulnerable privacy assumptions from the chain. It is now replacing its one elliptic-curve commitment component with a hash-based scheme, so the new pool is post-quantum sound.
            </p>
            <ul className="mt-5 space-y-3">
              {[
                'Designed so its cryptography can be swapped, which makes the hash-based change a substitution, not a redesign.',
                'The team is also helping harden the Ironwood and transparent pools in parallel.',
              ].map(text => (
                <li key={text} className="flex gap-3 rounded-lg border border-cipher-border p-4 text-caption text-secondary font-sans">
                  <span aria-hidden="true" className="mt-1.5 w-1.5 h-1.5 rounded-full shrink-0" style={{ background: ironwood }} />
                  <span>{text}</span>
                </li>
              ))}
            </ul>
            <div className="flex flex-wrap gap-4 mt-auto pt-5 text-caption">
              <a href={TACHYON.url} target="_blank" rel="noopener noreferrer" className="text-primary hover:underline">tachyon.z.cash ↗</a>
            </div>
          </section>
        </div>

        <section className="mb-8">
          <h2 className="type-section text-primary font-sans mb-4">Get ready today</h2>
          <ol className="grid gap-4 md:grid-cols-3">
            {[
              { n: '1', title: 'Move ZEC into Ironwood', body: 'ZIP 2005 asks wallets to move funds, transparent included, into recoverable Ironwood notes.', href: '/ironwood', cta: 'Ironwood tracker' },
              { n: '2', title: 'Avoid reusing transparent addresses', body: 'An address that has never spent keeps its public key behind a hash.', href: '/learn', cta: 'Learn Zcash' },
              { n: '3', title: 'Follow Bonsai and Tachyon', body: 'Bonsai is proposed and Tachyon is in development. Both ship through network upgrades.', href: '/network/upgrades', cta: 'Network upgrades' },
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
        </section>

        <p className="text-caption text-muted">
          Balances in {CURRENCY} from ZecBlock’s {networkNameInline} index{keyDataAsOf ? `, key data as of ${keyDataAsOf}` : ''}. “Key still hidden” is the transparent pool minus the key-on-chain and post-quantum balances. Zcash is not quantum-secure yet; this page tracks the steps toward it.
        </p>
      </div>
      <PageAbout path="/quantum" />
    </>
  );
}
