import Link from 'next/link';
import { getAllResearch, researchDate, researchIndex } from '@/lib/research';
import { buildPageMetadata, getBaseUrl } from '@/lib/seo';

const articles = getAllResearch();

export const metadata = buildPageMetadata({
  ...researchIndex,
  networks: ['mainnet'],
  index: articles.length > 0,
  imageAlt: 'Zcash Research on ZecBlock',
});

export default function ResearchPage() {
  const base = getBaseUrl();
  const url = base + researchIndex.path;
  const schema = {
    '@context': 'https://schema.org',
    '@type': 'CollectionPage',
    '@id': `${url}#webpage`,
    url,
    name: 'Zcash Research',
    description: researchIndex.description,
    isPartOf: { '@id': `${base}/#website` },
    hasPart: articles.map(({ slug }) => ({ '@id': `${url}/${slug}#article` })),
  };

  return (
    <div className="max-w-3xl mx-auto px-4 sm:px-6 py-16 sm:py-24">
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(schema).replace(/</g, '\\u003c') }} />
      <h1 className="type-page text-primary mb-6">Zcash Research</h1>
      <p className="text-lg text-secondary leading-relaxed">{researchIndex.description}</p>
      <Link prefetch={false} className="inline-block mt-5 text-sm font-mono text-cipher-gold hover:underline" href="/research/rss">Subscribe via RSS</Link>
      {articles.length ? (
        <ul className="mt-10 space-y-4">
          {articles.map(article => (
            <li key={article.slug}>
              <Link className="card block p-6 group hover:border-cipher-gold/30" href={`/research/${article.slug}`}>
                <time dateTime={article.published} className="text-xs font-mono text-muted">{researchDate(article.published)}</time>
                <h2 className="my-2 text-xl font-semibold text-primary group-hover:text-cipher-gold">{article.title}</h2>
                <p className="text-secondary leading-relaxed">{article.summary}</p>
              </Link>
            </li>
          ))}
        </ul>
      ) : (
        <p className="mt-10 border-t border-cipher-yellow/15 pt-6 text-secondary">
          No research articles have been published yet. Read the latest <Link className="text-cipher-gold underline" href="/newsletter">Zcash Weekly</Link>.
        </p>
      )}
    </div>
  );
}
