import Link from 'next/link';
import { buildPageMetadata } from '@/lib/seo';
import { PageHeader } from '@/components/ui';
import { OrphanRateSection } from '@/components/mining/OrphanRateSection';
import { ObservationLagSection } from '@/components/mining/ObservationLagSection';
import { OrphanHeatStrip } from '@/components/mining/OrphanHeatStrip';
import { MiningPageSchema } from '../mining-page-schema';

const TITLE = 'Zcash Orphan Rate: Orphaned Blocks by Pool and Day | ZecBlock';
const DESCRIPTION = 'How often Zcash blocks lose the race to a competing block: daily observed orphan rate, 24h to 30d and before/since NU7 windows, per-pool orphans and late blocks, and header time vs first seen.';

export const metadata = buildPageMetadata({
  title: TITLE, description: DESCRIPTION, path: '/mining/orphans', index: true, networks: ['mainnet'],
  imageAlt: 'ZecBlock Zcash orphan rate by pool and day',
});

export default function MiningOrphansPage() {
  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 sm:py-12 overflow-x-hidden">
      <MiningPageSchema path="/mining/orphans" name="Zcash orphan rate" description={DESCRIPTION} />
      <PageHeader eyebrow="MINING" eyebrowHref="/mining" title="Zcash orphan rate"
        subtitle="How often a Zcash block loses the race to a competing block, measured by ZecBlock's observer nodes. Compare time windows and pools, and see how quickly each pool's blocks reach us." />
      <OrphanRateSection />
      <OrphanHeatStrip />
      <ObservationLagSection />
      <nav aria-label="Related mining pages" className="grid sm:grid-cols-3 gap-3">
        {[
          { href: '/mining#ranking', title: 'Compare pools', text: 'Quality score, blocks found and orphan rate per pool.' },
          { href: '/reorgs', title: 'Forks & orphaned blocks', text: 'Each observed reorg and competing block.' },
          { href: '/mining/concentration', title: 'Pool concentration', text: 'Who finds the blocks, over time.' },
        ].map(l => (
          <Link key={l.href} href={l.href} className="border border-cipher-border rounded-lg p-4 hover:bg-glass-3">
            <span className="text-sm font-mono">{l.title} →</span><span className="block mt-2 text-xs text-muted">{l.text}</span>
          </Link>
        ))}
      </nav>
    </div>
  );
}
