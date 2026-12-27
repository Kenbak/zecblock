import { unstable_cache } from 'next/cache';
import { verifyResearchArticle } from './research-publication.mjs';

const unverified = new Error('Article has not been verified yet');

// Both readers use the same key and have only one possible cached value,
// true. A miss on an article page must never fetch a peer (or itself).
// Throwing on a miss or failure leaves the next publisher free to retry.
function readinessCheck(allowProbe: boolean) {
  return unstable_cache(async (slug: string) => {
    if (!allowProbe) throw unverified;
    await verifyResearchArticle(slug, (url, init) => fetch(url, {
      ...init, cache: 'no-store', signal: AbortSignal.timeout(3500),
    }));
    return true;
  }, ['research-ready', process.env.RESEARCH_BUILD_DAY ?? '']);
}

const probe = readinessCheck(true);
const read = readinessCheck(false);

export async function isPublic(slug: string, allowProbe: boolean) {
  try {
    return await (allowProbe ? probe : read)(slug);
  } catch (error) {
    if (error !== unverified) {
      console.warn('Withholding research article', slug, error instanceof Error ? error.message : 'check failed');
    }
    return false;
  }
}
