import Link from 'next/link';
import { PageHeader, SectionHeader } from '@/components/ui/SectionHeader';
import {
  CATEGORY_PREVIEW_LIMIT,
  getActiveResearchCategories,
  getDiscoverableResearch,
  getFeaturedResearch,
  getResearchCategory,
  researchDate,
  researchIndex,
  researchTopicPath,
  type ResearchArticle,
} from '@/lib/research';

const MOBILE_PREVIEW_LIMIT = 3;
import { buildPageMetadata, getBaseUrl } from '@/lib/seo';
import { ResearchSearch, type SearchableResearchItem } from './ResearchSearch';

export const revalidate = 600;

export async function generateMetadata() {
  return buildPageMetadata({
    ...researchIndex,
    networks: ['mainnet'],
    index: (await getDiscoverableResearch()).length > 0,
    imageAlt: 'Zcash Research on ZecBlock',
  });
}

function articleDateLabel(article: ResearchArticle): string {
  return article.published !== undefined
    ? `Published ${researchDate(article.published)}`
    : (article.category ? getResearchCategory(article.category)?.label ?? 'Guide' : 'Guide');
}

function CompactArticleCard({
  article,
  headingTag = 'h4',
  categoryLabel,
}: {
  article: ResearchArticle;
  headingTag?: 'h3' | 'h4';
  categoryLabel?: string;
}) {
  const Heading = headingTag;
  return (
    <Link
      href={`/research/${article.slug}`}
      className="card group flex h-full flex-col justify-between p-5 hover:border-cipher-gold/40"
    >
      <div>
        {categoryLabel && (
          <div className="mb-2.5 flex items-center justify-between gap-2">
            <span className="badge badge-shielded">{categoryLabel}</span>
            <span aria-hidden="true" className="text-muted transition-colors group-hover:text-cipher-gold">→</span>
          </div>
        )}
        <Heading className="text-base font-medium leading-snug text-primary transition-colors group-hover:text-cipher-gold">
          {article.title}
        </Heading>
        <p className="mt-2 text-sm leading-relaxed text-secondary line-clamp-2">
          {article.summary}
        </p>
      </div>
      <div className="mt-4 flex items-center justify-between gap-2 pt-3 border-t border-cipher-border-subtle text-caption font-mono text-muted">
        {article.published !== undefined
          ? <time dateTime={article.published}>{articleDateLabel(article)}</time>
          : <span>{articleDateLabel(article)}</span>}
        {!categoryLabel && (
          <span aria-hidden="true" className="transition-colors group-hover:text-cipher-gold">→</span>
        )}
      </div>
    </Link>
  );
}

export default async function ResearchPage() {
  const articles = await getDiscoverableResearch();
  const featured = getFeaturedResearch(articles);
  const findings = articles.filter(article => Boolean(article.published));
  const topicGroups = getActiveResearchCategories(articles, { evergreenOnly: true });
  const allActiveTopics = getActiveResearchCategories(articles);

  const searchable: SearchableResearchItem[] = articles.map(article => ({
    slug: article.slug,
    title: article.title,
    summary: article.summary,
    categoryLabel: article.category ? getResearchCategory(article.category)?.label : undefined,
    tags: article.tags,
    dateLabel: articleDateLabel(article),
    isFinding: Boolean(article.published),
  }));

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
    publisher: { '@id': 'https://zecblock.com/#organization' },
    hasPart: [
      ...allActiveTopics.map(({ category }) => ({ '@id': `${base}${researchTopicPath(category.slug)}#webpage` })),
      ...articles.map(({ slug }) => ({ '@id': `${url}/${slug}#article` })),
    ],
  };

  return (
    <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 py-8 sm:py-12">
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(schema).replace(/</g, '\\u003c') }} />
      <PageHeader
        eyebrow="RESEARCH"
        title="Zcash Research"
        subtitle={researchIndex.description}
        actions={(
          <Link
            prefetch={false}
            href="/research/rss"
            className="btn btn-sm btn-secondary"
          >
            <svg className="h-3.5 w-3.5 shrink-0" aria-hidden="true" fill="currentColor" viewBox="0 0 24 24">
              <path d="M6.18 15.64a2.18 2.18 0 0 1 2.18 2.18C8.36 19 7.38 20 6.18 20C5 20 4 19 4 17.82a2.18 2.18 0 0 1 2.18-2.18M4 4.44A15.56 15.56 0 0 1 19.56 20h-2.83A12.73 12.73 0 0 0 4 7.27V4.44m0 5.66a9.9 9.9 0 0 1 9.9 9.9h-2.83A7.07 7.07 0 0 0 4 12.93V10.1Z" />
            </svg>
            Subscribe via RSS
          </Link>
        )}
      />

      {articles.length > 0 && (
        <div className="space-y-5 border-b border-cipher-border pb-6 mb-10">
          {allActiveTopics.length > 0 && (
            <nav aria-label="Research topics" className="flex flex-wrap items-center gap-2">
              {allActiveTopics.map(({ category, articles: group }) => (
                <Link
                  key={category.slug}
                  href={researchTopicPath(category.slug)}
                  className="inline-flex min-h-10 items-center gap-2 rounded-lg border border-cipher-border bg-cipher-surface px-3 py-1.5 text-xs font-mono text-secondary transition-colors hover:border-cipher-gold/40 hover:text-primary"
                >
                  <span>{category.label}</span>
                  <span className="text-muted">{group.length}</span>
                </Link>
              ))}
              {findings.length > 0 && (
                <a
                  href="#findings"
                  className="inline-flex min-h-10 items-center gap-2 rounded-lg border border-cipher-border-subtle px-3 py-1.5 text-xs font-mono text-muted transition-colors hover:border-cipher-border hover:text-primary"
                >
                  <span>Findings</span>
                  <span>{findings.length}</span>
                </a>
              )}
            </nav>
          )}
          <ResearchSearch items={searchable} />
        </div>
      )}

      {featured.length > 0 && (
        <section id="start-here" aria-labelledby="start-here-label" className="mb-12 scroll-mt-32">
          <SectionHeader label="START_HERE" />
          <p id="start-here-label" className="-mt-2 mb-5 text-sm text-secondary">
            Core guides to Zcash privacy, public APIs and how the network works.
          </p>
          <ul className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {featured.map(article => (
              <li key={article.slug} className="min-w-0">
                <CompactArticleCard
                  article={article}
                  headingTag="h3"
                  categoryLabel={article.category ? getResearchCategory(article.category)?.label : 'Finding'}
                />
              </li>
            ))}
          </ul>
        </section>
      )}

      {findings.length > 0 && (
        <section id="findings" aria-labelledby="findings-desc" className="mb-14 scroll-mt-32">
          <SectionHeader label="LATEST_FINDINGS" />
          <p id="findings-desc" className="-mt-2 mb-5 text-sm text-secondary">
            Dated on-chain analyses anchored to specific block windows and reproducible queries.
          </p>
          <ul className="grid grid-cols-1 gap-4 md:grid-cols-2">
            {findings.map(article => {
              const categoryMeta = article.category ? getResearchCategory(article.category) : undefined;
              return (
                <li key={article.slug} className="min-w-0">
                  <Link
                    href={`/research/${article.slug}`}
                    className="card group flex h-full flex-col justify-between p-6 hover:border-cipher-gold/40"
                  >
                    <div>
                      <div className="mb-3 flex flex-wrap items-center gap-2 text-caption font-mono text-muted">
                        <time dateTime={article.published}>{researchDate(article.published!)}</time>
                        {categoryMeta && (
                          <span className="badge badge-muted">{categoryMeta.label}</span>
                        )}
                      </div>
                      <h3 className="text-lg font-semibold leading-snug text-primary transition-colors group-hover:text-cipher-gold">
                        {article.title}
                      </h3>
                      <p className="mt-2 text-sm leading-relaxed text-secondary">
                        {article.summary}
                      </p>
                    </div>
                    <span className="mt-4 inline-flex items-center gap-1.5 text-xs font-mono text-muted transition-colors group-hover:text-cipher-gold">
                      Read finding <span aria-hidden="true">→</span>
                    </span>
                  </Link>
                </li>
              );
            })}
          </ul>
        </section>
      )}

      {topicGroups.length > 0 && (
        <section aria-label="How-to and explainers by topic" className="space-y-12">
          <SectionHeader label="HOW_TO_AND_EXPLAINERS" />
          {topicGroups.map(({ category, articles: group }) => {
            const shown = group.slice(0, CATEGORY_PREVIEW_LIMIT);
            const remaining = group.length - shown.length;
            const topicHref = researchTopicPath(category.slug);
            return (
              <div
                key={category.slug}
                id={`topic-${category.slug}`}
                className="border-t border-cipher-border pt-8 first:border-t-0 first:pt-0 scroll-mt-32"
              >
                <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3 mb-5">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-baseline gap-2.5">
                      <h3 className="text-xl font-semibold text-primary">
                        <Link href={topicHref} className="hover:text-cipher-gold transition-colors">
                          {category.label}
                        </Link>
                      </h3>
                      <span className="text-xs font-mono text-muted">
                        {group.length} {group.length === 1 ? 'article' : 'articles'}
                      </span>
                    </div>
                    <p className="mt-1 text-sm text-secondary max-w-2xl">{category.description}</p>
                  </div>
                  <Link
                    href={topicHref}
                    className="inline-flex min-h-10 items-center gap-1.5 shrink-0 self-start sm:self-auto text-sm font-mono text-primary underline decoration-cipher-border underline-offset-4 transition-colors hover:text-cipher-gold hover:decoration-current"
                  >
                    {remaining > 0 ? `View all ${group.length}` : `All ${category.label.toLowerCase()}`}{' '}
                    <span aria-hidden="true">→</span>
                  </Link>
                </div>

                <ul className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
                  {shown.map((article, index) => (
                    // Phones show three per topic; the full list is one tap away.
                    <li key={article.slug} className={index >= MOBILE_PREVIEW_LIMIT ? 'min-w-0 hidden sm:block' : 'min-w-0'}>
                      <CompactArticleCard article={article} headingTag="h4" />
                    </li>
                  ))}
                </ul>

                {group.length > MOBILE_PREVIEW_LIMIT && (
                  <div className="mt-4 sm:hidden">
                    <Link
                      href={topicHref}
                      className="inline-flex min-h-10 items-center gap-1.5 text-xs font-mono text-secondary hover:text-cipher-gold transition-colors"
                    >
                      +{group.length - MOBILE_PREVIEW_LIMIT} more in {category.label} <span aria-hidden="true">→</span>
                    </Link>
                  </div>
                )}
                {remaining > 0 && (
                  <div className="mt-4 hidden sm:block">
                    <Link
                      href={topicHref}
                      className="inline-flex min-h-10 items-center gap-1.5 text-xs font-mono text-secondary hover:text-cipher-gold transition-colors"
                    >
                      +{remaining} more in {category.label} <span aria-hidden="true">→</span>
                    </Link>
                  </div>
                )}
              </div>
            );
          })}
        </section>
      )}

      {!articles.length && (
        <p className="mt-10 border-t border-cipher-border pt-6 text-secondary">
          No research articles have been published yet. Read the latest{' '}
          <Link className="text-cipher-gold underline" href="/newsletter">Zcash Weekly</Link>.
        </p>
      )}
    </div>
  );
}
