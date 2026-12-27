import type { Metadata } from 'next';

/** Use the page's existing absolute canonical and copy for its JSON-LD identity. */
export function PageSchema({ metadata, type = 'WebPage' }: {
  metadata: Metadata;
  type?: 'WebPage' | 'CollectionPage';
}) {
  const url = metadata.alternates?.canonical;
  const { title, description } = metadata;
  if (typeof url !== 'string' || typeof title !== 'string' || !description) return null;
  const page = {
    '@context': 'https://schema.org',
    '@type': type,
    '@id': url + '#webpage',
    url,
    name: title.replace(/ \| ZecBlock$/, ''),
    description,
    isPartOf: { '@id': new URL('/#website', url).href },
    publisher: { '@id': 'https://zecblock.com/#organization' },
  };
  return <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(page).replace(/</g, '\\u003c') }} />;
}
