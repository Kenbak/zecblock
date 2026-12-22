import { buildPageMetadata } from '@/lib/seo';
import { PageAbout } from '@/components/HomeAbout';

export const metadata = buildPageMetadata({
  title: 'Zcash Privacy Risk Analysis | ZecBlock',
  description: 'See Zcash deposits and withdrawals that public amounts and timing can link, plus unusual bursts of equal withdrawals. Links are inferences, not proof of ownership.',
  keywords: ['zcash privacy risk', 'zcash deshielding', 'zcash batch detection', 'zcash transaction analysis', 'zcash privacy intelligence', 'ZEC privacy scanner', 'zcash round trip detection'],
  path: '/privacy-risks',
  index: true,
  networks: ['mainnet'],
});

export default function PrivacyRisksLayout({ children }: { children: React.ReactNode }) {
  return <>{children}<PageAbout path="/privacy-risks" /></>;
}
