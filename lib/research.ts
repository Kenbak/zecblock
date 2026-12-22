import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { parseEditorialSource, publicationDate } from './newsletter/frontmatter';

export const researchIndex = {
  path: '/research',
  title: 'Zcash Research | ZecBlock',
  description: 'Long-form analyses of Zcash network data, with links to the underlying data and sources.',
};

const text = z.string().trim().min(1);
const metadata = z.strictObject({
  title: text,
  summary: text,
  published: publicationDate,
  updated: publicationDate.optional(),
  sources: z.array(z.strictObject({
    label: text,
    url: z.url({ protocol: /^https?$/ }),
  })).min(1),
  tags: z.array(text).optional(),
}).refine(({ published, updated }) => !updated || Date.parse(updated) >= Date.parse(published), {
  message: 'updated cannot precede published',
});

export type ResearchArticle = z.infer<typeof metadata> & { slug: string; content: string };

export function parseResearchArticle(slug: string, raw: string): ResearchArticle {
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug) || slug === 'rss') {
    throw new Error(`Invalid or reserved research slug: ${slug}`);
  }
  const { data, content } = parseEditorialSource(raw);
  return { slug, ...metadata.parse(data), content: text.parse(content).replace(/\r\n/g, '\n') };
}

export function getAllResearch(): ResearchArticle[] {
  const dir = path.join(process.cwd(), 'content', 'research');
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir)
    .filter(file => file.endsWith('.md'))
    .map(file => {
      try {
        return parseResearchArticle(file.slice(0, -3), fs.readFileSync(path.join(dir, file), 'utf8'));
      } catch (cause) {
        throw new Error(`Invalid research article ${file}`, { cause });
      }
    })
    .sort((a, b) => Date.parse(b.published) - Date.parse(a.published));
}

export function researchDate(value: string) {
  return new Date(value).toLocaleDateString('en-US', { dateStyle: 'long', timeZone: 'UTC' });
}
