import { readApiData } from '@/lib/api-client';
import { fetchWithDeadline } from '@/lib/server-fetch';
import type { MinerPoll } from '@/lib/miner-poll';
import { getApiUrl } from '@/lib/seo';

/** ZecBlock's own count of coinbase ballots for one poll (server/api/lib/miner-poll.js). */
export type MinerTally = {
  state: 'upcoming' | 'open' | 'confirming' | 'final';
  tipHeight: number;
  totalBlocks: number;
  observedBlocks: number;
  expectedObservedBlocks: number;
  blocksWithBallot: number;
  memoUncheckedBlocks: number;
  /** Options are numbered from 1 in the poll's ballot order. */
  questions: { index: number; options: { option: number; count: number }[] }[];
  pools: { pool: string | null; blocks: number; ballots: number; latest: { height: number; ballot: string } | null }[];
  recentBallots: { height: number; hash: string; pool: string | null; ballot: string }[];
  generatedAt: string;
};

/**
 * `revalidate` must not be shorter than the calling route's own interval:
 * a shorter fetch interval lowers the whole route's ISR clock.
 */
export async function fetchMinerTally(poll: MinerPoll, revalidate = 30): Promise<MinerTally | null> {
  try {
    const res = await fetchWithDeadline(`${getApiUrl()}/v1/mining/polls/${poll.electionId}`, { next: { revalidate } }, 8_000);
    if (!res.ok) return null;
    const data = await readApiData<MinerTally>(res);
    return data && typeof data.totalBlocks === 'number' && Array.isArray(data.questions) ? data : null;
  } catch {
    return null;
  }
}
