import { getBaseUrl } from '@/lib/seo';
import { PageAbout } from '@/components/HomeAbout';

export default function ExchangesLayout({ children }: { children: React.ReactNode }) {
  const base = getBaseUrl();
  const url = `${base}/exchanges`;
  const schema = {
    '@context': 'https://schema.org',
    '@type': 'WebPage',
    '@id': `${url}#webpage`,
    url,
    name: 'ZEC Exchange Flows: Deposits and Withdrawals',
    description: 'Daily ZEC deposits into and withdrawals out of labelled exchange wallets, by exchange, with the largest movements linked to their transactions.',
    isPartOf: { '@id': `${base}/#website` },
    mainEntity: {
      '@type': 'Dataset',
      '@id': `${url}#dataset`,
      name: 'Zcash exchange flows',
      description: 'Classified deposits into and withdrawals out of labelled transparent exchange and custody wallets on Zcash mainnet, in UTC days and exact zatoshis.',
      url,
      isAccessibleForFree: true,
      temporalCoverage: '2016-10-28/..',
      distribution: [{ '@type': 'DataDownload', encodingFormat: 'application/json', contentUrl: 'https://api.zecblock.com/v1/exchange-flows/daily' }],
    },
  };
  return (
    <>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(schema).replace(/</g, '\\u003c') }} />
      {children}
      <PageAbout path="/exchanges" />
    </>
  );
}
