import Link from 'next/link';
import { buildPageMetadata } from '@/lib/seo';
import { PageHeader } from '@/components/ui';
import { DistributionSection } from '@/components/mining/DistributionSection';
import { HashrateShareSection } from '@/components/mining/HashrateShareSection';
import { MiningSoftwareSection } from '@/components/mining/MiningSoftwareSection';
import { MiningPageSchema } from '../mining-page-schema';

const TITLE = 'Zcash Mining Pool Concentration & Nakamoto Coefficient | ZecBlock';
const DESCRIPTION = 'Who finds Zcash blocks: share of blocks by mining pool and operator, the Nakamoto coefficient, each pool’s share over time, and the mining software markers in recent blocks.';

export const metadata = buildPageMetadata({
  title: TITLE, description: DESCRIPTION, path: '/mining/concentration', index: true, networks: ['mainnet'],
  imageAlt: 'ZecBlock Zcash mining pool concentration',
});

export default function MiningConcentrationPage() {
  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 sm:py-12 overflow-x-hidden">
      <MiningPageSchema path="/mining/concentration" name="Zcash mining pool concentration" description={DESCRIPTION} />
      <PageHeader eyebrow="MINING" eyebrowHref="/mining" title="Zcash mining pool concentration"
        subtitle="How block production is spread across Zcash mining pools and the companies behind them, how that changes day by day, and which node software miners report." />
      <DistributionSection />
      <HashrateShareSection />
      <MiningSoftwareSection />
      <nav aria-label="Related mining pages" className="grid sm:grid-cols-3 gap-3">
        {[
          { href: '/mining#ranking', title: 'Compare pools', text: 'Quality score, blocks found and orphan rate per pool.' },
          { href: '/mining/orphans', title: 'Orphan rate', text: 'Orphans by window, pool and day.' },
          { href: '/zodl', title: 'Miner reward destinations', text: 'Where each pool’s rewards go first.' },
        ].map(l => (
          <Link key={l.href} href={l.href} className="border border-cipher-border rounded-lg p-4 hover:bg-glass-3">
            <span className="text-sm font-mono">{l.title} →</span><span className="block mt-2 text-xs text-muted">{l.text}</span>
          </Link>
        ))}
      </nav>
    </div>
  );
}
