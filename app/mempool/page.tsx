import { PageSchema } from '@/components/PageSchema';
import { buildPageMetadata } from '@/lib/seo';
import MempoolClient from './MempoolClient';

export const metadata = buildPageMetadata({
  title: 'Zcash Mempool: Pending Transactions | ZecBlock',
  description: 'Watch pending and unconfirmed Zcash transactions in real time, including transaction size, fee rate, and confirmation status.',
  keywords: ['zcash mempool', 'zcash pending transactions', 'zcash unconfirmed transactions', 'ZEC mempool', 'zcash transaction pool', 'zcash fee rate'],
  path: '/mempool',
});

export default function MempoolPage() {
  return (
    <>
      <PageSchema metadata={metadata} type="CollectionPage" />
      <MempoolClient />
    </>
  );
}
