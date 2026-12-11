import { notFound, redirect } from 'next/navigation';
import { PageHeader } from '@/components/ui/SectionHeader';
import { Badge } from '@/components/ui/Badge';
import { CURRENCY } from '@/lib/config';
import { BONSAI_TESTNET_NAME, isBonsaiTestnet, isPrivateDevnet, tryPostQuantumHref } from '@/lib/network';
import { isTestnet } from '@/lib/config';
import { buildPageMetadata, getBaseUrl } from '@/lib/seo';
import { TryPostQuantum } from './TryPostQuantum';
import { EmbedSnippet } from './EmbedSnippet';

const TITLE = 'Send a Post-Quantum Zcash Transaction | ZecBlock';
const DESCRIPTION = `Create a Bonsai key in your browser, get test ${CURRENCY} from the ZecBlock faucet and sign a real post-quantum transaction on ${BONSAI_TESTNET_NAME}.`;

// Only networks where post-quantum (NU8) payments run: Bonsai Testnet and
// private Regtest devnets. Testnet child pages are noindex, follow by policy.
const available = () => isBonsaiTestnet() || isPrivateDevnet();

export function generateMetadata() {
  return buildPageMetadata({ title: TITLE, description: DESCRIPTION, path: '/try-post-quantum', index: false, networks: ['testnet'] });
}

const gold = 'rgb(var(--color-gold-rgb))';
const pq = 'rgb(var(--color-pq-rgb))';

function Point({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="rounded-xl border border-cipher-border bg-cipher-card p-5">
      <h3 className="font-sans text-sm font-medium text-primary">{title}</h3>
      <p className="mt-2 text-sm text-secondary leading-relaxed">{children}</p>
    </div>
  );
}

export default function TryPostQuantumPage() {
  // Public testnet has NU8 but no post-quantum faucet: send visitors to the
  // Bonsai Testnet's page (temporary, so it can come back here later).
  if (!available()) {
    if (isTestnet) redirect(tryPostQuantumHref());
    notFound();
  }
  const networkName = isBonsaiTestnet() ? BONSAI_TESTNET_NAME : (process.env.NEXT_PUBLIC_NETWORK_LABEL?.trim() || 'Testnet').replace(/\bDEVNET\b/, 'devnet');
  const base = getBaseUrl();
  const url = `${base}/try-post-quantum`;
  const schema = {
    '@context': 'https://schema.org', '@graph': [
      { '@type': 'WebPage', '@id': `${url}#webpage`, url, name: 'Send a post-quantum Zcash transaction', description: DESCRIPTION, isPartOf: { '@id': `${base}/#website` }, publisher: { '@id': 'https://zecblock.com/#organization' }, breadcrumb: { '@id': `${url}#breadcrumb` } },
      { '@type': 'BreadcrumbList', '@id': `${url}#breadcrumb`, itemListElement: [
        { '@type': 'ListItem', position: 1, name: 'Dashboard', item: `${base}/` },
        { '@type': 'ListItem', position: 2, name: 'Send a post-quantum transaction', item: url },
      ] },
    ],
  };

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 sm:py-12">
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(schema).replace(/</g, '\\u003c') }} />
      <PageHeader eyebrow="TRY_POST_QUANTUM" title="Send a post-quantum transaction"
        subtitle={`Signed in your browser with Bonsai, on ${networkName}.`}
        actions={<Badge color="muted" variant="subtle">{networkName}</Badge>} />

      <section className="relative overflow-hidden rounded-2xl border border-cipher-border bg-cipher-card px-5 py-8 sm:px-10 sm:py-12 mb-8">
        <div aria-hidden="true" className="pointer-events-none absolute inset-0 opacity-[0.07]"
          style={{ backgroundImage: 'linear-gradient(currentColor 1px, transparent 1px), linear-gradient(90deg, currentColor 1px, transparent 1px)', backgroundSize: '28px 28px', maskImage: 'radial-gradient(ellipse at 85% 10%, black 10%, transparent 70%)', WebkitMaskImage: 'radial-gradient(ellipse at 85% 10%, black 10%, transparent 70%)' }} />
        <div aria-hidden="true" className="pointer-events-none absolute -top-40 -right-24 w-[30rem] h-[30rem] rounded-full blur-3xl opacity-20"
          style={{ background: `radial-gradient(circle, ${pq}, transparent 65%)` }} />
        <div aria-hidden="true" className="pointer-events-none absolute -bottom-48 -left-24 w-[26rem] h-[26rem] rounded-full blur-3xl opacity-10"
          style={{ background: `radial-gradient(circle, ${gold}, transparent 65%)` }} />
        <div className="relative">
          <TryPostQuantum networkName={networkName} intro={
            <>
              <p className="type-label uppercase mb-4 text-cipher-pq">Bonsai · NU8 · in your browser</p>
              <p className="font-sans text-3xl sm:text-[2.75rem] font-semibold tracking-tight text-primary leading-[1.1]">
                Sign a <span className="text-cipher-pq">post&#8209;quantum</span> transaction.
              </p>
              <p className="type-prose text-secondary mt-4 max-w-xl">
                Make a Bonsai key, get test {CURRENCY} from the ZecBlock faucet and send it with a hash-based signature that quantum computers are not known to break. It takes about a minute, and the key never leaves this tab.
              </p>
            </>
          } />
        </div>
      </section>

      <div className="grid gap-4 md:grid-cols-3 mb-8">
        <Point title="Your key stays here">
          The key is made from random bytes in WebAssembly in this tab. Only the signed transaction is sent, through ZecBlock’s API to the node.
        </Point>
        <Point title="Hashes, not curves">
          Bonsai signs with BLAKE2 hash trees instead of elliptic curves. Signatures are {(7812).toLocaleString('en-US')} bytes instead of about 72.
        </Point>
        <Point title="Test coins, recycled">
          {CURRENCY} has no value. By default the coins go back to the faucet, so the next person can use them.
        </Point>
      </div>

      <EmbedSnippet />

      <p className="text-caption text-muted mt-8">
        Bonsai is research software proposed for Zcash NU8 and has not been independently reviewed. {BONSAI_TESTNET_NAME} can be reset.
      </p>
    </div>
  );
}
