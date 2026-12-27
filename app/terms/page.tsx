import { LegalPage } from '@/components/LegalPage';
import { terms } from '@/lib/llms/legal';
import { buildPageMetadata } from '@/lib/seo';

export const metadata = buildPageMetadata({
  title: `${terms.name} | ZecBlock`,
  description: terms.description,
  path: terms.path,
  networks: ['mainnet'],
});

export default function TermsPage() {
  return <LegalPage document={terms} />;
}
