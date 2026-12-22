import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ArticleSchema } from '@/components/ArticleSchema';
import { researchMarkdown } from '@/lib/newsletter/inline';
import { getAllResearch, researchDate } from '@/lib/research';
import { buildPageMetadata } from '@/lib/seo';
import '../../newsletter/newsletter.css';

export const dynamicParams = false;
const articles = getAllResearch();

export function generateStaticParams() {
  return articles.map(({ slug }) => ({ slug }));
}

type Props = { params: Promise<{ slug: string }> };

async function getArticle({ params }: Props) {
  const { slug } = await params;
  return articles.find(article => article.slug === slug) ?? notFound();
}

export async function generateMetadata(props: Props) {
  const article = await getArticle(props);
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
  const article = await getArticle(props);
  const { published, updated, title, summary } = article;
  return (
    <article className="max-w-3xl mx-auto px-4 sm:px-6 py-12 sm:py-20 break-words">
      <ArticleSchema section="Research" path={`/research/${article.slug}`} title={title} description={summary} published={published} updated={updated} />
      <Link href="/research" className="text-sm font-mono text-cipher-gold hover:underline">← All research</Link>
      <header className="mt-8 mb-10 pb-8 border-b border-cipher-yellow/15">
        <h1 className="type-page text-primary mb-4">{title}</h1>
        <p className="text-lg text-secondary leading-relaxed">{summary}</p>
        <div className="mt-5 flex flex-wrap gap-x-6 gap-y-2 text-xs font-mono text-muted">
          <time dateTime={published}>Published {researchDate(published)}</time>
          {updated && <time dateTime={updated}>Updated {researchDate(updated)}</time>}
        </div>
      </header>
      <div className="nl-prose" dangerouslySetInnerHTML={{ __html: researchMarkdown(article.content) }} />
      <section className="mt-12 pt-6 border-t border-cipher-yellow/15">
        <h2 className="text-xl font-semibold text-primary">Sources</h2>
        <ol className="my-4 pl-6 list-decimal space-y-2 text-secondary">
          {article.sources.map(({ label, url }) => (
            <li key={url}><a href={url} rel="noreferrer" className="nl-link">{label}</a></li>
          ))}
        </ol>
      </section>
    </article>
  );
}
