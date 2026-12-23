import { getNetwork } from '@/lib/seo';
import { renderLlmsTxt } from '@/lib/llms/docs';

// Regenerate to pick up scheduled research releases; mainnet only.
export const dynamic = 'force-static';
export const revalidate = 600;

export function GET() {
  if (getNetwork() !== 'mainnet') return new Response('Not found', { status: 404 });
  return new Response(renderLlmsTxt(), {
    headers: { 'Content-Type': 'text/plain; charset=utf-8' },
  });
}
