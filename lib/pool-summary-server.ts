import 'server-only';
import { getApiUrl } from '@/lib/api-config';
import { CURRENCY } from '@/lib/config';
import { describePoolSummary, parsePoolSummary, type PoolSummaryText } from '@/lib/pool-summary';
import { fetchWithDeadline, getServerRenderFetchTimeoutMs } from '@/lib/server-fetch';

/** Current shielded-supply sentences, or null when the API does not answer in time. */
export async function loadPoolSummaryText(): Promise<PoolSummaryText | null> {
  try {
    const response = await fetchWithDeadline(
      `${getApiUrl()}/v1/shielded-pools/overview`,
      { next: { revalidate: 300 } },
      Math.max(getServerRenderFetchTimeoutMs(), 3_000),
    );
    if (!response.ok) return null;
    const summary = parsePoolSummary(await response.json());
    return summary ? describePoolSummary(summary, CURRENCY) : null;
  } catch {
    return null;
  }
}
