import Link from 'next/link';
import { votingWalletsFor } from '@/lib/governance';
import Image from 'next/image';
import { OpenOnHash } from './OpenOnHash';

const ZODL_GUIDE = 'https://zodl.com/zodl-3-10-0-coinholder-polling-with-ironwood-support/';

const WALLET_LOGOS = { zodl: '/brands/zodl.png', vizor: '/brands/vizor.png', zkool: '/brands/wallets/zkool.png' } as const;

/** General instructions; eligibility and availability belong to each poll. */
export function HowToVote({ snapshotHeight, roundId, plain = false }: { snapshotHeight?: number; roundId?: string; /** No card, for the hub. */ plain?: boolean }) {
  const wallets = votingWalletsFor(roundId);
  const only = wallets.length === 1 ? wallets[0] : null;
  return (
    <details
      id="how-to-vote"
      className={`group scroll-mt-48 ${plain ? '' : 'rounded-xl border border-cipher-border bg-cipher-card'}`}
    >
      <summary className={`flex cursor-pointer list-none flex-wrap items-center justify-between gap-x-4 gap-y-1 py-3 [&::-webkit-details-marker]:hidden ${plain ? '' : 'px-4 sm:px-5'}`}>
        <span className="text-sm font-semibold text-primary">How to vote <span className="ml-1 inline-block text-muted transition-transform group-open:rotate-90" aria-hidden="true">›</span></span>
        {only && <span className="text-xs text-muted">In {only.name} only</span>}
      </summary>
      <div className={plain ? 'pb-2' : 'border-t border-cipher-border-subtle px-4 pb-4 sm:px-5'}>
      <ol className="mt-4 grid gap-5 md:grid-cols-3">
        <li>
          <h3 className="text-sm font-medium text-primary">1. Open a supported wallet</h3>
          <p className="mt-2 text-sm leading-relaxed text-secondary">{only ? <>This poll is supported in <span className="font-medium text-primary">{only.name}</span> only. </> : null}Update your wallet to the latest version and let it finish syncing. Use its voting section to find the poll.</p>
          <div className="mt-2 flex flex-wrap gap-x-4 gap-y-2 text-xs text-cipher-gold">
            {wallets.map(w => <a key={w.id} href={w.href} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1.5 hover:underline"><Image src={WALLET_LOGOS[w.id]} alt="" width={16} height={16} className="h-4 w-4 rounded" />{w.name} ↗</a>)}
          </div>
        </li>
        <li>
          <h3 className="text-sm font-medium text-primary">2. Check your eligible balance</h3>
          <p className="mt-2 text-sm leading-relaxed text-secondary">Follow the wallet’s eligibility check. Each poll uses a snapshot: an earlier point in the blockchain used to determine which funds can vote.</p>
          {snapshotHeight !== undefined && (
            <Link href={`/block/${snapshotHeight}`} prefetch={false} className="mt-2 inline-block text-xs text-cipher-gold hover:underline">
              This poll’s snapshot: block {snapshotHeight.toLocaleString('en-US')} →
            </Link>
          )}
        </li>
        <li>
          <h3 className="text-sm font-medium text-primary">3. Review, choose &amp; submit</h3>
          <p className="mt-2 text-sm leading-relaxed text-secondary">Read the proposals, choose your answers or abstain where offered, then submit in your wallet before the deadline. Check the wallet’s status to confirm submission.</p>
        </li>
      </ol>

      <div className="mt-5 border-t border-cipher-border-subtle pt-3 text-xs leading-relaxed">
        {wallets.some(w => w.id === 'zodl') && <p className="mb-2 text-secondary">
          <span className="font-medium text-primary">Using Zodl?</span>{' '}
          Open Settings → Coinholder Polling → select the poll.{' '}
          <a href={ZODL_GUIDE} target="_blank" rel="noopener noreferrer" className="text-cipher-gold hover:underline">Wallet guide ↗</a>
        </p>}
        <p className="text-muted">No poll or eligible balance showing? Check that your wallet supports this poll and has finished syncing. Your current balance alone does not establish eligibility.</p>
        <p className="mt-2 text-muted">ZecBlock never asks for your recovery phrase or private keys. You do not send ZEC to ZecBlock to vote.</p>
        <a href="https://shieldedlabs.net/governance/" target="_blank" rel="noopener noreferrer" className="mt-2 inline-block text-muted underline decoration-cipher-border underline-offset-4 hover:text-secondary">Supported wallets &amp; participation information ↗</a>
      </div>
      </div>
      <OpenOnHash id="how-to-vote" />
    </details>
  );
}
