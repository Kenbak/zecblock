import { getDiscoverableResearch } from '@/lib/research';
import { getNetwork } from '@/lib/seo';
import { renderLlmsFull } from '@/lib/llms/docs';
import { reviewedBallots, getLlmsRounds } from '@/lib/llms/governance';

// Refresh the ballot directory and scheduled research on mainnet.
export const dynamic = 'force-static';
export const revalidate = 600;

export async function GET() {
  if (getNetwork() !== 'mainnet') return new Response('Not found', { status: 404 });
  const [articles, rounds] = await Promise.all([getDiscoverableResearch(), getLlmsRounds()]);
  return new Response(renderLlmsFull(articles, rounds ?? reviewedBallots), {
    headers: {
      'Content-Type': 'text/plain; charset=utf-8',
      Link: '<https://zecblock.com/llms.txt>; rel="describedby"',
    },
  });
}
