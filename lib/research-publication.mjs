import parser from 'next/dist/compiled/node-html-parser/index.js';

// Check the actual response, including its head. A redirect to a working page
// or a streamed 200 error shell does not establish that this article is live.
export async function verifyResearchArticle(slug, request = fetch) {
  const url = `https://zecblock.com/research/${slug}`;
  const response = await request(url, { redirect: 'manual', signal: AbortSignal.timeout(10_000) });
  if (response.status !== 200 || response.redirected || !/^text\/html\b/i.test(response.headers.get('content-type') ?? '')) {
    await response.body?.cancel();
    throw new Error(`expected a direct HTML 200, got HTTP ${response.status}`);
  }
  const html = parser.parse(await response.text());
  const links = html.querySelectorAll('link[rel="canonical"]');
  if (links.length !== 1 || links[0].getAttribute('href') !== url) {
    throw new Error(`expected one canonical pointing to ${url}`);
  }
  const robots = [
    response.headers.get('x-robots-tag'),
    ...html.querySelectorAll('meta[name="robots"],meta[name="googlebot"]').map(el => el.getAttribute('content')),
  ];
  if (robots.some(value => /\b(noindex|none)\b/i.test(value ?? ''))) throw new Error('page excludes indexing');
  const article = html.querySelector('article[data-research-slug]');
  if (article?.getAttribute('data-research-slug') !== slug || html.querySelectorAll('h1').length !== 1
    || !article.querySelector('h1')?.text.trim()) {
    throw new Error('missing article or heading');
  }
  return html;
}
