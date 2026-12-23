import { NextResponse } from 'next/server';

function escapeXml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

interface FeedItem {
  slug: string;
  title: string;
  summary: string;
  published?: string;
}

export function articleFeed(url: string, title: string, description: string, items: FeedItem[]) {
  const rss = `<?xml version="1.0" encoding="UTF-8"?>
<?xml-stylesheet type="text/xsl" href="/rss-style.xsl"?>
<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">
  <channel>
    <title>${escapeXml(title)}</title>
    <description>${escapeXml(description)}</description>
    <link>${escapeXml(url)}</link>
    <atom:link href="${escapeXml(`${url}/rss`)}" rel="self" type="application/rss+xml"/>
    <language>en</language>
    <lastBuildDate>${new Date().toUTCString()}</lastBuildDate>
    <docs>https://www.rssboard.org/rss-specification</docs>
    <generator>ZecBlock</generator>${items
      .map(
        (n) => `
    <item>
      <title>${escapeXml(n.title)}</title>
      <description>${escapeXml(n.summary)}</description>
      <link>${escapeXml(`${url}/${encodeURIComponent(n.slug)}`)}</link>
      <guid isPermaLink="true">${escapeXml(`${url}/${encodeURIComponent(n.slug)}`)}</guid>
      ${n.published ? `<pubDate>${new Date(n.published).toUTCString()}</pubDate>` : ''}
    </item>`
      )
      .join('')}
  </channel>
</rss>`;

  return new NextResponse(rss, {
    headers: {
      'Content-Type': 'application/xml; charset=utf-8',
      'Cache-Control': 'public, max-age=3600, s-maxage=3600',
    },
  });
}
