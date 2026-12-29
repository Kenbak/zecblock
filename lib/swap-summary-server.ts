import 'server-only';
import { getApiUrl } from '@/lib/api-config';
import { SWAP_VENUES, type SwapVenue } from '@/lib/fact-cards';
import { fetchWithDeadline, getServerRenderFetchTimeoutMs } from '@/lib/server-fetch';
import { summarizeSwaps, type SwapSummary } from '@/lib/swap-summary';

async function load(path: string): Promise<unknown> {
  try {
    const response = await fetchWithDeadline(`${getApiUrl()}${path}`, { next: { revalidate: 300 } }, Math.max(getServerRenderFetchTimeoutMs(), 2_000));
    return response.ok ? await response.json() : null;
  } catch {
    return null;
  }
}

/** Last 30 days per venue, or null when no venue answers in time. */
export async function loadSwapSummary(): Promise<SwapSummary | null> {
  const ids = Object.keys(SWAP_VENUES) as SwapVenue[];
  const payloads = await Promise.all(ids.map(id => load(SWAP_VENUES[id].path)));
  return summarizeSwaps(Object.fromEntries(ids.map((id, index) => [id, payloads[index]])));
}
