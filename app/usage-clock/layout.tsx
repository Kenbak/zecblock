import { buildPageMetadata } from '@/lib/seo';

export const metadata = buildPageMetadata({
  title: 'Zcash Usage Clock | ZecBlock',
  description: 'Explore Zcash\'s daily activity rhythm on a 24-hour clock and compare when transactions happen with where network nodes operate.',
  path: '/usage-clock',
  networks: ['mainnet'],
  index: true,
});

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
