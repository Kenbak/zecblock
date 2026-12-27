import { getDiscoverableResearch } from '@/lib/research';
import { getNetwork } from '@/lib/seo';
import { SITE_URL, findLlmsDoc, getLlmsDocs } from '@/lib/llms/docs';
import { markdownRouteSegments } from '@/lib/llms/paths';
import { reviewedBallots, getLlmsRounds, needsBallotDirectory } from '@/lib/llms/governance';
import { grantRedirects } from '@/lib/governance';

// Markdown version of each page, reached at the page URL plus `.md` through a
// rewrite in next.config.ts. Allow scheduled articles to appear after
// the build. Unknown paths still return 404. Mainnet only.
export const dynamic = 'force-static';
export const revalidate = 600;
export const dynamicParams = true;

export async function generateStaticParams() {
  if (getNetwork() !== 'mainnet') return [];
  const rounds = await getLlmsRounds() ?? reviewedBallots;
  return getLlmsDocs(undefined, rounds).map(doc => ({ path: markdownRouteSegments(doc.markdownPath) }));
}

export async function GET(_request: Request, { params }: { params: Promise<{ path: string[] }> }) {
  const { path } = await params;
  if (getNetwork() !== 'mainnet') return new Response('Not found', { status: 404 });
  const articles = path[0] === 'research'
    ? await getDiscoverableResearch(path.length === 2 ? path[1] : undefined)
    : undefined;
  const page = `/${path.join('/')}`;
  const directory = needsBallotDirectory(page) ? await getLlmsRounds() : [];
  const rounds = directory ?? reviewedBallots;
  const redirect = rounds.length && grantRedirects(rounds).get(page);
  if (redirect) return Response.redirect(`${SITE_URL}${redirect}.md`, 308);
  const doc = findLlmsDoc(`${page}.md`, articles, rounds);
  if (!doc && !directory) {
    return new Response('Voting directory temporarily unavailable', {
      status: 503, headers: { 'Cache-Control': 'no-store', 'Retry-After': '60', 'X-Robots-Tag': 'noindex' },
    });
  }
  if (!doc) return new Response('Not found', { status: 404 });
  // The HTML page is canonical; shared data page types have no single page.
  const links = [`<${SITE_URL}/llms.txt>; rel="describedby"`];
  if (!doc.path.endsWith('/') || doc.path === '/') links.unshift(`<${SITE_URL}${doc.path}>; rel="canonical"`);
  return new Response(doc.markdown, {
    headers: {
      'Content-Type': 'text/markdown; charset=utf-8',
      Link: links.join(', '),
    },
  });
}
