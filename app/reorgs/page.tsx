import Link from 'next/link';
import { getApiUrl, NETWORK } from '@/lib/api-config';
import { fetchApiDataWithDeadline } from '@/lib/server-fetch';
import ReorgsClient from './ReorgsClient';

export const revalidate = 60;

type Orphan = { hash: string; height: number };

async function recentOrphans(): Promise<Orphan[]> {
  if (NETWORK !== 'mainnet') return [];
  try {
    // Only blocks our node previously accepted have persistent orphan pages.
    // Observer-only blocks belong in the live table, not this archive.
    const data = await fetchApiDataWithDeadline<{ orphanedBlocks: Orphan[] }>(
      `${getApiUrl()}/v1/uncles?limit=20&offset=0`, { next: { revalidate: 60 } },
    );
    if (!Array.isArray(data?.orphanedBlocks)) return [];
    const rows = new Map<string, Orphan>();
    for (const row of data.orphanedBlocks) {
      if (typeof row?.hash !== 'string' || !/^[a-f0-9]{64}$/i.test(row.hash)
        || !Number.isSafeInteger(row.height) || row.height < 0) continue;
      const hash = row.hash.toLowerCase();
      rows.set(hash, { hash, height: row.height });
      if (rows.size === 20) break;
    }
    return [...rows.values()];
  } catch {
    // The live viewer retries independently when the initial request times out.
    return [];
  }
}

export default async function ReorgsPage() {
  const blocks = await recentOrphans();
  return (
    <ReorgsClient>
      {blocks.length > 0 && (
        <details className="card mb-6 p-5 sm:p-6">
          <summary className="cursor-pointer text-sm font-mono text-primary">Recent orphan blocks on our node</summary>
          <ul className="mt-4 grid gap-2 text-sm font-mono sm:grid-cols-2">
            {blocks.map(({ hash, height }) => (
              <li key={hash}>
                <Link href={`/block/${hash}`} prefetch={false} className="text-secondary hover:underline">
                  #{height.toLocaleString('en-US')} · {hash.slice(0, 12)}…{hash.slice(-8)}
                </Link>
              </li>
            ))}
          </ul>
        </details>
      )}
    </ReorgsClient>
  );
}
