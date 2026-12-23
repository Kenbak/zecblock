import { getBaseUrl } from '@/lib/seo';

interface ArticleProps {
  path: string;
  title: string;
  description: string;
  published?: string;
  reviewed?: string;
  updated?: string;
  section: 'Research' | 'Newsletter';
}

export function ArticleSchema({ path, title, description, published, updated, reviewed, section }: ArticleProps) {
  const base = getBaseUrl();
  const url = base + path;
  const organization = { '@id': 'https://zecblock.com/#organization' };
  const modified = reviewed ?? updated;
  const schema = {
    '@context': 'https://schema.org',
    '@type': reviewed ? 'TechArticle' : 'Article',
    '@id': `${url}#article`,
    url,
    headline: title,
    description,
    ...(published && { datePublished: new Date(published).toISOString() }),
    ...(modified && { dateModified: new Date(modified).toISOString() }),
    inLanguage: 'en-US',
    image: `${base}/opengraph-image`,
    mainEntityOfPage: {
      '@type': 'WebPage',
      '@id': url,
      breadcrumb: {
        '@type': 'BreadcrumbList',
        itemListElement: [
          { '@type': 'ListItem', position: 1, name: section, item: `${base}/${section.toLowerCase()}` },
          { '@type': 'ListItem', position: 2, name: title, item: url },
        ],
      },
    },
    isPartOf: { '@id': `${base}/#website` },
    author: organization,
    publisher: organization,
  };
  return <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(schema).replace(/</g, '\\u003c') }} />;
}
