import Link from 'next/link';
import { PoolsClient } from './PoolsClient';
import { loadPoolSummaryText, loadSaplingPause } from '@/lib/pool-summary-server';

export const revalidate = 300;

export default async function PoolsPage() {
  const [text, pause] = await Promise.all([loadPoolSummaryText(), loadSaplingPause()]);
  return <PoolsClient liveSummary={<>
    {text && <p className="mt-3" data-testid="pools-live-summary">
      {[text.lead, text.split, text.change].filter(Boolean).join(' ')}
      {text.stamp && <span className="block mt-1 text-caption text-muted">{text.stamp}</span>}
    </p>}
    {pause && <p className="mt-3">
      {pause.lead}{' '}
      <Link href={`/block/${pause.height}`} prefetch={false} className="underline underline-offset-4">
        {pause.height.toLocaleString('en-US')}
      </Link>{pause.detail}
    </p>}
  </>} />;
}
