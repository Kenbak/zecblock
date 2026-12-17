import { getBaseUrl } from '@/lib/seo';

/** WebPage JSON-LD for a mining route, connected to the site's shared WebSite entity. */
export function MiningPageSchema({ path, name, description }: { path: string; name: string; description: string }) {
  const base = getBaseUrl();
  const url = `${base}${path}`;
  const schema = {
    '@context': 'https://schema.org', '@type': 'WebPage', '@id': `${url}#webpage`, url, name, description,
    isPartOf: { '@id': `${base}/#website` },
    ...(path !== '/mining' ? { breadcrumb: { '@type': 'BreadcrumbList', itemListElement: [
      { '@type': 'ListItem', position: 1, name: 'Mining', item: `${base}/mining` },
      { '@type': 'ListItem', position: 2, name, item: url },
    ] } } : {}),
  };
  return <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(schema).replace(/</g, '\\u003c') }} />;
}
