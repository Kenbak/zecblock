import Link from 'next/link';
import { ChartsClient } from './ChartsClient';
import { PageHeader } from '@/components/ui';
import { getBaseUrl } from '@/lib/seo';
import { isMainnet } from '@/lib/config';
import { loadPoolSummaryText } from '@/lib/pool-summary-server';

export const revalidate = 300;

const chartLink = (id: string, label: string) => <Link href={`/charts/${id}`} className="text-primary underline underline-offset-2">{label}</Link>;

export default async function ChartsPage() {
  const pools = isMainnet ? await loadPoolSummaryText() : null;
  const url=`${getBaseUrl()}/charts`;
  const description='Explore Zcash supply, shielded activity, mining, valuation and cross-chain data. Compare observations, inspect their limits and share a chart.';
  const schema={'@context':'https://schema.org','@type':'CollectionPage','@id':`${url}#webpage`,url,name:'Zcash Charts & Analytics',description,isPartOf:{'@id':`${getBaseUrl()}/#website`},publisher:{'@id':'https://zecblock.com/#organization'}};
  return <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 sm:py-12">
    <script type="application/ld+json" dangerouslySetInnerHTML={{__html:JSON.stringify(schema).replace(/</g,'\\u003c')}}/>
    <PageHeader eyebrow="CHART_LIBRARY" title="Zcash Charts & Analytics" subtitle={<>
      <p>{description}</p>
      {isMainnet && <p className="mt-3" data-testid="charts-popular">
        {pools ? `${pools.lead} ` : ''}Good places to start are {chartLink('pool-balances', 'how much ZEC sits in each shielded pool')}, {chartLink('shielded-supply', 'what share of the supply is shielded')}, {chartLink('fees', 'what transactions cost in fees')}, {chartLink('block-time', 'how quickly blocks arrive')} and {chartLink('network-hashrate', 'where the hashrate is heading')}.
      </p>}
    </>}/>
    <p className="-mt-4 mb-8 text-caption text-muted">Need a single headline number to post? <Link href="/cards" className="text-primary underline underline-offset-2">Browse live data cards</Link>.</p>
    <ChartsClient/>
  </div>;
}
