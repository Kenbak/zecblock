#!/usr/bin/env node
// Submits published or updated newsletter issues and research articles to
// IndexNow after a successful mainnet production deployment. Usage:
//
//   node scripts/indexnow-newsletter.mjs --daily           # today's releases and changed reviews
//   node scripts/indexnow-newsletter.mjs --commit <sha>    # pages added/modified by that commit
//   node scripts/indexnow-newsletter.mjs <slug> [<slug>…]  # explicit newsletter issues (manual re-run)
//   node scripts/indexnow-newsletter.mjs research/<slug>   # explicit research article (manual re-run)
//
// Requires INDEXNOW_KEY and INDEXNOW_HOST (and NETWORK=mainnet) in the
// environment; the eligibility rules, URL shapes and request format are the
// same module the API uses (server/api/indexnow.js). Deleted pages are never
// submitted: their URLs are missing pages, not a state change worth a hint.
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { createJiti } from 'jiti';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { verifyResearchArticle } from '../lib/research-publication.mjs';

// Use the site's exact schema and release gate, including YAML semantics.
const jiti = createJiti(import.meta.url, { fsCache: false });
const { getAllResearch } = jiti('../lib/research.ts');
const { parseEditorialSource } = jiti('../lib/newsletter/frontmatter.ts');
const require = createRequire(import.meta.url);
const { createIndexNowNotifier, pathForEvent, resolveIndexNowConfig } = require('../server/api/indexnow.js');

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const NEWSLETTER_FILE = /^content\/newsletter\/([a-zA-Z0-9][a-zA-Z0-9_-]{0,119})\.md$/;
const RESEARCH_FILE = /^content\/research\/([a-z0-9]+(?:-[a-z0-9]+)*)\.md$/;

function changedFiles(commit, git, dir) {
  if (!/^[0-9a-f]{40}$/.test(commit)) throw new Error('--commit must be a full 40-character SHA');
  // First parent only: a merge into main is compared with the previous main.
  return git(['diff', '--name-only', '--diff-filter=AMR', `${commit}^1`, commit, '--', dir]).split('\n');
}

const defaultGit = (args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' });

export function changedNewsletterSlugs(commit, git = defaultGit) {
  return changedFiles(commit, git, 'content/newsletter').map((file) => file.match(NEWSLETTER_FILE)?.[1]).filter(Boolean);
}

export function changedResearchSlugs(commit, git = defaultGit) {
  return changedFiles(commit, git, 'content/research').map((file) => file.match(RESEARCH_FILE)?.[1]).filter(Boolean);
}

// Compare front matter at the beginning and end of the window. A recent
// review date alone does not mean the field changed (or vice versa).
function previousReviews(now, git) {
  const cutoff = new Date(now.getTime() - 86_400_000).toISOString();
  const before = git(['rev-list', '--first-parent', '-1', `--before=${cutoff}`, 'HEAD']).trim();
  const reviews = new Map();
  if (!before) return reviews;
  const files = git(['diff', '--name-only', '--diff-filter=M', before, 'HEAD', '--', 'content/research']);
  for (const file of files.split('\n')) {
    const slug = file.match(RESEARCH_FILE)?.[1];
    if (slug) reviews.set(slug, parseEditorialSource(git(['show', `${before}:${file}`])).data.reviewed);
  }
  return reviews;
}

export function selectPages(argv, { now = new Date(), git = defaultGit } = {}) {
  const articles = new Map(getAllResearch(now).map(article => [article.slug, article]));
  let pages;
  if (argv[0] === '--daily') {
    const today = now.toISOString().slice(0, 10);
    const previous = previousReviews(now, git);
    pages = [...articles.values()]
      .filter(({ slug, releaseAt, reviewed }) => releaseAt === today ||
        (reviewed && previous.has(slug) && previous.get(slug) !== reviewed))
      .map(article => ['research', article.slug]);
  } else if (argv[0] === '--commit') {
    const sha = argv[1] ?? '';
    pages = [
      ...changedNewsletterSlugs(sha, git).map(slug => ['newsletter', slug]),
      ...changedResearchSlugs(sha, git).filter(slug => articles.get(slug)?.published).map(slug => ['research', slug]),
    ];
  } else {
    pages = argv.map(arg => arg.startsWith('research/') ? ['research', arg.slice('research/'.length)] : ['newsletter', arg]);
  }

  const seen = new Set();
  return pages.filter(([kind, slug]) => {
    const url = pathForEvent({ type: kind, slug });
    if (!url || seen.has(url)) return false;
    seen.add(url);
    return kind === 'research' ? articles.has(slug) : existsSync(path.join(root, 'content', kind, `${slug}.md`));
  });
}

// Check all submission paths, including manual replays. A temporarily missing
// article must not prevent the other eligible URLs in the batch from shipping.
export async function readyPages(pages, { request = fetch, wait = delay } = {}) {
  const ready = [];
  const errors = [];
  for (const page of pages) {
    const [kind, slug] = page;
    if (kind !== 'research') {
      ready.push(page);
      continue;
    }
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        await verifyResearchArticle(slug, request);
        ready.push(page);
        break;
      } catch (error) {
        if (attempt === 2) errors.push(`/research/${slug}: ${error.message}`);
        else await wait(2_000);
      }
    }
  }
  return { ready, errors };
}

async function main(argv) {
  const config = resolveIndexNowConfig(process.env);
  if (!config.enabled) {
    console.log(`IndexNow skipped: ${config.reason}`);
    return 0;
  }

  const published = selectPages(argv);
  if (!published.length) {
    console.log('IndexNow: no published newsletter issues or research articles changed.');
    return 0;
  }

  if (config.host !== 'zecblock.com' && published.some(([kind]) => kind === 'research')) {
    throw new Error('Research submissions require the mainnet host zecblock.com');
  }
  const { ready, errors } = await readyPages(published);
  for (const error of errors) console.error(`IndexNow withheld ${error}`);
  if (!ready.length) return 1;
  let failed = errors.length > 0;
  const notifier = createIndexNowNotifier({
    ...config,
    onError: (context, err) => {
      failed = true;
      console.error(`IndexNow ${context} failed: ${err.message}`);
    },
    onSubmit: ({ status, count }) => console.log(`IndexNow accepted ${count} URL(s) with HTTP ${status}.`),
  });
  for (const [kind, slug] of ready) {
    if (kind === 'research') notifier.researchPublished(slug);
    else notifier.newsletterPublished(slug);
  }
  console.log(`IndexNow: submitting ${ready.map(([kind, slug]) => `/${kind}/${slug}`).join(', ')}`);
  await notifier.flush();
  const { rejectedIneligible } = notifier.stats();
  if (rejectedIneligible) console.error(`IndexNow rejected ${rejectedIneligible} ineligible slug(s).`);
  return failed || rejectedIneligible ? 1 : 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = await main(process.argv.slice(2));
}
