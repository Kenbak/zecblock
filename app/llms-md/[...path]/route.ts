import { getDiscoverableResearch } from '@/lib/research';
import { getNetwork } from '@/lib/seo';
import { SITE_URL, findLlmsDoc, getLlmsDocs } from '@/lib/llms/docs';
import { markdownRouteSegments } from '@/lib/llms/paths';

// Markdown version of each page, reached at the page URL plus `.md` through a
// rewrite in next.config.ts. Allow scheduled articles to appear after
// the build. Unknown paths still return 404. Mainnet only.
export const dynamic = 'force-static';
export const revalidate = 600;
export const dynamicParams = true;

export function generateStaticParams() {
  if (getNetwork() !== 'mainnet') return [];
  return getLlmsDocs().map(doc => ({ path: markdownRouteSegments(doc.markdownPath) }));
}

export async function GET(_request: Request, { params }: { params: Promise<{ path: string[] }> }) {
  const { path } = await params;
  if (getNetwork() !== 'mainnet') return new Response('Not found', { status: 404 });
  const articles = path[0] === 'research'
    ? await getDiscoverableResearch(path.length === 2 ? path[1] : undefined)
    : undefined;
  const doc = findLlmsDoc(`/${path.join('/')}.md`, articles);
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
