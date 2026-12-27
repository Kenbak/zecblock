import { getNetwork } from '@/lib/seo';
import { renderLlmsTxt } from '@/lib/llms/docs';
import { reviewedBallots, getLlmsRounds } from '@/lib/llms/governance';

// Refresh the ballot directory and scheduled research on mainnet.
export const dynamic = 'force-static';
export const revalidate = 600;

export async function GET() {
  if (getNetwork() !== 'mainnet') return new Response('Not found', { status: 404 });
  return new Response(renderLlmsTxt(await getLlmsRounds() ?? reviewedBallots), {
    headers: { 'Content-Type': 'text/plain; charset=utf-8' },
  });
}
