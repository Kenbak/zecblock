import type { Metadata } from 'next';
import { cache } from 'react';
import { notFound, redirect } from 'next/navigation';
import {
  buildPageMetadata,
  getApiUrl,
  getBaseUrl,
  getNetwork,
  getHubQueueStatus,
  getTxResolution,
  truncateHash,
  formatNumber,
  type TxMeta,
} from '@/lib/seo';
import { fetchWithDeadline } from '@/lib/server-fetch';
import { CopyButton } from '@/components/CopyButton';
import { clientShellWhenUnavailable } from '@/lib/isr-fallback';

type Props = {
  params: Promise<{ txid: string }>;
  children: React.ReactNode;
};

// No page-level revalidate — the fetch-level values inside getTxResolution
// control ISR dynamically: 300s for confirmed txs, 10s for pending/absent.

export function generateStaticParams(): Array<{ txid: string }> {
  return [];
}

function getTxType(meta: { isCoinbase: boolean; hasShielded: boolean; orchardActions: number }): string {
  if (meta.isCoinbase) return 'Coinbase';
  if (meta.orchardActions > 0 && !meta.hasShielded) return 'Orchard Shielded';
  if (meta.hasShielded) return 'Shielded';
  return 'Transparent';
}

type TransactionStatus = 'Confirmed' | 'Pending' | 'Queued' | 'Reorganized' | 'Unknown';

type AlternateHashResolution = 'block' | 'finalizer' | 'absent' | 'unavailable';

const resolveAlternateHash = cache(async (hash: string): Promise<AlternateHashResolution> => {
  try {
    const blockResponse = await fetchWithDeadline(`${getApiUrl()}/v1/blocks/${hash}?summary=1`, {
      next: { revalidate: 300 },
    });
    if (blockResponse.ok) return 'block';
    if (blockResponse.status !== 404 && blockResponse.status !== 410) return 'unavailable';

    if (getNetwork() !== 'crosslink-testnet') return 'absent';

    const finalizerResponse = await fetchWithDeadline(`${getApiUrl()}/v1/crosslink/finalizers/${hash}`, {
      next: { revalidate: 300 },
    });
    if (finalizerResponse.ok) return 'finalizer';
    if (finalizerResponse.status === 404 || finalizerResponse.status === 410) return 'absent';
    return 'unavailable';
  } catch {
    return 'unavailable';
  }
});

function getTransactionStatus(meta: TxMeta | null): TransactionStatus {
  if (!meta) return 'Unknown';
  if (meta.status === 'confirmed') return 'Confirmed';
  if (meta.status === 'pending') return 'Pending';
  if (meta.status === 'stale') return 'Reorganized';
  return 'Unknown';
}

function getStatusDescription(status: TransactionStatus, meta: TxMeta | null): string {
  if (status === 'Confirmed' && meta) {
    // No confirmation count: this text is cached server HTML and the count
    // would be stale (e.g. "2") next to the live count in the page details.
    return `Included in canonical Zcash block #${formatNumber(meta.blockHeight)}.`;
  }

  if (status === 'Pending') {
    return 'Waiting in the Zcash mempool with 0 confirmations. This page updates after the transaction is mined.';
  }

  if (status === 'Queued') {
    return 'Held by a zero-indexer hub for its next batch flush, outside every mempool. This page updates after the hub publishes the batch.';
  }

  if (status === 'Reorganized' && meta) {
    return `Previously recorded in block #${formatNumber(meta.blockHeight)}, but that block is no longer on the canonical chain.`;
  }

  return 'ZecBlock cannot currently verify this transaction state. The transaction may be unindexed, absent, or temporarily unavailable from the data service.';
}

function getNetworkName(): string {
  const network = getNetwork();
  if (network === 'mainnet') return 'Zcash mainnet';
  if (network === 'testnet') return 'Zcash testnet (TAZ)';
  return 'Zcash Crosslink testnet';
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { txid } = await params;
  const normalizedTxid = txid.toLowerCase();
  const path = `/tx/${normalizedTxid}`;

  if (!/^[a-fA-F0-9]{64}$/.test(txid)) {
    return buildPageMetadata({
      title: 'Invalid Zcash Transaction | ZecBlock',
      description: 'This transaction identifier is not a valid 64-character Zcash transaction hash.',
      path,
      index: false,
      canonical: false,
    });
  }

  const resolution = await getTxResolution(normalizedTxid);

  if (resolution.state === 'unavailable') {
    const fallback = buildPageMetadata({
      title: `Zcash Transaction ${truncateHash(normalizedTxid)} Status Unknown | ZecBlock`,
      description: `ZecBlock cannot currently verify the status of Zcash transaction ${truncateHash(normalizedTxid)} because a required data service is temporarily unavailable.`,
      path,
      index: false,
      canonical: true,
    });
    return clientShellWhenUnavailable(fallback, 'transaction detail metadata');
  }

  if (resolution.state === 'absent') {
    const hubQueue = await getHubQueueStatus(normalizedTxid);
    if (hubQueue === 'unavailable') {
      return clientShellWhenUnavailable(buildPageMetadata({
        title: `Zcash Transaction ${truncateHash(normalizedTxid)} Status Unknown | ZecBlock`,
        description: `ZecBlock cannot currently verify the status of Zcash transaction ${truncateHash(normalizedTxid)} because a required data service is temporarily unavailable.`,
        path,
        index: false,
        canonical: true,
      }), 'transaction hub queue metadata');
    }
    if (hubQueue) {
      return buildPageMetadata({
        title: `Queued Zcash Transaction ${truncateHash(normalizedTxid)} | ZecBlock`,
        description: `Zcash transaction ${truncateHash(normalizedTxid)} is queued at a zero-indexer hub and publishes at the hub's next batch flush.`,
        path,
        index: false,
        canonical: true,
      });
    }
    return buildPageMetadata({
      title: `Zcash Transaction ${truncateHash(normalizedTxid)} Not Found | ZecBlock`,
      description: `ZecBlock could not find Zcash transaction ${truncateHash(normalizedTxid)} in the confirmed index or mempool.`,
      path,
      index: false,
      canonical: false,
    });
  }

  const tx = resolution.meta;

  const txType = getTxType(tx);
  const status = getTransactionStatus(tx);
  const isPending = status === 'Pending';
  const isConfirmed = status === 'Confirmed';
  const title = isPending
    ? `Pending Zcash Transaction ${truncateHash(tx.txid)} | ZecBlock`
    : isConfirmed
      ? `Zcash Transaction ${truncateHash(tx.txid)} | ZecBlock`
      : status === 'Reorganized'
        ? `Reorganized Zcash Transaction ${truncateHash(tx.txid)} | ZecBlock`
        : `Zcash Transaction ${truncateHash(tx.txid)} Status Unknown | ZecBlock`;
  const description = isPending
    ? `${txType} Zcash transaction currently pending in the mempool with 0 confirmations. This page updates when the transaction is mined.`
    : isConfirmed
      // No confirmation count: it is stale as soon as the page is cached.
      ? `${txType} Zcash transaction confirmed in block #${formatNumber(tx.blockHeight)}. ${
        tx.isCoinbase
          ? "Pays out this block's reward."
          : tx.hasShielded || tx.orchardActions > 0
            ? 'Includes shielded components whose amounts and addresses are not publicly visible.'
            : 'All inputs and outputs are public.'
      }`
      : status === 'Reorganized'
        ? `This Zcash transaction is no longer verified in its recorded block after a chain reorganization. ZecBlock will update this page if it returns to the mempool or confirms again.`
        : `ZecBlock has a record for this Zcash transaction but cannot currently verify its canonical-chain status.`;

  return buildPageMetadata({
    title,
    description,
    path,
    index: isPending || isConfirmed,
    imageAlt: `${status} Zcash transaction ${truncateHash(tx.txid)}`,
  });
}

export default async function TxLayout({ params, children }: Props) {
  const { txid } = await params;

  // The syntax check is authoritative. A valid-looking hash is not treated as
  // absent here because API and mempool failures are intentionally represented
  // as an unknown state, and the client may still redirect block/finalizer IDs.
  if (!/^[a-fA-F0-9]{64}$/.test(txid)) {
    notFound();
  }

  const normalizedTxid = txid.toLowerCase();
  const resolution = await getTxResolution(normalizedTxid);

  if (resolution.state === 'unavailable') {
    clientShellWhenUnavailable(undefined, 'transaction detail');
  }

  let hubQueued = false;
  if (resolution.state === 'absent') {
    const alternate = await resolveAlternateHash(normalizedTxid);
    if (alternate === 'block') redirect(`/block/${normalizedTxid}`);
    if (alternate === 'finalizer') redirect(`/finalizer/${normalizedTxid}`);
    if (alternate === 'absent') {
      const hubQueue = await getHubQueueStatus(normalizedTxid);
      // A hub that cannot be asked is an unknown state, not a missing one:
      // render the client shell, which keeps checking, instead of a 404.
      if (hubQueue === 'unavailable') clientShellWhenUnavailable(undefined, 'transaction hub queue');
      else if (hubQueue) hubQueued = true;
      else notFound();
    } else {
      clientShellWhenUnavailable(undefined, 'transaction alternate hash resolution');
    }
  }

  const tx = resolution.state === 'found' ? resolution.meta : null;
  const status = hubQueued ? 'Queued' : getTransactionStatus(tx);
  const statusDescription = getStatusDescription(status, tx);
  const networkName = getNetworkName();
  const baseUrl = getBaseUrl();
  const canonicalUrl = `${baseUrl}/tx/${normalizedTxid}`;
  const txType = tx ? getTxType(tx) : null;

  const variableMeasured: Array<Record<string, string | number>> = [
    {
      '@type': 'PropertyValue',
      name: 'Network',
      value: networkName,
    },
    {
      '@type': 'PropertyValue',
      name: 'Transaction status',
      value: status,
    },
  ];

  if (txType) {
    variableMeasured.push({
      '@type': 'PropertyValue',
      name: 'Transaction type',
      value: txType,
    });
  }

  if (tx && tx.blockHeight > 0 && status !== 'Pending') {
    variableMeasured.push({
      '@type': 'PropertyValue',
      name: status === 'Reorganized' ? 'Recorded block height' : 'Block height',
      value: tx.blockHeight,
    });
  }

  // Confirmations are left out on purpose: a confirmed count goes stale in
  // the cached HTML. Pending transactions have 0 until mined.
  if (status === 'Pending') {
    variableMeasured.push({
      '@type': 'PropertyValue',
      name: 'Confirmations',
      value: 0,
    });
  }

  const transactionJsonLd = {
    '@context': 'https://schema.org',
    '@type': 'WebPage',
    '@id': `${canonicalUrl}#webpage`,
    url: canonicalUrl,
    name: `Zcash transaction ${normalizedTxid}`,
    description: statusDescription,
    isPartOf: { '@id': `${baseUrl}/#website` },
    mainEntity: {
      '@type': 'Dataset',
      '@id': `${canonicalUrl}#transaction`,
      name: `Zcash transaction ${normalizedTxid}`,
      url: canonicalUrl,
      description: statusDescription,
      creator: { '@id': 'https://zecblock.com/#organization' },
      isPartOf: { '@id': `${baseUrl}/#website` },
      identifier: {
        '@type': 'PropertyValue',
        propertyID: 'Zcash transaction ID',
        value: normalizedTxid,
      },
      variableMeasured,
    },
  };

  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{
          __html: JSON.stringify(transactionJsonLd).replace(/</g, '\\u003c'),
        }}
      />
      <section
        className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pt-6 sm:pt-12"
        aria-labelledby="transaction-heading"
      >
        <p className="text-xs font-mono text-muted tracking-wider">&gt; TX_LOOKUP</p>
        <h1 id="transaction-heading" className="type-page mt-2">
          <span className="block type-page text-primary">
            Zcash Transaction
          </span>{' '}
          <span className="mt-2 flex items-center gap-2 min-w-0">
            <span className="text-sm sm:text-base font-mono font-normal text-primary break-all">
              {normalizedTxid}
            </span>
            <CopyButton text={normalizedTxid} size="sm" className="shrink-0" />
          </span>
        </h1>
        <p className="sr-only">{statusDescription}</p>
      </section>
      {children}
    </>
  );
}
