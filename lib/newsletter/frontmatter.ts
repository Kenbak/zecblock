import { parseDocument } from 'yaml';
import { z } from 'zod';

// Require UTC for instants so cover dates and feeds are independent of the build host.
export const publicationDate = z.union([
  z.iso.date(),
  z.iso.datetime({ offset: true }).regex(/(?:Z|\+00:00)$/),
]);

interface NewsletterMetadata {
  title?: string;
  summary?: string;
  date?: string;
  published?: string;
  issue?: number;
}

/** Editorial files use YAML metadata only; never select an executable engine. */
export function parseEditorialSource(raw: string): { data: Record<string, unknown>; content: string } {
  const source = raw.replace(/^\uFEFF/, '');
  if (!source.startsWith('---')) return { data: {}, content: source };

  const header = /^---[ \t]*\r?\n([\s\S]*?)^---[ \t]*(?:\r?\n|$)/m.exec(source);
  if (!header || header.index !== 0) throw new Error('Invalid editorial YAML front matter');

  const document = parseDocument(header[1], { schema: 'core' });
  if (document.errors.length || document.warnings.length) {
    throw new Error('Invalid editorial YAML metadata');
  }
  const metadata: unknown = document.toJS({ maxAliasCount: 100 }) ?? {};
  if (typeof metadata !== 'object' || Array.isArray(metadata)) {
    throw new Error('Editorial metadata must be a mapping');
  }
  return { data: metadata as Record<string, unknown>, content: source.slice(header[0].length) };
}

export function parseNewsletterSource(raw: string): { data: NewsletterMetadata; content: string } {
  const { data, content } = parseEditorialSource(raw);
  publicationDate.optional().parse(data.published);
  for (const key of ['title', 'summary', 'date']) {
    if (data[key] != null && typeof data[key] !== 'string') {
      throw new Error(`Newsletter ${key} must be a string`);
    }
  }
  if (data.issue != null && (!Number.isSafeInteger(data.issue) || (data.issue as number) < 0)) {
    throw new Error('Newsletter issue must be a nonnegative integer');
  }
  return { data: data as NewsletterMetadata, content };
}
