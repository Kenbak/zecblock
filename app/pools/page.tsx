import { PoolsClient } from './PoolsClient';
import { loadPoolSummaryText } from '@/lib/pool-summary-server';

export const revalidate = 300;

export default async function PoolsPage() {
  const text = await loadPoolSummaryText();
  return <PoolsClient liveSummary={text ? (
    <p className="mt-3" data-testid="pools-live-summary">
      {[text.lead, text.split, text.change].filter(Boolean).join(' ')}
      {text.stamp && <span className="block mt-1 text-caption text-muted">{text.stamp}</span>}
    </p>
  ) : null} />;
}
