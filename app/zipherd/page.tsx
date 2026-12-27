import type { ReactNode } from 'react';
import Link from 'next/link';
import { buildPageMetadata, getBaseUrl, getNetwork } from '@/lib/seo';

// Product page for zipherd, Atmosphere Labs' wallet server. Static content:
// sync and query figures come from the v0.4.0 release benchmark of 2026-12-16,
// disk writes and queries under new blocks from the v0.6.5 one of 2026-12-23
// (wiki architecture/zipherd.md); the standard wallet server's from its
// latest release on the same staging server, Testnet Zakura node and wallets,
// both through the full NU8 chain. The page deliberately does not name the
// other server. Update the figures when a release changes them.
const RELEASE = '0.6.5';
const REPO = 'https://github.com/atmospherelabs-dev/zipher-server';
const TITLE = 'zipherd: the Shielded Zcash Wallet Server | ZecBlock';
const DESCRIPTION = 'zipherd is an open-source shielded Zcash wallet server that runs next to your node with a Bitcoin Core style JSON-RPC API. Coinholder voting, benchmarks and install.';

export const metadata = buildPageMetadata({
  title: TITLE, description: DESCRIPTION, path: '/zipherd', index: true, networks: ['mainnet'],
  imageAlt: 'zipherd, the shielded Zcash wallet server',
});

const gold = 'rgb(var(--color-gold-rgb))';
const pq = 'rgb(var(--color-pq-rgb))';

interface Bar { label: string; value: number; display: string; ours?: boolean }
interface Comparison { eyebrow: string; headline: string; caption: string; detail: string; bars: Bar[] }

const COMPARISONS: Comparison[] = [
  { eyebrow: 'Big wallet · sync until ready', headline: '25×', caption: 'faster to sync a big wallet',
    detail: 'About 37,000 notes and a million payments in its history. Ready to send in two and a half minutes.',
    bars: [{ label: 'Standard wallet server', value: 4041, display: '1 h 07 min' }, { label: 'zipherd', value: 159.4, display: '2 min 39 s', ours: true }] },
  { eyebrow: 'Big wallet · getbalances, median', headline: '19.5 ms', caption: 'to answer a balance query',
    detail: 'The calls a backend makes all day, about 34× faster. getwalletinfo: 21.6 ms against 966 ms.',
    bars: [{ label: 'Standard wallet server', value: 655, display: '655 ms' }, { label: 'zipherd', value: 19.5, display: '19.5 ms', ours: true }] },
  { eyebrow: 'Big wallet · listunspent', headline: '0.5 s', caption: 'to list all 37,000 unspent notes',
    detail: 'The same listing took 104 seconds, about 190 times longer.',
    bars: [{ label: 'Standard wallet server', value: 103.7, display: '104 s' }, { label: 'zipherd', value: 0.541, display: '0.54 s', ours: true }] },
  { eyebrow: 'Typical wallet · final balance', headline: '4.5×', caption: 'faster to a final balance',
    detail: 'A wallet restored over the last 100,000 blocks. zipherd\'s balance is final when it reports ready.',
    bars: [{ label: 'Standard wallet server', value: 192, display: '192 s' }, { label: 'zipherd', value: 42.5, display: '42.5 s', ours: true }] },
];

const RESULTS: [string, string, string, string][] = [
  ['Big wallet ready', '~37,000 notes, birthday 4,134,000', '4,041 s', '159 s'],
  ['getbalances / getwalletinfo', 'Big wallet, median', '655 / 966 ms', '19.5 / 21.6 ms'],
  ['listunspent, every unspent note', 'Big wallet, ~37,000 entries, median', '104 s', '0.54 s'],
  ['Memory at rest', 'Big wallet, 10 minutes after ready', '1,305 MB', '813 MB'],
  ['CPU at rest', 'Big wallet, share of one core', '4.0 %', '2.8 %'],
  ['Peak memory while syncing', 'Big wallet', '1,477 MB', '2,762 MB'],
  ['Final balance', 'Typical wallet, 100,000 blocks, median of 3', '192 s', '42.5 s'],
];

// v0.6.5, two runs each: the mean of both.
const RESULTS_LIVE: [string, string, string, string][] = [
  ['getbalances while blocks arrive', 'Big wallet, median', '667 ms', '21.5 ms'],
  ['Written to disk, 12 new blocks', 'Big wallet, each block adds notes', '19.1 MB', '1.8 MB'],
  ['Written to disk, no new blocks', 'Big wallet at rest', '21.2 MB', '0 MB'],
];

const FEATURES = [
  { title: 'Bitcoin Core JSON-RPC', body: 'getnewaddress, getbalances, sendtoaddress, sendmany, listunspent, listsinceblock. Code written for bitcoind needs few changes.' },
  { title: 'Deposits and webhooks', body: 'One deposit address per customer, shielded or transparent, and a webhook when funds arrive and confirm.' },
  { title: 'Payouts that never pay twice', body: 'Send an Idempotency-Key and a retry returns the same transaction. Every send is logged before commit and rebroadcast until mined.' },
  { title: 'Batch payouts', body: 'zipherd_payout pays hundreds of recipients, splits them into transactions that fit and resumes after a crash.' },
  { title: 'Watch-only and offline signing', body: 'Run a viewing-key wallet on the server and sign with PCZT on a separate machine.' },
  { title: 'Works with your light server', body: 'Point compact_blocks at a lightwalletd, Zaino, ztreamer or Zinder next to your node: a 200,000-block first sync drops from ~27 s to ~10 s. Every range is checked against your node.' },
  { title: 'Familiar to zcashd users', body: 'z_sendmany, z_listunspent, z_shieldcoinbase, z_mergetoaddress and the other wallet calls pools and exchanges already use.' },
  { title: 'Sapling to Ironwood', body: 'zipherd_sweepsapling moves old Sapling notes into the Ironwood pool.' },
  { title: 'Many wallets, one server', body: 'Several wallets side by side, with ZIP 317 fees and NU8 support throughout.' },
];

function Eyebrow({ children, color }: { children: ReactNode; color?: string }) {
  return <p className="type-label uppercase text-muted" style={color ? { color } : undefined}>{children}</p>;
}

function Bars({ bars }: { bars: Bar[] }) {
  const max = Math.max(...bars.map(bar => bar.value));
  return <div className="flex flex-col gap-5">
    {bars.map(bar => <div key={bar.label}>
      <div className="flex items-baseline justify-between gap-4 text-sm">
        <span className={bar.ours ? 'text-primary' : 'text-secondary'}>{bar.label}</span>
        <span className="font-mono tabular-nums text-primary">{bar.display}</span>
      </div>
      <div className="mt-2 h-2 rounded-full bg-cipher-border-subtle">
        <div className={`h-2 rounded-full ${bar.ours ? '' : 'bg-muted/50'}`}
          style={{ width: `${Math.max(1.5, bar.value / max * 100)}%`, ...(bar.ours ? { background: gold, boxShadow: `0 0 14px rgb(var(--color-gold-rgb) / 0.45)` } : {}) }} />
      </div>
    </div>)}
  </div>;
}

function ComparisonCard({ item }: { item: Comparison }) {
  return <article className="rounded-2xl border border-cipher-border bg-cipher-card p-6 sm:p-8 flex flex-col gap-6">
    <Eyebrow>{item.eyebrow}</Eyebrow>
    <div>
      <p className="font-sans text-5xl sm:text-6xl font-medium tracking-tight leading-none tabular-nums" style={{ color: gold }}>{item.headline}</p>
      <h3 className="mt-3 font-sans text-xl text-primary">{item.caption}</h3>
      <p className="mt-2 text-sm text-secondary leading-relaxed">{item.detail}</p>
    </div>
    <div className="mt-auto"><Bars bars={item.bars} /></div>
  </article>;
}

function FlowBox({ kicker, title, body, accent }: { kicker: string; title: string; body?: string; accent?: string }) {
  return <div className="rounded-xl border bg-cipher-card px-5 py-4" style={{ borderColor: accent ?? 'var(--color-border)', boxShadow: accent ? `0 0 32px -8px ${accent}` : undefined }}>
    <p className="text-caption font-mono uppercase tracking-widest" style={{ color: accent ?? 'var(--color-text-muted)' }}>{kicker}</p>
    <p className="mt-1 font-sans text-lg text-primary">{title}</p>
    {body && <p className="mt-1 text-sm text-secondary">{body}</p>}
  </div>;
}

function Arrow({ label }: { label?: string }) {
  return <p className="py-2 text-center font-mono text-caption text-muted" aria-hidden="true">↓{label ? ` ${label}` : ''}</p>;
}

function Section({ id, eyebrow, title, intro, children }: { id: string; eyebrow: string; title: ReactNode; intro?: ReactNode; children: ReactNode }) {
  return <section aria-labelledby={id} className="mt-20 sm:mt-24">
    <Eyebrow><span className="opacity-50" aria-hidden="true">{'>'}</span> {eyebrow}</Eyebrow>
    <h2 id={id} className="mt-3 font-sans text-3xl sm:text-4xl font-medium tracking-tight text-primary text-balance max-w-3xl">{title}</h2>
    {intro && <p className="type-prose text-secondary mt-4 max-w-2xl">{intro}</p>}
    <div className="mt-8">{children}</div>
  </section>;
}

export default function ZipherdPage() {
  const base = getBaseUrl();
  const url = `${base}/zipherd`;
  const schema = {
    '@context': 'https://schema.org', '@graph': [
      { '@type': 'WebPage', '@id': `${url}#webpage`, url, name: 'zipherd', description: DESCRIPTION,
        isPartOf: { '@id': `${base}/#website` }, publisher: { '@id': 'https://zecblock.com/#organization' }, about: { '@id': `${url}#software` } },
      { '@type': 'SoftwareApplication', '@id': `${url}#software`, name: 'zipherd', applicationCategory: 'FinanceApplication',
        operatingSystem: 'Linux (x86_64, aarch64)', softwareVersion: RELEASE,
        license: ['https://opensource.org/licenses/MIT', 'https://www.apache.org/licenses/LICENSE-2.0'],
        url: REPO, downloadUrl: `${REPO}/releases`, isAccessibleForFree: true, description: DESCRIPTION },
    ],
  };

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 sm:py-12">
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(schema).replace(/</g, '\\u003c') }} />

      {/* Hero: the same grid and glow treatment as the post-quantum page and the launch images. */}
      <section className="relative overflow-hidden rounded-2xl border border-cipher-border bg-cipher-card px-5 py-10 sm:px-10 sm:py-14">
        <div aria-hidden="true" className="pointer-events-none absolute inset-0 opacity-[0.07]"
          style={{ backgroundImage: 'linear-gradient(currentColor 1px, transparent 1px), linear-gradient(90deg, currentColor 1px, transparent 1px)', backgroundSize: '28px 28px', maskImage: 'radial-gradient(ellipse at 85% 10%, black 10%, transparent 70%)', WebkitMaskImage: 'radial-gradient(ellipse at 85% 10%, black 10%, transparent 70%)' }} />
        <div aria-hidden="true" className="pointer-events-none absolute -top-48 -right-32 w-[34rem] h-[34rem] rounded-full blur-3xl opacity-20"
          style={{ background: `radial-gradient(circle, ${gold}, transparent 65%)` }} />
        <div className="relative grid gap-10 lg:grid-cols-[1.25fr_1fr] lg:items-center">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-3">
              <p className="type-label uppercase text-muted"><span className="opacity-50" aria-hidden="true">{'>'}</span> Wallet server</p>
              <span className="rounded border border-cipher-border px-2 py-0.5 font-mono text-caption text-secondary">v{RELEASE}</span>
            </div>
            <h1 className="mt-4 flex items-center gap-4 font-mono text-5xl sm:text-7xl font-medium tracking-tight text-primary">
              <span aria-hidden="true" className="inline-block h-8 w-8 sm:h-12 sm:w-12 shrink-0" style={{ background: gold }} />zipherd
            </h1>
            <p className="mt-5 font-sans text-xl sm:text-2xl text-primary leading-snug text-balance max-w-xl">The shielded Zcash wallet server.</p>
            <p className="type-prose text-secondary mt-4 max-w-xl">It runs next to your own node and speaks the same JSON-RPC as Bitcoin Core, so <code className="font-mono text-[0.9em]">bitcoind</code> integrations need few changes. Open source, built by Atmosphere Labs, the team behind ZecBlock.</p>
            <div className="mt-6 flex flex-wrap gap-2">
              {['Bitcoin Core JSON-RPC', 'NU8 ready', 'Post-quantum (Bonsai)', 'Apache-2.0 / MIT'].map(chip =>
                <span key={chip} className="rounded-full border border-cipher-border bg-cipher-bg px-3 py-1 font-mono text-caption text-secondary">{chip}</span>)}
            </div>
            <div className="mt-8 flex flex-wrap gap-3">
              <a href={REPO} target="_blank" rel="noopener noreferrer" className="btn btn-primary btn-md">Source on GitHub ↗</a>
              <a href="#install" className="btn btn-secondary btn-md">Install</a>
            </div>
          </div>
          <dl className="grid gap-0 min-w-0">
            {[
              { value: '25×', label: 'faster to sync a wallet with 37,000 notes' },
              { value: '19.5 ms', label: 'balance query on 37,000 notes' },
              { value: '813 MB', label: 'at rest on that wallet, 38% less' },
            ].map(stat => <div key={stat.value} className="border-t border-cipher-border py-5 first:border-t-0 lg:first:border-t">
              <dd className="font-sans text-4xl sm:text-5xl font-medium tracking-tight tabular-nums" style={{ color: gold }}>{stat.value}</dd>
              <dt className="mt-1 text-sm text-secondary">{stat.label}</dt>
            </div>)}
          </dl>
        </div>
      </section>
      <p className="mt-3 text-caption text-muted">Sync and query figures: zipherd v0.4.0 against the standard Zcash wallet server on the same server and Testnet node. Method below.</p>

      <Section id="speed" eyebrow="BENCHMARKS" title="Built for one wallet with tens of thousands of notes"
        intro="We tested with a big wallet: a watch-only copy of a real Testnet wallet with about 37,000 notes. zipherd reads blocks straight from your node, fetches large histories in bounded passes and keeps the witness trees a send needs in its store.">
        <div className="grid gap-4 md:grid-cols-2">
          {COMPARISONS.map(item => <ComparisonCard key={item.eyebrow} item={item} />)}
        </div>
      </Section>

      <Section id="fits" eyebrow="HOW_IT_FITS" title={<>No light wallet server needed</>}
        intro="lightwalletd, Zinder and ztreamer serve phone wallets and hold no keys. zipherd is the wallet itself: it holds keys and balances, reads your node directly and serves an API to your backend. Already run one of them next to your node? zipherd can use it to sync faster.">
        <div className="grid gap-8 lg:grid-cols-[1fr_1.2fr] lg:items-start">
          <div className="min-w-0">
            <FlowBox kicker="Your node" title="Zakura or Zebra" body="Downloads and checks every block." />
            <Arrow />
            <FlowBox kicker="Wallet server" title="zipherd" body="Keys, balances, deposits and payouts." accent={gold} />
            <Arrow label="JSON-RPC · webhooks" />
            <FlowBox kicker="Your backend" title="Your service" />
          </div>
          <div className="grid gap-3 sm:grid-cols-2 min-w-0">
            {FEATURES.map(item => <div key={item.title} className="rounded-xl border border-cipher-border bg-cipher-card p-5">
              <h3 className="font-sans text-sm font-medium text-primary">{item.title}</h3>
              <p className="mt-2 text-sm text-secondary leading-relaxed">{item.body}</p>
            </div>)}
          </div>
        </div>
      </Section>

      <Section id="post-quantum" eyebrow="POST_QUANTUM_CUSTODY" title={<>Move to <span style={{ color: pq }}>Bonsai</span> in one call</>}
        intro="From NU8 (block 3,685,000), move transparent funds to post-quantum Bonsai addresses. One transaction can sweep about 1,500 old transparent outputs.">
        <div className="grid gap-8 lg:grid-cols-[1.2fr_1fr] lg:items-center">
          <div className="min-w-0">
            <pre className="overflow-x-auto rounded-xl border border-cipher-border bg-cipher-card p-4 text-sm font-mono text-primary"><code>{`zipherd_pqsend "transparent" "<Bonsai address>" max
zipherd_pqsend "bonsai" "shield" max   # optional`}</code></pre>
            <p className="mt-4 text-sm text-secondary leading-relaxed max-w-xl">Bonsai keys use a custody profile that allows 2^28 signatures per key, for a server that signs all day. Like every other send, each call is idempotent, logged and rebroadcast.</p>
            <p className="mt-3 text-caption text-muted max-w-xl">Alpha: Bonsai follows Draft ZIPs (273 and 333) that may still change.</p>
          </div>
          <div className="min-w-0">
            <FlowBox kicker="From" title="Transparent coins" body="Old keys, public key on chain" />
            <Arrow />
            <FlowBox kicker="To" title="Bonsai address" body="Hash-based signatures" accent={pq} />
            <Arrow label="optional" />
            <FlowBox kicker="Or into" title="The shielded pool" />
          </div>
        </div>
      </Section>

      <Section id="voting" eyebrow="COINHOLDER_VOTING" title="Vote in coinholder polls from your terminal"
        intro="Pick your answers, check the ballot and confirm. Your coins never move, and your votes stay private: only the poll's totals are published.">
        <div className="grid gap-8 lg:grid-cols-[1.2fr_1fr] lg:items-start">
          <div className="min-w-0">
            <pre className="overflow-x-auto rounded-xl border border-cipher-border bg-cipher-card p-4 text-sm font-mono text-primary"><code>{`# list the open polls
zipherd vote
# read the first one
zipherd vote 1
# see your ballot, confirm, vote
zipherd vote 1 1,17=accept`}</code></pre>
            <p className="mt-4 text-sm text-secondary leading-relaxed max-w-xl">A proposal you do not name is skipped, and the ballot says so before you confirm. Add <code className="font-mono text-[0.9em]">others=reject</code> to answer the rest at once. A vote is final.</p>
            <p className="mt-3 text-sm text-secondary leading-relaxed max-w-xl">Scripts and agents can vote too: <code className="font-mono text-[0.9em]">--yes</code> casts without asking and needs an answer, or a skip, for every proposal.</p>
          </div>
          <ul className="grid gap-3 min-w-0 text-sm text-secondary leading-relaxed">
            {[
              ['Already voted elsewhere?', 'zipherd shows polls these coins voted in from another app or device, and refuses a second vote.'],
              ['Which coins count', 'Ironwood notes the wallet held at the poll\'s snapshot block.'],
              ['Over Tor', 'With a proxy set, every voting connection goes through it, so the voting service never sees your server\'s IP address.'],
            ].map(([title, body]) => <li key={title} className="rounded-xl border border-cipher-border bg-cipher-card p-5">
              <h3 className="font-sans font-medium text-primary">{title}</h3>
              <p className="mt-2">{body}</p>
            </li>)}
          </ul>
        </div>
        {getNetwork() === 'mainnet' && <p className="mt-4 text-sm text-secondary">See past and open polls on the <Link href="/governance" className="text-cipher-gold hover:underline">governance page</Link>.</p>}
      </Section>

      <Section id="results" eyebrow="ALL_RESULTS" title="Every number"
        intro={<>The zipherd v0.4.0 release against the latest release of the standard Zcash wallet server, one wallet at a time, on the same staging server, Testnet Zakura node and wallets (2026-12-16). Both synced the full chain through NU8. The last three rows are v0.6.5 on the same setup (2026-12-23).</>}>
        <div className="overflow-x-auto rounded-xl border border-cipher-border">
          <table className="w-full min-w-[36rem] text-sm">
            <thead><tr className="border-b border-cipher-border text-left text-caption font-mono uppercase tracking-widest text-muted">
              <th scope="col" className="px-4 py-3 font-normal">Measure</th>
              <th scope="col" className="px-4 py-3 font-normal text-right">Standard</th>
              <th scope="col" className="px-4 py-3 font-normal text-right">zipherd</th>
            </tr></thead>
            <tbody>
              {[...RESULTS, ...RESULTS_LIVE].map(([measure, detail, theirs, ours]) => (
                <tr key={`${measure}-${detail}`} className="border-b border-cipher-border-subtle last:border-0 align-top">
                  <th scope="row" className="px-4 py-3 text-left font-normal font-sans">
                    <span className="text-primary">{measure}</span>
                    <span className="block text-caption text-muted mt-0.5">{detail}</span>
                  </th>
                  <td className="px-4 py-3 text-right font-mono tabular-nums text-secondary whitespace-nowrap">{theirs}</td>
                  <td className="px-4 py-3 text-right font-mono tabular-nums whitespace-nowrap" style={{ color: gold }}>{ours}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="mt-3 text-caption text-muted max-w-2xl">The standard server peaks lower while syncing. zipherd&apos;s peak is about the same for any wallet size; on machines with less than 8 GiB of memory it switches to its low-memory mode, which peaked at about 1.8 GB in our tests, for a slower sync. At ready, its typical wallet showed 0.142 TAZ too much until its backlog finished 14 s later. Every zipherd run reached the same balance.</p>
      </Section>

      <Section id="install" eyebrow="INSTALL" title="Running in a few minutes"
        intro="Linux on x86_64 or aarch64 (glibc 2.35+), next to your own node with the transparent address index: Zakura 1.10.0 or newer, which Mainnet needs for NU8, or Zebra. Each release ships checksummed tarballs, build provenance attestations, an install script and a systemd unit.">
        <pre className="overflow-x-auto rounded-xl border border-cipher-border bg-cipher-card p-4 text-sm font-mono text-primary"><code>{`curl -fsSLO ${REPO}/releases/latest/download/install.sh
curl -fsSLO ${REPO}/releases/latest/download/SHA256SUMS
sha256sum --ignore-missing -c SHA256SUMS
sh install.sh --systemd --dry-run   # shows each step first
sh install.sh --systemd
zipherd init                        # create or restore the wallet`}</code></pre>
        <p className="mt-4 text-sm text-secondary">The <a href={`${REPO}#readme`} target="_blank" rel="noopener noreferrer" className="text-cipher-gold hover:underline">README ↗</a> covers configuration, every RPC method and upgrades.</p>
        <p className="mt-10 rounded-xl border border-cipher-border bg-cipher-card p-5 text-sm text-secondary max-w-2xl">zipherd is early software and has not had an independent security audit yet. Run it on Testnet, start with small amounts and talk to us before putting customer funds behind it.</p>
      </Section>
    </div>
  );
}
