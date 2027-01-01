'use client';

import Link from 'next/link';
import type { addressNetworkNotice } from '@/lib/address-network';
import { CURRENCY, NETWORK, MAINNET_URL, TESTNET_URL } from '@/lib/config';
import { isBonsaiAddress } from '@/lib/zcash';

interface AddressStateProps {
  address: string;
  copiedText: string | null;
  onCopy: (text: string, label: string) => void;
}

export function WrongNetworkView({ address, notice }: {
  address: string;
  notice: NonNullable<ReturnType<typeof addressNetworkNotice>>;
}) {
  const url = notice.target === 'mainnet' ? MAINNET_URL : TESTNET_URL;
  return <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pt-5 pb-12">
    <section role="status" className="rounded-xl border border-cipher-border bg-cipher-card p-5 sm:p-7">
      <h2 className="text-base font-semibold text-primary">{notice.title}</h2>
      <p className="mt-2 text-sm text-muted max-w-2xl">
        {notice.description} This site shows {NETWORK === 'crosslink' ? 'Crosslink' : NETWORK}, so there is no balance to show here.
      </p>
      {notice.target && (
        <a href={`${url}/address/${encodeURIComponent(address)}`} className="inline-flex mt-5 rounded border border-cipher-border px-4 py-2 text-sm text-secondary hover:bg-cipher-hover">
          Open it on the {notice.target} explorer
        </a>
      )}
    </section>
  </div>;
}

export function EmptyAddressView({ address }: AddressStateProps) {
  return <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pt-5 pb-12">
    <section aria-label={`Activity for ${address}`} role="status" className="rounded-xl border border-cipher-border bg-cipher-card p-5 sm:p-7">
      <p className="text-xs font-mono text-muted uppercase tracking-wider">Public balance</p>
      <p className="mt-3 text-3xl text-primary font-mono">0.00 <span className="text-base text-muted">{CURRENCY}</span></p>
      <h2 className="mt-6 text-base font-semibold text-primary">No indexed activity</h2>
      {isBonsaiAddress(address) ? <>
        <p className="mt-2 text-sm text-muted">The index has no transaction history for this post-quantum (Bonsai) address.</p>
        <p className="mt-2 text-sm text-muted max-w-2xl">Post-quantum addresses start with <span className="font-mono">tu1</span> on mainnet, <span className="font-mono">tutest1</span> on testnet and <span className="font-mono">turegtest1</span> on regtest devnets. An address from another network never has activity here.</p>
      </> : <p className="mt-2 text-sm text-muted">The index has no transaction history for this transparent address.</p>}
    </section>
  </div>;
}

export function IndexingIssueView({ address }: AddressStateProps) {
  return <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pt-5 pb-12">
    <section aria-label={`Activity for ${address}`} role="status" className="rounded-xl border border-cipher-border bg-cipher-card p-5 sm:p-7">
      <h2 className="text-base font-semibold text-primary">Address activity is unavailable</h2>
      <p className="mt-2 text-sm text-muted max-w-2xl">The explorer could not retrieve this address’s public history. This does not mean its balance is zero or that it has no transactions.</p>
      <Link href="/" className="inline-flex mt-5 rounded border border-cipher-border px-4 py-2 text-sm text-secondary hover:bg-cipher-hover">Explorer home →</Link>
    </section>
  </div>;
}
