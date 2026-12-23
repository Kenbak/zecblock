import Link from 'next/link';
import { notFound } from 'next/navigation';
import { PageHeader, SectionHeader } from '@/components/ui/SectionHeader';
import {
  getActiveResearchCategories,
  getAllResearch,
  getArticlesInCategory,
  getResearchCategory,
  researchDate,
  researchTopicMetadata,
  researchTopicPath,
} from '@/lib/research';
import { buildPageMetadata, getBaseUrl } from '@/lib/seo';
import { ResearchBreadcrumb } from '../../ResearchBreadcrumb';

// Categories that gain their first released article after build time render on demand.
export const dynamicParams = true;
export const revalidate = 600;

export function generateStaticParams() {
  return getActiveResearchCategories(getAllResearch()).map(({ category }) => ({
    category: category.slug,
  }));
}

type Props = { params: Promise<{ category: string }> };

async function getTopic({ params }: Props) {
  const { category: slug } = await params;
  const topic = getResearchCategory(slug) ?? notFound();
  const articles = getAllResearch();
  const topicArticles = getArticlesInCategory(topic.slug, articles);
  if (!topicArticles.length) notFound();
  const otherTopics = getActiveResearchCategories(articles)
    .filter(group => group.category.slug !== topic.slug);
  return { topic, topicArticles, otherTopics };
}

export async function generateMetadata(props: Props) {
  const { topic } = await getTopic(props);
  return buildPageMetadata({
    ...researchTopicMetadata(topic),
    networks: ['mainnet'],
    imageAlt: `${topic.label} — ZecBlock Research`,
  });
}

export default async function ResearchTopicPage(props: Props) {
  const { topic, topicArticles, otherTopics } = await getTopic(props);
  const base = getBaseUrl();
  const url = `${base}${researchTopicPath(topic.slug)}`;
  const schema = {
    '@context': 'https://schema.org',
    '@type': 'CollectionPage',
    '@id': `${url}#webpage`,
    url,
    name: `${topic.label} — Zcash Research`,
    description: topic.description,
    isPartOf: { '@id': `${base}/#website` },
    publisher: { '@id': 'https://zecblock.com/#organization' },
    breadcrumb: {
      '@type': 'BreadcrumbList',
      itemListElement: [
        { '@type': 'ListItem', position: 1, name: 'Research', item: `${base}/research` },
        { '@type': 'ListItem', position: 2, name: topic.label, item: url },
      ],
    },
    hasPart: topicArticles.map(({ slug }) => ({ '@id': `${base}/research/${slug}#article` })),
  };

  return (
    <div data-research-topic={topic.slug} className="max-w-5xl mx-auto px-4 sm:px-6 lg:px-8 py-8 sm:py-12">
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(schema).replace(/</g, '\\u003c') }} />
      <ResearchBreadcrumb items={[{ label: 'Research', href: '/research' }, { label: topic.label }]} />
      <PageHeader
        eyebrow="RESEARCH_TOPIC"
        title={topic.label}
        subtitle={topic.description}
        actions={(
          <span className="inline-flex items-center rounded-lg border border-cipher-border bg-cipher-surface px-3 py-1.5 text-xs font-mono text-muted">
            {topicArticles.length} {topicArticles.length === 1 ? 'article' : 'articles'}
          </span>
        )}
      />

      <ul className="grid grid-cols-1 gap-4 md:grid-cols-2">
        {topicArticles.map(article => (
          <li key={article.slug} className="min-w-0">
            <Link
              href={`/research/${article.slug}`}
              className="card group flex h-full flex-col justify-between p-5 sm:p-6 hover:border-cipher-gold/40"
            >
              <div>
                <div className="mb-2.5 flex flex-wrap items-center gap-2">
                  <time
                    dateTime={article.published ?? article.reviewed}
                    className="text-caption font-mono text-muted"
                  >
                    {article.published !== undefined
                      ? `Published ${researchDate(article.published)}`
                      : `Last reviewed ${researchDate(article.reviewed)}`}
                  </time>
                  {article.featured && <span className="badge badge-shielded">Start here</span>}
                  {article.published && <span className="badge badge-muted">Finding</span>}
                </div>
                <h2 className="text-lg font-semibold leading-snug text-primary transition-colors group-hover:text-cipher-gold">
                  {article.title}
                </h2>
                <p className="mt-2 text-sm leading-relaxed text-secondary">
                  {article.summary}
                </p>
              </div>
              <span className="mt-4 inline-flex items-center gap-1.5 text-xs font-mono text-muted transition-colors group-hover:text-cipher-gold">
                Read article <span aria-hidden="true">→</span>
              </span>
            </Link>
          </li>
        ))}
      </ul>

      <nav aria-label="Other research topics" className="mt-14 pt-8 border-t border-cipher-border">
        <SectionHeader label="OTHER_TOPICS" />
        <div className="flex flex-wrap items-center gap-2">
          {otherTopics.map(({ category, articles: group }) => (
            <Link
              key={category.slug}
              href={researchTopicPath(category.slug)}
              className="inline-flex min-h-10 items-center gap-2 rounded-lg border border-cipher-border bg-cipher-surface px-3 py-1.5 text-xs font-mono text-secondary transition-colors hover:border-cipher-gold/40 hover:text-primary"
            >
              <span>{category.label}</span>
              <span className="text-muted">{group.length}</span>
            </Link>
          ))}
          <Link
            href="/research"
            className="inline-flex min-h-10 items-center gap-1.5 rounded-lg border border-cipher-border-subtle px-3 py-1.5 text-xs font-mono text-primary transition-colors hover:border-cipher-gold/40 hover:text-cipher-gold"
          >
            <span aria-hidden="true">←</span> All research
          </Link>
        </div>
      </nav>
    </div>
  );
}
