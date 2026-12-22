import { articleFeed } from '@/lib/article-feed';
import { getAllResearch, researchIndex } from '@/lib/research';
import { getBaseUrl } from '@/lib/seo';

export const dynamic = 'force-static';

export function GET() {
  return articleFeed(`${getBaseUrl()}/research`, 'Zcash Research', researchIndex.description, getAllResearch());
}
