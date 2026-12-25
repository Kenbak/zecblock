import { fetchWithDeadline } from '@/lib/server-fetch';
import { BONSAI_WALLETS, withLatestRelease, type BonsaiWallet } from '@/lib/bonsai-wallets';

/** GitHub allows few unsigned requests per hour, so each answer is kept for six hours. */
const RELEASE_REVALIDATE_SECONDS = 6 * 3600;
const RELEASE_TIMEOUT_MS = 4_000;

async function readReleases(repo: string, path: string): Promise<unknown> {
  const res = await fetchWithDeadline(`https://api.github.com/repos/${repo}/releases${path}`, {
    headers: { accept: 'application/vnd.github+json', 'user-agent': 'release-reader' },
    next: { revalidate: RELEASE_REVALIDATE_SECONDS },
  }, RELEASE_TIMEOUT_MS);
  if (!res.ok) throw new Error(`GitHub answered ${res.status}`);
  return res.json();
}

async function latestRelease(wallet: BonsaiWallet): Promise<BonsaiWallet> {
  try {
    const latest = withLatestRelease(wallet, await readReleases(wallet.repo, '/latest'));
    if (latest !== wallet) return latest;
    // Some projects mark a rolling "beta" build as latest: take the newest version among recent releases.
    const recent = await readReleases(wallet.repo, '?per_page=10');
    return Array.isArray(recent) ? recent.reduce<BonsaiWallet>(withLatestRelease, wallet) : wallet;
  } catch {
    return wallet;
  }
}

/** The Bonsai wallets with their latest releases, or the listed release for any GitHub does not answer. */
export function getBonsaiWallets(): Promise<BonsaiWallet[]> {
  return Promise.all(BONSAI_WALLETS.map(latestRelease));
}
