#!/usr/bin/env node
// Submits published or updated newsletter issues and research articles to
// IndexNow after a successful mainnet production deployment. Usage:
//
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
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { createIndexNowNotifier, resolveIndexNowConfig } = require('../server/api/indexnow.js');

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

async function main(argv) {
  const config = resolveIndexNowConfig(process.env);
  if (!config.enabled) {
    console.log(`IndexNow skipped: ${config.reason}`);
    return 0;
  }

  const commitIndex = argv.indexOf('--commit');
  let pages;
  if (commitIndex >= 0) {
    const commit = argv[commitIndex + 1] || '';
    pages = [
      ...changedNewsletterSlugs(commit).map((slug) => ['newsletter', slug]),
      ...changedResearchSlugs(commit).map((slug) => ['research', slug]),
    ];
  } else {
    pages = argv.map((arg) => (arg.startsWith('research/') ? ['research', arg.slice('research/'.length)] : ['newsletter', arg]));
  }
  const seen = new Set();
  const published = pages.filter(([kind, slug]) => {
    const key = `${kind}/${slug}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return existsSync(path.join(root, 'content', kind, `${slug}.md`));
  });
  if (!published.length) {
    console.log('IndexNow: no published newsletter issues or research articles changed.');
    return 0;
  }

  let failed = false;
  const notifier = createIndexNowNotifier({
    ...config,
    onError: (context, err) => {
      failed = true;
      console.error(`IndexNow ${context} failed: ${err.message}`);
    },
    onSubmit: ({ status, count }) => console.log(`IndexNow accepted ${count} URL(s) with HTTP ${status}.`),
  });
  for (const [kind, slug] of published) {
    if (kind === 'research') notifier.researchPublished(slug);
    else notifier.newsletterPublished(slug);
  }
  console.log(`IndexNow: submitting ${published.map(([kind, slug]) => `/${kind}/${slug}`).join(', ')}`);
  await notifier.flush();
  const { rejectedIneligible } = notifier.stats();
  if (rejectedIneligible) console.error(`IndexNow rejected ${rejectedIneligible} ineligible slug(s).`);
  return failed || rejectedIneligible ? 1 : 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = await main(process.argv.slice(2));
}
