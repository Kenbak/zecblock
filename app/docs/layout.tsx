import { buildPageMetadata } from '@/lib/seo';

export const metadata = buildPageMetadata({
  title: 'Zcash API Documentation | ZecBlock',
  description: 'Free Zcash REST API with no key: blocks, transactions, addresses, the mempool and shielded pools. Endpoint reference, curl examples, pagination and OpenAPI 3.1.',
  keywords: ['zecblock api', 'zcash api', 'zcash blockchain api', 'zcash rest api', 'ZEC api', 'zcash developer api', 'blockchain api documentation', 'zcash transaction api', 'zcash privacy api', 'zcash supply api', 'zcash shielded pool'],
  path: '/docs',
  networks: ['mainnet'],
  index: true,
});

export default function DocsLayout({ children }: { children: React.ReactNode }) {
  // RFC 8631: the machine-readable description of the API this page documents.
  return <>
    <link rel="service-desc" href="/openapi-v1.json" type="application/json" />
    {children}
  </>;
}
