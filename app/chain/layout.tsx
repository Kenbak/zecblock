import { buildPageMetadata } from '@/lib/seo';

export const metadata = buildPageMetadata({
  title: 'Zcash Crosslink Chain and Finality Certificates | ZecBlock',
  description: 'Monitor Crosslink proof-of-work blocks and the Trailing Finality Certificates (TFCs) that finalize them on the ZecBlock feature-network explorer.',
  path: '/chain',
  index: false,
  networks: ['crosslink-testnet'],
  imageAlt: 'ZecBlock Zcash Crosslink chain and finality certificates',
});

export default function ChainLayout({ children }: { children: React.ReactNode }) {
  return children;
}
