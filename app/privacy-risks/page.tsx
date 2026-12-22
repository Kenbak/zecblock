import { Suspense } from 'react';
import Link from 'next/link';
import { PageHeader } from '@/components/ui/SectionHeader';
import { RiskResultsSkeleton } from '@/components/privacy/RiskEvidence';
import { getBaseUrl } from '@/lib/seo';
import PrivacyRisksClient from './PrivacyRisksClient';

export default function PrivacyRisksPage() {
  const base = getBaseUrl();
  const schema = {
    '@context': 'https://schema.org', '@type': 'WebPage', '@id': `${base}/privacy-risks#webpage`,
    url: `${base}/privacy-risks`, name: 'Zcash Privacy Risk Analysis',
    description: 'Find ZEC that was shielded and withdrawn again in a way public data can link. Links are inferences, not proof of ownership.',
    isPartOf: { '@id': `${base}/#website` }, publisher: { '@id': 'https://zecblock.com/#organization' },
  };
  return <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 sm:py-12">
    <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(schema).replace(/</g, '\\u003c') }} />
    <PageHeader eyebrow="PRIVACY_ANALYSIS" title="Zcash Privacy Risk Analysis" subtitle="See where ZEC was shielded and withdrawn again in a way anyone can link." />
    <p className="mb-8 max-w-4xl text-sm text-secondary leading-relaxed">Withdrawing the exact amount you just shielded is the clearest giveaway. Each link below is an inference from public amounts and times, not proof that one person made both transactions. Wallets can also leave patterns of their own: see <Link href="/privacy/wallets" className="text-primary underline underline-offset-4">Wallet Signals</Link>.</p>
    <Suspense fallback={<RiskResultsSkeleton />}><PrivacyRisksClient /></Suspense>
  </div>;
}
