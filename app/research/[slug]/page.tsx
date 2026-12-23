import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ArticleSchema } from '@/components/ArticleSchema';
import { researchMarkdown } from '@/lib/newsletter/inline';
import {
  getAllResearch,
  getCategoryNeighbors,
  relatedResearch,
  researchDate,
  researchTopicPath,
} from '@/lib/research';
import { buildPageMetadata } from '@/lib/seo';
import { ResearchBreadcrumb } from '../ResearchBreadcrumb';
import '../../newsletter/newsletter.css';

// Slugs scheduled after build time must be able to render on first request.
export const dynamicParams = true;
export const revalidate = 600;

export function generateStaticParams() {
  return getAllResearch().map(({ slug }) => ({ slug }));
}

type Props = { params: Promise<{ slug: string }> };

async function getArticle({ params }: Props) {
  const { slug } = await params;
  const articles = getAllResearch();
  const article = articles.find(item => item.slug === slug) ?? notFound();
  return {
    article,
    related: relatedResearch(article, articles),
    categoryContext: getCategoryNeighbors(article, articles),
  };
}

export async function generateMetadata(props: Props) {
  const { article } = await getArticle(props);
  return buildPageMetadata({
    title: `${article.title} | ZecBlock`,
    description: article.summary,
    path: `/research/${article.slug}`,
    keywords: article.tags,
    networks: ['mainnet'],
    type: 'article',
    imageAlt: `${article.title} — ZecBlock Research`,
  });
}

export default async function ResearchArticlePage(props: Props) {
  const { article, related, categoryContext } = await getArticle(props);
  const { published, updated, reviewed, title, summary } = article;
  const topicPath = categoryContext ? researchTopicPath(categoryContext.category.slug) : undefined;
  const breadcrumbItems = categoryContext && topicPath
    ? [
        { label: 'Research', href: '/research' },
        { label: categoryContext.category.label, href: topicPath },
        { label: title },
      ]
    : [
        { label: 'Research', href: '/research' },
        { label: title },
      ];

  return (
    <article data-research-slug={article.slug} className="max-w-3xl mx-auto px-4 sm:px-6 py-10 sm:py-16 break-words">
      <ArticleSchema
        section="Research"
        path={`/research/${article.slug}`}
        title={title}
        description={summary}
        published={published}
        updated={updated}
        reviewed={reviewed}
        category={categoryContext && topicPath ? { label: categoryContext.category.label, path: topicPath } : undefined}
      />
      <ResearchBreadcrumb items={breadcrumbItems} />

      <header className="mt-4 mb-10 pb-8 border-b border-cipher-border">
        {categoryContext && topicPath && (
          <div className="mb-4">
            <Link
              href={topicPath}
              className="badge badge-shielded hover:underline"
            >
              {categoryContext.category.label}
            </Link>
          </div>
        )}
        <h1 className="type-page text-primary mb-4">{title}</h1>
        <p className="text-lg text-secondary leading-relaxed">{summary}</p>
        <div className="mt-5 flex flex-wrap gap-x-6 gap-y-2 text-xs font-mono text-muted">
          {published && <time dateTime={published}>Published {researchDate(published)}</time>}
          {reviewed && <time dateTime={reviewed}>Last reviewed {researchDate(reviewed)}</time>}
          {updated && <time dateTime={updated}>Updated {researchDate(updated)}</time>}
        </div>
      </header>

      <div className="nl-prose" dangerouslySetInnerHTML={{ __html: researchMarkdown(article.content) }} />

      <section className="mt-12 pt-6 border-t border-cipher-border">
        <h2 className="text-xl font-semibold text-primary">Sources</h2>
        <ol className="my-4 pl-6 list-decimal space-y-2 text-secondary">
          {article.sources.map(({ label, url }) => (
            <li key={url}><a href={url} rel="noreferrer" className="nl-link">{label}</a></li>
          ))}
        </ol>
      </section>

      {related.length > 0 && (
        <nav aria-label="Related articles" className="mt-10 pt-6 border-t border-cipher-border">
          <h2 className="text-xl font-semibold text-primary">Related articles</h2>
          <ul className="mt-4 space-y-3">
            {related.map(item => (
              <li key={item.slug}>
                <Link
                  href={`/research/${item.slug}`}
                  className="text-primary underline decoration-cipher-border underline-offset-4 transition-colors hover:text-cipher-gold hover:decoration-current"
                >
                  {item.title}
                </Link>
              </li>
            ))}
          </ul>
        </nav>
      )}

      {categoryContext && (categoryContext.previous || categoryContext.next) && (
        <nav
          aria-label={`Previous and next in ${categoryContext.category.label}`}
          className="mt-10 pt-6 border-t border-cipher-border grid grid-cols-1 sm:grid-cols-2 gap-4"
        >
          {categoryContext.previous && (
            <Link
              href={`/research/${categoryContext.previous.slug}`}
              className="card group flex flex-col justify-between p-4 hover:border-cipher-gold/40"
            >
              <span className="text-caption font-mono text-muted">
                <span aria-hidden="true">←</span> Previous in {categoryContext.category.label}
              </span>
              <span className="mt-2 text-sm font-medium text-primary leading-snug transition-colors group-hover:text-cipher-gold">
                {categoryContext.previous.title}
              </span>
            </Link>
          )}
          {categoryContext.next && (
            <Link
              href={`/research/${categoryContext.next.slug}`}
              className={`card group flex flex-col justify-between p-4 sm:text-right hover:border-cipher-gold/40${!categoryContext.previous ? ' sm:col-start-2' : ''}`}
            >
              <span className="text-caption font-mono text-muted">
                Next in {categoryContext.category.label} <span aria-hidden="true">→</span>
              </span>
              <span className="mt-2 text-sm font-medium text-primary leading-snug transition-colors group-hover:text-cipher-gold">
                {categoryContext.next.title}
              </span>
            </Link>
          )}
        </nav>
      )}

      {categoryContext && topicPath && categoryContext.more.length > 0 && (
        <nav
          aria-label={`More in ${categoryContext.category.label}`}
          className="mt-10 pt-6 border-t border-cipher-border"
        >
          <div className="flex flex-wrap items-baseline justify-between gap-2 mb-4">
            <h2 className="text-xl font-semibold text-primary">
              More in {categoryContext.category.label}
            </h2>
            <Link
              href={topicPath}
              className="text-xs font-mono text-primary underline decoration-cipher-border underline-offset-4 hover:text-cipher-gold hover:decoration-current"
            >
              View all {categoryContext.total} <span aria-hidden="true">→</span>
            </Link>
          </div>
          <ul className="divide-y divide-cipher-border-subtle border-y border-cipher-border-subtle">
            {categoryContext.more.map(item => (
              <li key={item.slug}>
                <Link
                  href={`/research/${item.slug}`}
                  className="group block py-3.5 transition-colors"
                >
                  <p className="text-sm sm:text-base font-medium text-primary leading-snug transition-colors group-hover:text-cipher-gold">
                    {item.title}
                  </p>
                  <p className="mt-1 text-sm text-secondary line-clamp-1">
                    {item.summary}
                  </p>
                </Link>
              </li>
            ))}
          </ul>
        </nav>
      )}
    </article>
  );
}
