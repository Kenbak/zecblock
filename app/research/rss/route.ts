import { articleFeed } from '@/lib/article-feed';
import { getDiscoverableResearch, researchIndex } from '@/lib/research';
import { getBaseUrl } from '@/lib/seo';

export const dynamic = 'force-static';
export const revalidate = 600;

export async function GET() {
  return articleFeed(`${getBaseUrl()}/research`, 'Zcash Research', researchIndex.description, await getDiscoverableResearch());
}
