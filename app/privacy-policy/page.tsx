import { LegalPage } from '@/components/LegalPage';
import { privacyPolicy } from '@/lib/llms/legal';
import { buildPageMetadata } from '@/lib/seo';

export const metadata = buildPageMetadata({
  title: `${privacyPolicy.name} | ZecBlock`,
  description: privacyPolicy.description,
  path: privacyPolicy.path,
  networks: ['mainnet'],
});

export default function PrivacyPolicyPage() {
  return <LegalPage document={privacyPolicy} />;
}
