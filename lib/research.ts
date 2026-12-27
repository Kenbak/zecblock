import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { parseEditorialSource, publicationDate } from './newsletter/frontmatter';

export const researchIndex = {
  path: '/research',
  title: 'Zcash Research | ZecBlock',
  description: 'Explore Zcash network findings, how-to articles and explainers with links to the underlying data and sources.',
};

export const RESEARCH_CATEGORIES = [
  {
    slug: 'privacy',
    label: 'Privacy & shielded pools',
    description: 'What explorers can and cannot see, unified addresses, shielded pools, memos and privacy heuristics.',
  },
  {
    slug: 'developers',
    label: 'Developers & API',
    description: 'Query blocks, transactions, mempool, UTXOs, WebSockets, gRPC, SQL and MCP with ZecBlock’s public API.',
  },
  {
    slug: 'network',
    label: 'Network, fees & supply',
    description: 'Block speed, confirmations, transaction fees, nodes, halving schedules, supply accounting and coin age.',
  },
  {
    slug: 'mining',
    label: 'Mining & consensus',
    description: 'Mining pools, operator concentration, coinbase software tags, miner rewards, reorgs and orphan blocks.',
  },
  {
    slug: 'exchanges-and-swaps',
    label: 'Exchanges & swaps',
    description: 'Exchange deposit and withdrawal flows, reserves vs on-chain balances, rich list limits and cross-chain ZEC swaps.',
  },
  {
    slug: 'quantum',
    label: 'Post-quantum',
    description: 'Quantum exposure on legacy transparent addresses, Bonsai post-quantum coins and Zcash’s upgrade path.',
  },
] as const;

export type ResearchCategoryMeta = (typeof RESEARCH_CATEGORIES)[number];
export type ResearchCategory = ResearchCategoryMeta['slug'];
export const RESEARCH_CATEGORY_SLUGS = RESEARCH_CATEGORIES.map(category => category.slug) as [ResearchCategory, ...ResearchCategory[]];
export const researchCategorySchema = z.enum(RESEARCH_CATEGORY_SLUGS);

export const CATEGORY_PREVIEW_LIMIT = 6;
export const FEATURED_RESEARCH_LIMIT = 6;

export function getResearchCategory(slug: string): ResearchCategoryMeta | undefined {
  return RESEARCH_CATEGORIES.find(category => category.slug === slug);
}

export function isResearchCategory(slug: string): slug is ResearchCategory {
  return RESEARCH_CATEGORIES.some(category => category.slug === slug);
}

export function researchTopicPath(category: ResearchCategory): string {
  return `/research/topic/${category}`;
}

export function researchTopicMetadata(category: ResearchCategoryMeta) {
  return {
    path: researchTopicPath(category.slug),
    title: `${category.label} — Zcash Research | ZecBlock`,
    description: category.description,
  };
}

const text = z.string().trim().min(1);
const slugPattern = /^(?!(?:rss|topic)$)[a-z0-9]+(?:-[a-z0-9]+)*$/;
const common = {
  title: text,
  summary: text,
  sources: z.array(z.strictObject({
    label: text,
    url: z.url({ protocol: /^https?$/ }),
  })).min(1),
  tags: z.array(text).optional(),
  related: z.array(z.string().regex(slugPattern)).optional(),
  featured: z.boolean().optional(),
};

const metadata = z.union([
  z.strictObject({
    ...common,
    category: researchCategorySchema.optional(),
    published: publicationDate,
    updated: publicationDate.optional(),
    reviewed: z.never().optional(),
    releaseAt: z.never().optional(),
  }).refine(({ published, updated }) => !updated || Date.parse(updated) >= Date.parse(published), {
    message: 'updated cannot precede published',
  }),
  z.strictObject({
    ...common,
    category: researchCategorySchema,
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
  return released.sort((a, b) =>
    Date.parse(b.published ?? b.releaseAt) - Date.parse(a.published ?? a.releaseAt)
    || a.slug.localeCompare(b.slug, 'en'));
}

export function relatedResearch(article: ResearchArticle, articles: ResearchArticle[]) {
  return (article.related ?? []).flatMap(slug => articles.find(item => item.slug === slug) ?? []);
}

// The build checks its own HTML before shipping. For releases that unlock on
// an older deployment, discovery also needs a successful public GET. An
// article can always render itself and only reads existing proofs for peers.
export async function getDiscoverableResearch(currentSlug?: string): Promise<ResearchArticle[]> {
  const articles = getAllResearch();
  const built = process.env.RESEARCH_BUILD_DAY;
  if (!built || process.env.NEXT_PUBLIC_NETWORK !== 'mainnet' || process.env.NODE_ENV !== 'production'
    || process.env.VERCEL_ENV === 'preview' || process.env.FORCE_NOINDEX === 'true') return articles;
  const candidates = articles.filter(item => item.slug !== currentSlug && item.releaseAt && item.releaseAt > built);
  if (!candidates.length) return articles;

  const { isPublic } = await import('./research-readiness');
  const withheld = new Set<string>();
  // A long-lived deployment may have accumulated multiple release days.
  for (let i = 0; i < candidates.length; i += 4) {
    await Promise.all(candidates.slice(i, i + 4).map(async ({ slug }) => {
      if (!await isPublic(slug, currentSlug === undefined)) withheld.add(slug);
    }));
  }
  return articles.filter(item => !withheld.has(item.slug));
}

// Proxy runs before the ISR lookup. Keep a small, deployment-local index of
// exactly the paths the site can render, and rebuild it at the UTC boundary.
let releasedPaths: { day: string; paths: Set<string> } | undefined;
export function isReleasedResearchPath(pathname: string, now = new Date()): boolean {
  const day = now.toISOString().slice(0, 10);
  if (releasedPaths?.day !== day || process.env.NODE_ENV === 'development') {
    const paths = new Set<string>();
    for (const { slug, category } of getAllResearch(now)) {
      paths.add(`/research/${slug}`);
      if (category) paths.add(researchTopicPath(category));
    }
    releasedPaths = { day, paths };
  }
  return releasedPaths.paths.has(pathname);
}

export function getFeaturedResearch(articles: ResearchArticle[], limit = FEATURED_RESEARCH_LIMIT): ResearchArticle[] {
  return articles.filter(article => article.featured).slice(0, limit);
}

export function getArticlesInCategory(category: ResearchCategory, articles: ResearchArticle[]): ResearchArticle[] {
  return articles.filter(article => article.category === category);
}

/** Active categories in canonical order. Pass evergreenOnly=true on the index so dated findings stay in their own section. */
export function getActiveResearchCategories(
  articles: ResearchArticle[],
  options: { evergreenOnly?: boolean } = {},
): Array<{ category: ResearchCategoryMeta; articles: ResearchArticle[] }> {
  const pool = options.evergreenOnly ? articles.filter(article => !article.published) : articles;
  return RESEARCH_CATEGORIES
    .map(category => ({ category, articles: pool.filter(article => article.category === category.slug) }))
    .filter(group => group.articles.length > 0);
}

export function getCategoryNeighbors(
  article: ResearchArticle,
  articles: ResearchArticle[],
  moreLimit = CATEGORY_PREVIEW_LIMIT,
): {
  category: ResearchCategoryMeta;
  previous?: ResearchArticle;
  next?: ResearchArticle;
  more: ResearchArticle[];
  total: number;
} | null {
  if (!article.category) return null;
  const category = getResearchCategory(article.category);
  if (!category) return null;
  const group = getArticlesInCategory(category.slug, articles);
  const index = group.findIndex(item => item.slug === article.slug);
  if (index === -1) return null;
  const previous = index > 0 ? group[index - 1] : undefined;
  const next = index < group.length - 1 ? group[index + 1] : undefined;
  const more = group.filter(item => item.slug !== article.slug).slice(0, moreLimit);
  return { category, previous, next, more, total: group.length };
}

export function researchDate(value: string) {
  return new Date(value).toLocaleDateString('en-US', { dateStyle: 'long', timeZone: 'UTC' });
}
