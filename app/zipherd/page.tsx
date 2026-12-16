import type { ReactNode } from 'react';
import { PageHeader } from '@/components/ui/SectionHeader';
import { Badge } from '@/components/ui/Badge';
import { buildPageMetadata, getBaseUrl } from '@/lib/seo';

// Product page for zipherd, Atmosphere Labs' wallet server. Static content:
// the figures come from the v0.2.0 benchmark run of 2026-12-15 (wiki
// benchmarks/zipherd-v0.2.0-2026-12-15); update them together with RELEASE.
const RELEASE = '0.3.0';
const REPO = 'https://github.com/atmospherelabs-dev/zipher-server';
const TITLE = 'zipherd: Zcash Wallet Server for Exchanges and Mining Pools | ZecBlock';
const DESCRIPTION = 'zipherd is an open-source shielded Zcash wallet server with a Bitcoin Core style JSON-RPC API, for exchanges, custodians and mining pools. Benchmarks, requirements and install.';

export const metadata = buildPageMetadata({
  title: TITLE, description: DESCRIPTION, path: '/zipherd', index: true, networks: ['mainnet'],
  imageAlt: 'zipherd, a Zcash wallet server for exchanges and mining pools',
});

const HEADLINE = [
  { label: 'Pool wallet ready', value: '165 s', hint: '~36,000 notes, ~1M payouts in history' },
  { label: 'Balance query', value: '19 ms', hint: 'getbalances median, same wallet' },
  { label: 'Typical wallet ready', value: '44 s', hint: '100,000 blocks of history' },
  { label: 'Memory at rest', value: '1.06 GB', hint: 'pool wallet, low-memory setting' },
];

const BENCH: { measure: string; detail?: string; normal: string; low: string }[] = [
  { measure: 'Sync until ready', detail: 'Pool wallet: ~36,000 notes, birthday 4,134,000', normal: '164.8 s', low: '206.4 s' },
  { measure: 'Peak memory during sync', detail: 'Pool wallet', normal: '2.98 GB', low: '2.02 GB' },
  { measure: 'Memory at rest', detail: 'Pool wallet, 10 minutes after ready', normal: '1,229 MB', low: '1,057 MB' },
  { measure: 'getbalances / getwalletinfo', detail: 'Median', normal: '18.8 / 23.4 ms', low: '18.7 / 21.9 ms' },
  { measure: 'z_listunspent, all 36,000 notes', detail: 'Median', normal: '1.04 s', low: '0.89 s' },
  { measure: 'Store on disk', detail: 'Wallet data 264 MB, payment event log 589 MB', normal: '854 MB', low: '854 MB' },
  { measure: 'Sync until balance is final', detail: 'Typical wallet: 100,000 blocks, median of 3', normal: '44.1 s', low: '57.7 s' },
  { measure: 'Memory, peak / at rest', detail: 'Typical wallet', normal: '2,972 / 577 MB', low: '2,065 / 391 MB' },
];

const FOR_WHOM = [
  { title: 'Exchanges and custodians', body: 'One deposit address per customer, shielded or transparent, with webhooks when funds arrive and confirm. Payouts take an idempotency key, so a retried request never pays twice.' },
  { title: 'Mining pools', body: 'Built and tuned on a real pool wallet with about a million coinbase payouts. Batch payouts to many miners in one call, with fees set by ZIP 317.' },
  { title: 'Payment backends', body: 'Watch-only wallets from a viewing key, and PCZT for signing on a separate offline machine. Several wallets run in one server.' },
];

const LAYERS = [
  { layer: 'Node', examples: 'Zakura, Zebra', job: 'Downloads and checks every block.' },
  { layer: 'Light wallet server', examples: 'lightwalletd, Zinder, ztreamer, Zaino', job: 'Trims blocks for phone and light wallets. Holds no keys.' },
  { layer: 'Wallet', examples: 'phone wallets, zipherd', job: 'Holds keys and balances. zipherd reads your own node directly and serves an API to your backend.' },
];

function Section({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <section aria-labelledby={id} className="mt-12">
      <h2 id={id} className="font-sans text-lg font-medium text-primary mb-4">{title}</h2>
      {children}
    </section>
  );
}

export default function ZipherdPage() {
  const base = getBaseUrl();
  const url = `${base}/zipherd`;
  const schema = {
    '@context': 'https://schema.org', '@graph': [
      { '@type': 'WebPage', '@id': `${url}#webpage`, url, name: 'zipherd', description: DESCRIPTION,
        isPartOf: { '@id': `${base}/#website` }, publisher: { '@id': 'https://zecblock.com/#organization' }, about: { '@id': `${url}#software` } },
      { '@type': 'SoftwareApplication', '@id': `${url}#software`, name: 'zipherd', applicationCategory: 'FinanceApplication',
        operatingSystem: 'Linux (x86_64, aarch64)', softwareVersion: RELEASE, license: ['https://opensource.org/licenses/MIT', 'https://www.apache.org/licenses/LICENSE-2.0'],
        url: REPO, downloadUrl: `${REPO}/releases`, isAccessibleForFree: true, description: DESCRIPTION },
    ],
  };

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 sm:py-12">
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(schema).replace(/</g, '\\u003c') }} />
      <PageHeader eyebrow="WALLET_SERVER" title="zipherd"
        subtitle={<>A shielded Zcash wallet server for exchanges, custodians and mining pools. It runs next to your own node and speaks the same JSON-RPC as Bitcoin Core, so existing <code className="font-mono text-[0.9em]">bitcoind</code> integrations need few changes. Open source, built by Atmosphere Labs, the team behind ZecBlock.</>}
        actions={<Badge color="muted" variant="subtle">v{RELEASE}</Badge>} />

      <div className="flex flex-wrap gap-3">
        <a href={REPO} target="_blank" rel="noopener noreferrer" className="btn btn-primary btn-md">Source on GitHub ↗</a>
        <a href={`${REPO}/releases/latest`} target="_blank" rel="noopener noreferrer" className="btn btn-secondary btn-md">Latest release ↗</a>
      </div>

      <dl className="mt-10 grid grid-cols-2 gap-3 lg:grid-cols-4">
        {HEADLINE.map(item => (
          <div key={item.label} className="rounded-xl border border-cipher-border bg-cipher-card p-4">
            <dt className="text-caption font-mono uppercase tracking-widest text-muted">{item.label}</dt>
            <dd className="mt-2 font-mono text-2xl text-primary tabular-nums">{item.value}</dd>
            <dd className="mt-1 text-caption text-secondary">{item.hint}</dd>
          </div>
        ))}
      </dl>
      <p className="mt-3 text-caption text-muted">Measured on Testnet with the full NU8 chain, Zakura 1.10.0 on the same server. Method and full results below.</p>

      <Section id="who" title="Who it is for">
        <div className="grid gap-4 md:grid-cols-3">
          {FOR_WHOM.map(item => (
            <div key={item.title} className="rounded-xl border border-cipher-border bg-cipher-card p-5">
              <h3 className="font-sans text-sm font-medium text-primary">{item.title}</h3>
              <p className="mt-2 text-sm text-secondary leading-relaxed">{item.body}</p>
            </div>
          ))}
        </div>
      </Section>

      <Section id="where" title="Where it fits">
        <p className="type-prose text-secondary max-w-2xl mb-4">Zcash software comes in layers. zipherd is a wallet, not an indexer or a light wallet server: it skips that middle layer and reads your node directly, which is what makes large wallets fast.</p>
        <div className="overflow-x-auto rounded-xl border border-cipher-border">
          <table className="w-full min-w-[36rem] text-sm">
            <thead><tr className="border-b border-cipher-border text-left text-caption font-mono uppercase tracking-widest text-muted">
              <th scope="col" className="px-4 py-3 font-normal">Layer</th><th scope="col" className="px-4 py-3 font-normal">Examples</th><th scope="col" className="px-4 py-3 font-normal">Job</th>
            </tr></thead>
            <tbody>
              {LAYERS.map(row => (
                <tr key={row.layer} className="border-b border-cipher-border-subtle last:border-0">
                  <th scope="row" className="px-4 py-3 text-left font-medium text-primary">{row.layer}</th>
                  <td className="px-4 py-3 text-secondary">{row.examples}</td>
                  <td className="px-4 py-3 text-secondary">{row.job}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Section>

      <Section id="benchmarks" title="Benchmarks">
        <p className="type-prose text-secondary max-w-2xl mb-4">Release v0.2.0 on 2026-12-15, one wallet at a time, on one staging server next to Zakura 1.10.0 on Testnet, synced across the NU8 activation. Later releases (0.2.1–0.3.0) did not change sync speed. The low-memory column is the <code className="font-mono text-[0.9em]">sync_memory = &quot;low&quot;</code> setting.</p>
        <div className="overflow-x-auto rounded-xl border border-cipher-border">
          <table className="w-full min-w-[36rem] text-sm">
            <thead><tr className="border-b border-cipher-border text-left text-caption font-mono uppercase tracking-widest text-muted">
              <th scope="col" className="px-4 py-3 font-normal">Measure</th>
              <th scope="col" className="px-4 py-3 font-normal text-right">Default</th>
              <th scope="col" className="px-4 py-3 font-normal text-right">Low memory</th>
            </tr></thead>
            <tbody>
              {BENCH.map(row => (
                <tr key={`${row.measure}-${row.detail}`} className="border-b border-cipher-border-subtle last:border-0 align-top">
                  <th scope="row" className="px-4 py-3 text-left font-normal">
                    <span className="text-primary">{row.measure}</span>
                    {row.detail && <span className="block text-caption text-muted mt-0.5">{row.detail}</span>}
                  </th>
                  <td className="px-4 py-3 text-right font-mono tabular-nums text-primary whitespace-nowrap">{row.normal}</td>
                  <td className="px-4 py-3 text-right font-mono tabular-nums text-secondary whitespace-nowrap">{row.low}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="mt-3 text-caption text-muted max-w-2xl">The pool wallet is a watch-only copy of a real Testnet mining pool wallet. Most of its store is the log of about a million payment events; the optional <code className="font-mono">events_retention_days</code> setting trims it. Every run reached the same balance.</p>
      </Section>

      <Section id="install" title="Requirements and install">
        <ul className="type-prose text-secondary max-w-2xl list-disc pl-5 space-y-1.5">
          <li>Linux on x86_64 or aarch64, glibc 2.35 or newer (Ubuntu 22.04+, Debian 12+).</li>
          <li>Your own node with the transparent address index: Zakura 1.10.0 or newer, which Mainnet needs for NU8 at block 3,685,000, or Zebra.</li>
          <li>Each release ships tarballs, <code className="font-mono text-[0.9em]">SHA256SUMS</code>, build provenance attestations, an install script and a systemd unit.</li>
        </ul>
        <pre className="mt-4 overflow-x-auto rounded-xl border border-cipher-border bg-cipher-card p-4 text-sm font-mono text-primary"><code>{`curl -fsSLO ${REPO}/releases/latest/download/install.sh
curl -fsSLO ${REPO}/releases/latest/download/SHA256SUMS
sha256sum --ignore-missing -c SHA256SUMS
sh install.sh --systemd --dry-run   # shows each step first
sh install.sh --systemd`}</code></pre>
        <p className="mt-3 text-sm text-secondary">Then create or restore the wallet with <code className="font-mono text-[0.9em]">zipherd init</code>. The <a href={`${REPO}#readme`} target="_blank" rel="noopener noreferrer" className="text-cipher-gold hover:underline">README ↗</a> covers configuration, the RPC methods and upgrades.</p>
      </Section>

      <p className="mt-12 text-caption text-muted max-w-2xl">zipherd is early software and has not had an independent security audit. Test it with small amounts before trusting it with customer funds.</p>
    </div>
  );
}
