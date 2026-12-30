'use client';

import { usePathname } from 'next/navigation';
import { PageHeader } from '@/components/ui/SectionHeader';
import { missingCopy, MissingTransactionBody } from './[txid]/components/MissingTransaction';
import { useTxExpiry } from './[txid]/components/useTxExpiry';

/** not-found.tsx receives no params, so the transaction ID comes from the path. */
export function MissingTransactionPage() {
  const txid = /^\/tx\/([a-f0-9]{64})\/?$/i.exec(usePathname() ?? '')?.[1]?.toLowerCase();
  const expiry = useTxExpiry(txid);
  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 sm:py-16">
      <PageHeader
        eyebrow="404"
        title={expiry === undefined ? 'Looking up transaction…' : missingCopy('no-record', expiry).title}
        subtitle={txid ? <span className="text-sm sm:text-base font-mono text-primary break-all">{txid}</span> : undefined}
      />
      {expiry !== undefined && <MissingTransactionBody reason="no-record" expiry={expiry} />}
    </div>
  );
}
