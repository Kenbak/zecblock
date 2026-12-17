import Link from 'next/link';
import { notFound } from 'next/navigation';
import { PageHeader } from '@/components/ui/SectionHeader';
import { Badge } from '@/components/ui/Badge';
import { CURRENCY, isMainnet, isTestnet } from '@/lib/config';
import { getApiUrl } from '@/lib/api-config';
import { readApiData } from '@/lib/api-client';
import { fetchWithDeadline, getServerRenderFetchTimeoutMs } from '@/lib/server-fetch';
import { buildPageMetadata, getBaseUrl } from '@/lib/seo';
import { buildQuantumReadiness, formatCompactZec } from '@/lib/quantum-readiness';
import { EXPOSED_PATH, parseExposedParams } from '@/lib/quantum-exposed';
import { ExposedHolders } from '../ExposedHolders';

const TITLE = 'Quantum-Exposed Zcash Addresses: Largest Balances | ZecBlock';
const DESCRIPTION = 'The largest transparent Zcash balances whose public key is already on-chain, ranked by size with entity labels and last activity. These are the coins a quantum computer could reach first.';

type SearchParams = Record<string, string | string[] | undefined>;
type Props = { searchParams: Promise<SearchParams> };

export async function generateMetadata({ searchParams }: Props) {
  const params = parseExposedParams(await searchParams);
  // Size filters and later pages point to the unfiltered first page and stay out of the index.
  const variant = !params || params.size !== '0' || params.page > 1;
  return buildPageMetadata({ title: TITLE, description: DESCRIPTION, path: EXPOSED_PATH, index: !variant, networks: ['mainnet', 'testnet'] });
}

/** The key summary is recomputed for each chain tip; give it a longer deadline when cold. */
const SUMMARY_TIMEOUT_MS = 4_000;

async function fetchSummary(): Promise<unknown> {
  try {
    const res = await fetchWithDeadline(`${getApiUrl()}/v1/transparent/exposed/summary`, { next: { revalidate: 300 } },
      Math.max(getServerRenderFetchTimeoutMs(), SUMMARY_TIMEOUT_MS));
    if (res.ok) return await readApiData(res);
  } catch {
    // Render without the summary line.
  }
  return null;
}

export default async function QuantumExposedPage({ searchParams }: Props) {
  if (!isMainnet && !isTestnet) notFound();
  const params = parseExposedParams(await searchParams);
  if (!params) notFound();

  const exposed = buildQuantumReadiness(null, await fetchSummary()).exposed;
  const networkName = isMainnet ? 'Mainnet' : 'Testnet';
  const base = getBaseUrl();
  const url = `${base}${EXPOSED_PATH}`;
  const parent = `${base}/quantum`;
  const schema = {
    '@context': 'https://schema.org', '@graph': [
      { '@type': 'WebPage', '@id': `${url}#webpage`, url, name: 'Quantum-exposed Zcash addresses', description: DESCRIPTION, isPartOf: { '@id': `${base}/#website` }, publisher: { '@id': 'https://zecblock.com/#organization' }, mainEntity: { '@id': `${url}#dataset` }, breadcrumb: { '@id': `${url}#breadcrumb` } },
      { '@type': 'Dataset', '@id': `${url}#dataset`, url, name: 'Zcash transparent addresses with an on-chain public key', description: `${networkName} transparent addresses whose public key has appeared on-chain, with their ${CURRENCY} balance, ranked by size.`, creator: { '@id': 'https://zecblock.com/#organization' }, isPartOf: { '@id': `${base}/#website` }, ...(exposed?.updatedAt ? { dateModified: exposed.updatedAt } : {}) },
      { '@type': 'BreadcrumbList', '@id': `${url}#breadcrumb`, itemListElement: [
        { '@type': 'ListItem', position: 1, name: 'Dashboard', item: `${base}/` },
        { '@type': 'ListItem', position: 2, name: 'Quantum readiness', item: parent },
        { '@type': 'ListItem', position: 3, name: 'Exposed addresses', item: url },
      ] },
    ],
  };

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 sm:py-12">
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(schema).replace(/</g, '\\u003c') }} />
      <PageHeader eyebrow="QUANTUM_READINESS" eyebrowHref="/quantum" title="Quantum-exposed addresses"
        subtitle={<>
          Spending from a transparent address puts its public key on-chain, and some keys appear directly in output scripts.
          A large enough quantum computer could derive the private key from it.
          {exposed && exposed.addresses !== null && <> On {networkName.toLowerCase()}, {exposed.addresses.toLocaleString('en-US')} addresses holding {formatCompactZec(exposed.addressZat)} {CURRENCY} are in that position.</>}
        </>}
        actions={<Badge color="muted" variant="subtle">{networkName}</Badge>} />

      <ExposedHolders key={`${params.size}-${params.page}`} variant="full" size={params.size} page={params.page} />

      <p className="mt-8 text-caption text-muted max-w-3xl">
        Post-quantum Bonsai signatures and Ironwood notes are how Zcash plans to protect these coins.{' '}
        <Link href="/quantum" className="text-primary hover:underline">Quantum readiness overview →</Link>
      </p>
    </div>
  );
}
