'use client';
import { TxTypeBadge } from '@/components/ui/TxTypeBadge';
import { useState } from 'react';
import { HistoryDialog } from './HistoryDialog';

import { ExportButton } from '@/components/ExportButton';
import { AddressLabel } from '@/components/AddressLabel';
import { Badge } from '@/components/ui/Badge';
import { CURRENCY } from '@/lib/config';
import { Icons } from './icons';
import type { AddressData, Transaction } from './types';

interface AddressHeaderProps {
  address: string;
  data: AddressData;
  typeInfo: {
    label: string;
    color: string;
    description: string;
  };
}

export function AddressHeader({
  address,
  data,
  typeInfo,
}: AddressHeaderProps) {
  const [showHistory, setShowHistory] = useState(false);
  const hasHistory = data.type === 'transparent' && (data.transactionCount ?? data.transactions.length) > 0;
  return (
    <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
      <div className="flex flex-wrap items-center gap-3">
        {/* Post-quantum addresses reuse the transaction page's badge so the
            two pages show one design for the same thing. */}
        {typeInfo.color === 'pq'
          ? <TxTypeBadge category="bonsai" variant="subtle" />
          : <Badge color={typeInfo.color as 'purple' | 'gold' | 'muted'} icon={<Icons.Shield />}>{typeInfo.label}</Badge>}
        <AddressLabel address={address} />
      </div>
        <ExportButton
          data={{
            address: data.address,
            balance: data.balance,
            type: data.type,
            transactionCount: data.transactionCount,
            transactions: data.transactions.map((tx: Transaction) => ({
              txid: tx.txid,
              blockHeight: tx.blockHeight,
              timestamp: tx.timestamp,
              type: tx.type,
              amount: tx.amount,
              from: tx.from || null,
              to: tx.to || null,
              isCoinbase: tx.isCoinbase || false,
              isShielded: tx.isShielded || false,
              isShielding: tx.isShielding || false,
              isDeshielding: tx.isDeshielding || false,
            })),
          }}
          csvData={data.transactions}
          filename={`address-${address.slice(0, 12)}`}
          type="both"
          onExportHistory={hasHistory ? () => setShowHistory(true) : undefined}
          label="Export"
          csvHeaders={['TXID', 'Block', 'Timestamp', 'Type', `Amount (${CURRENCY})`]}
          csvMapper={(tx: Transaction) => [
            tx.txid,
            String(tx.blockHeight || ''),
            tx.timestamp == null ? '' : new Date(tx.timestamp * 1000).toISOString(),
            tx.type,
            tx.amount.toFixed(8),
          ]}
        />
        {showHistory && <HistoryDialog address={address} onClose={() => setShowHistory(false)} />}
    </div>
  );
}
