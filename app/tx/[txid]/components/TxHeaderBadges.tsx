'use client';

import { ExportButton } from '@/components/ExportButton';
import { Badge, StatusBadge } from '@/components/ui/Badge';
import { TxTypeBadge, type TxCategory } from '@/components/ui/TxTypeBadge';
import { NetworkIcon } from '@/components/icons/common';
import { getNetworkLabel } from '@/lib/network';
import type { TransactionData, TxClassification, TxType } from './types';
import { removedFromCirculation } from './zip233';
import { PostQuantumFlowIcon, POST_QUANTUM_FLOW_BADGE_LABELS } from '@/components/icons/post-quantum-flow';

interface TxHeaderBadgesProps {
  data: TransactionData;
  classification: TxClassification;
}

// The header's one categorical "Type" badge — same registry (label, color,
// AND icon) as every other Type column in the app (block table, /txs,
// /txs/shielded, mempool). No local icon logic needed — TxTypeBadge already
// carries the right icon for every category.
const TX_TYPE_TO_CATEGORY: Partial<Record<TxType, TxCategory>> = {
  COINBASE: 'coinbase',
  MIGRATION: 'migration',
  SPROUT: 'sprout',
  IRONWOOD: 'ironwood',
  ORCHARD: 'orchard',
  SHIELDED: 'sapling',
  SHIELDING: 'shielding',
  UNSHIELDING: 'unshielding',
  MIXED: 'mixed',
  BONSAI: 'bonsai',
  REGULAR: 'transparent',
};

export function TxHeaderBadges({ data, classification }: TxHeaderBadgesProps) {
  const { txType, allBridges } = classification;
  const category = TX_TYPE_TO_CATEGORY[txType];
  // The hexagon's arrow says which way value moved relative to Bonsai coins:
  // up into them, down out of them, both ways for a post-quantum transfer.
  const pqIcon = classification.bonsaiFlow
    ? <PostQuantumFlowIcon flow={classification.bonsaiFlow} size={14} />
    : undefined;
  // Same colours as the list's Flow column: orange when value left post-quantum.
  const pqColor = classification.bonsaiFlow === 'out' ? 'orange' as const : undefined;
  // And the words say it too: INTO / OUT OF POST-QUANTUM, like SHIELDING / DESHIELDING.
  const pqLabel = classification.bonsaiFlow ? POST_QUANTUM_FLOW_BADGE_LABELS[classification.bonsaiFlow] : undefined;
  const networkLabel = getNetworkLabel();

  return (
    <div className="flex items-center justify-between gap-2 mb-4 animate-fade-in-up">
      {/* General -> specific: network context, lifecycle status, bridge marker, then the tx category.
          All subtle — several badges sitting in one row read as one calm strip
          this way, with color living only in each icon rather than in four
          separate saturated fills. */}
      <div className="flex flex-wrap items-center gap-2 min-w-0 flex-1">
        <Badge color="muted" icon={<NetworkIcon />} variant="subtle">
          {networkLabel}
        </Badge>
        {data.status === 'stale' || data.isCanonical === false ? (
          <StatusBadge status="reorganized" variant="subtle" />
        ) : data.status === 'unknown' ? (
          <Badge color="muted" variant="subtle">UNKNOWN</Badge>
        ) : (
          <StatusBadge status="confirmed" variant="subtle" />
        )}
        {allBridges.length > 0 && (
          <Badge
            color="gold"
            variant="subtle"
            icon={
              <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  strokeWidth={2}
                  d="M8 7h12m0 0l-4-4m4 4l-4 4m0 6H4m0 0l4 4m-4-4l4-4"
                />
              </svg>
            }
          >
            {allBridges[0].direction === 'entry' ? 'BRIDGE IN' : 'BRIDGE OUT'}
          </Badge>
        )}
        {category && <TxTypeBadge category={category} variant="subtle" icon={category === 'bonsai' ? pqIcon : undefined} color={category === 'bonsai' ? pqColor : undefined} label={category === 'bonsai' ? pqLabel : undefined} />}
        {/* A shielding, deshielding, mixed or coinbase tx can also touch
            Bonsai coins; keep its type and mark the post-quantum side. */}
        {classification.hasBonsai && txType !== 'BONSAI' && (
          <TxTypeBadge category="bonsai" variant="subtle" icon={pqIcon} color={pqColor} label={pqLabel} />
        )}
        {removedFromCirculation(data) && (
          <Badge
            color="orange"
            variant="subtle"
            icon={
              <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                <circle cx="12" cy="12" r="9" strokeWidth={2} />
                <path strokeLinecap="round" strokeWidth={2} d="M8 12h8" />
              </svg>
            }
          >
            REMOVED FROM CIRCULATION
          </Badge>
        )}
      </div>
      <ExportButton
        data={{
          txid: data.txid,
          blockHeight: data.blockHeight,
          blockHash: data.blockHash,
          timestamp: data.timestamp,
          confirmations: data.confirmations,
          fee: data.fee,
          zip233AmountZat: data.zip233AmountZat ?? null,
          size: data.size,
          version: data.version,
          locktime: data.locktime,
          totalInput: data.totalInput,
          totalOutput: data.totalOutput,
          saplingSpendCount: data.saplingSpendCount,
          saplingOutputCount: data.saplingOutputCount,
          orchardActions: data.orchardActions,
          ironwoodActions: data.ironwoodActions ?? null,
          valueBalanceSproutZat: data.valueBalanceSproutZat ?? null,
          valueBalanceSaplingZat: data.valueBalanceSaplingZat ?? null,
          valueBalanceOrchardZat: data.valueBalanceOrchardZat ?? null,
          valueBalanceIronwoodZat: data.valueBalanceIronwoodZat ?? null,
          hasShieldedData: classification.hasShielded || data.hasSprout === true,
          inputs: data.inputs.map((i: any) => ({
            address: i.address || 'shielded',
            value: i.value,
            coinbase: i.coinbase || false,
          })),
          outputs: data.outputs.map((o: any) => ({
            address: o.scriptPubKey?.addresses?.[0] || 'shielded',
            value: o.value,
            index: o.n,
            spent: o.spent || false,
          })),
        }}
        filename={`tx-${data.txid.slice(0, 16)}`}
        type="json"
        label="Export"
      />
    </div>
  );
}
