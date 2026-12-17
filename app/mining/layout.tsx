import { buildPageMetadata } from '@/lib/seo';

export const metadata = buildPageMetadata({
  title: 'Zcash Mining Statistics & Pool Distribution | ZecBlock',
  description: 'Explore Zcash hashrate, observed orphan rates, mining pool shares, block production, fees, and miner reward flows. Compare mining pools by quality score, blocks found and orphan rate.',
  path: '/mining',
  index: true,
  networks: ['mainnet'],
  imageAlt: 'ZecBlock Zcash mining statistics and pool distribution',
});

export default function MiningLayout({ children }: { children: React.ReactNode }) {
  return children;
}
