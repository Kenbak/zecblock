import Link from 'next/link';
import { getAllResearch, researchDate, researchIndex, type ResearchArticle } from '@/lib/research';
import { buildPageMetadata, getBaseUrl } from '@/lib/seo';

export const revalidate = 600;

export function generateMetadata() {
  return buildPageMetadata({
    ...researchIndex,
    networks: ['mainnet'],
    index: getAllResearch().length > 0,
    imageAlt: 'Zcash Research on ZecBlock',
  });
}

function ArticleList({ articles }: { articles: ResearchArticle[] }) {
  return (
    <ul className="mt-4 space-y-4">
      {articles.map(article => (
        <li key={article.slug}>
          <Link className="card block p-6 group hover:border-cipher-gold/30" href={`/research/${article.slug}`}>
            <time dateTime={article.published ?? article.reviewed} className="text-xs font-mono text-muted">
              {article.reviewed && 'Last reviewed '}{researchDate(article.published ?? article.reviewed)}
            </time>
            <p className="my-2 text-xl font-semibold text-primary group-hover:text-cipher-gold">{article.title}</p>
            <p className="text-secondary leading-relaxed">{article.summary}</p>
          </Link>
        </li>
      ))}
    </ul>
  );
}

export default function ResearchPage() {
  const articles = getAllResearch();
  const findings = articles.filter(article => article.published);
  const groups = new Map<string, ResearchArticle[]>();
  for (const article of articles) {
    if (article.published) continue;
    const topic = article.tags?.[0] ?? 'General';
    const group = groups.get(topic) ?? [];
    group.push(article);
    groups.set(topic, group);
  }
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
      {findings.length > 0 && (
        <section className="mt-10">
          <h2 className="text-2xl font-semibold text-primary">Findings</h2>
          <ArticleList articles={findings} />
        </section>
      )}
      {groups.size > 0 && (
        <section className="mt-10">
          <h2 className="text-2xl font-semibold text-primary">How-to and explainers</h2>
          {[...groups].sort(([a], [b]) => a.localeCompare(b, 'en')).map(([topic, group]) => (
            <div key={topic} className="mt-6">
              <h3 className="text-lg font-semibold text-secondary">{topic}</h3>
              <ArticleList articles={group} />
            </div>
          ))}
        </section>
      )}
      {!articles.length && (
        <p className="mt-10 border-t border-cipher-yellow/15 pt-6 text-secondary">
          No research articles have been published yet. Read the latest <Link className="text-cipher-gold underline" href="/newsletter">Zcash Weekly</Link>.
        </p>
      )}
    </div>
  );
}
