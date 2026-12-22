import { getAllNewsletters } from '@/lib/newsletter';
import { articleFeed } from '@/lib/article-feed';

export async function GET() {
  const siteUrl = process.env.NEXT_PUBLIC_SITE_URL || 'https://zecblock.com';
  return articleFeed(
    `${siteUrl}/newsletter`,
    'ZecBlock Weekly',
    'Weekly Zcash intelligence — protocol updates, network stats, and privacy insights. RSS-first, with no email-open tracking.',
    getAllNewsletters().map(issue => ({ ...issue, published: issue.published ?? issue.date })),
  );
}
