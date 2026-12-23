import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { parseEditorialSource, publicationDate } from './newsletter/frontmatter';

export const researchIndex = {
  path: '/research',
  title: 'Zcash Research | ZecBlock',
  description: 'Explore Zcash network findings, how-to articles and explainers with links to the underlying data and sources.',
};

const text = z.string().trim().min(1);
const slugPattern = /^(?!rss$)[a-z0-9]+(?:-[a-z0-9]+)*$/;
const common = {
  title: text,
  summary: text,
  sources: z.array(z.strictObject({
    label: text,
    url: z.url({ protocol: /^https?$/ }),
  })).min(1),
  tags: z.array(text).optional(),
  related: z.array(z.string().regex(slugPattern)).optional(),
};

const metadata = z.union([
  z.strictObject({
    ...common,
    published: publicationDate,
    updated: publicationDate.optional(),
    reviewed: z.never().optional(),
    releaseAt: z.never().optional(),
  }).refine(({ published, updated }) => !updated || Date.parse(updated) >= Date.parse(published), {
    message: 'updated cannot precede published',
  }),
  z.strictObject({
    ...common,
    published: z.never().optional(),
    updated: z.never().optional(),
    reviewed: z.iso.date(),
    releaseAt: z.iso.date(),
  }),
]);

export type ResearchArticle = z.infer<typeof metadata> & { slug: string; content: string };

export function parseResearchArticle(slug: string, raw: string): ResearchArticle {
  if (!slugPattern.test(slug)) throw new Error(`Invalid or reserved research slug: ${slug}`);
  const { data, content } = parseEditorialSource(raw);
  return { slug, ...metadata.parse(data), content: text.parse(content).replace(/\r\n/g, '\n') };
}

export function getAllResearch(now = new Date()): ResearchArticle[] {
  const dir = path.join(process.cwd(), 'content', 'research');
  if (!fs.existsSync(dir)) return [];
  const articles = fs.readdirSync(dir)
    .filter(file => file.endsWith('.md'))
    .map(file => {
      try {
        return parseResearchArticle(file.slice(0, -3), fs.readFileSync(path.join(dir, file), 'utf8'));
      } catch (cause) {
        throw new Error(`Invalid research article ${file}`, { cause });
      }
    });

  // Validate against the entire collection, but expose only released targets.
  const slugs = new Set(articles.map(article => article.slug));
  for (const article of articles) {
    for (const slug of article.related ?? []) {
      if (!slugs.has(slug)) throw new Error(`Unknown related article ${slug} in ${article.slug}`);
    }
  }
  const today = now.toISOString().slice(0, 10);
  const released = articles.filter(article => !article.releaseAt || article.releaseAt <= today);
  const visible = new Set(released.map(article => article.slug));
  for (const article of released) {
    if (article.related) article.related = [...new Set(article.related)].filter(slug => visible.has(slug) && slug !== article.slug);
  }
  return released.sort((a, b) => Date.parse(b.published ?? b.releaseAt) - Date.parse(a.published ?? a.releaseAt));
}

export function relatedResearch(article: ResearchArticle, articles: ResearchArticle[]) {
  return (article.related ?? []).flatMap(slug => articles.find(item => item.slug === slug) ?? []);
}

export function researchDate(value: string) {
  return new Date(value).toLocaleDateString('en-US', { dateStyle: 'long', timeZone: 'UTC' });
}
