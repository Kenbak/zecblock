'use client';

import Link from 'next/link';
import { Card, CardBody } from '@/components/ui/Card';
import { useApiQuery } from '@/hooks/useApiQuery';
import { isBonsaiAddress } from '@/lib/zcash';
import { bonsaiBudgetView } from '@/lib/bonsai-budget';
import { PostQuantumFlowIcon, POST_QUANTUM_FLOW_COLORS, POST_QUANTUM_FLOW_LABELS } from '@/components/icons/post-quantum-flow';
import type { TransactionData, TxClassification } from './types';

/**
 * What is specific to a post-quantum (Bonsai, NU8) transaction: which way
 * value moved, how much of the transaction its hash-based signatures take,
 * and how much of each spending key's signing budget is used.
 */

interface BonsaiInputScript { signatureBytes?: number[] }

const TEXT_TONE = { ok: 'text-cipher-pq', warn: 'text-cipher-orange', danger: 'text-cipher-coral' } as const;

function kb(bytes: number) {
  return `${(bytes / 1000).toLocaleString('en-US', { maximumFractionDigits: 2 })} KB`;
}

function shortAddress(address: string) {
  return `${address.slice(0, 10)}…${address.slice(-6)}`;
}

/** One spending key's budget, from the address API the address page uses. */
function KeyBudget({ address }: { address: string }) {
  const { data } = useApiQuery<{ bonsai?: { signaturesUsed: number; regularKeyLimit: number; custodyKeyLimit: number } }>(
    `/v1/addresses/${encodeURIComponent(address)}`);
  const view = data?.bonsai ? bonsaiBudgetView(data.bonsai) : null;
  const tone = view ? TEXT_TONE[view.tone] : 'text-muted';
  return (
    <li className="flex flex-wrap items-baseline gap-x-2 text-sm">
      <Link href={`/address/${address}`} prefetch={false} className="font-mono text-primary hover:underline">{shortAddress(address)}</Link>
      <span className={`font-mono ${tone}`}>{view ? view.used.toLocaleString('en-US') : '…'}</span>
      <span className="text-muted text-xs">
        {view ? `signature${view.used === 1 ? '' : 's'} used · ${view.pctLabel} of a ${view.basis} key's limit${view.pastRegularLimit ? ' (past the regular-key limit)' : ''}` : 'signatures used'}
      </span>
    </li>
  );
}

export function TxPostQuantumPanel({ data, classification }: { data: TransactionData; classification: TxClassification }) {
  if (!classification.hasBonsai) return null;
  const flow = classification.bonsaiFlow ?? 'into';
  const inputs = (data.inputs ?? []) as Array<{ address?: string | null; bonsaiScript?: BonsaiInputScript | null }>;
  const signatures = inputs.flatMap((input) => input.bonsaiScript?.signatureBytes ?? []);
  const signatureBytes = signatures.reduce((sum, b) => sum + b, 0);
  const size = Number(data.size) || 0;
  const spendingKeys = [...new Set(inputs.map((i) => i.address).filter((a): a is string => !!a && isBonsaiAddress(a)))].slice(0, 3);

  return (
    <Card className="mb-6">
      <CardBody>
        <div className="flex items-center gap-2">
          <span className={POST_QUANTUM_FLOW_COLORS[flow]}><PostQuantumFlowIcon flow={flow} size={18} /></span>
          <h2 className="text-xs font-mono text-muted uppercase tracking-wider">Post-quantum</h2>
        </div>
        <p className="mt-2 text-sm text-secondary">
          {POST_QUANTUM_FLOW_LABELS[flow]}.
          {flow === 'out' && (
            <span className="text-cipher-orange"> Value leaving Bonsai coins is no longer protected by a hash-based signature.</span>
          )}
        </p>

        {signatures.length > 0 && (
          <p className="mt-3 text-sm text-secondary">
            <span className="font-mono text-primary">{signatures.length.toLocaleString('en-US')}</span> hash-based signature{signatures.length === 1 ? '' : 's'},{' '}
            <span className="font-mono text-primary">{kb(signatureBytes)}</span>
            {size > 0 && <> of this transaction&apos;s <span className="font-mono">{kb(size)}</span> ({Math.round((signatureBytes / size) * 100)}%)</>}.
          </p>
        )}

        {spendingKeys.length > 0 && (
          <div className="mt-3">
            <p className="text-xs text-muted">Signatures seen on chain from the spending key{spendingKeys.length === 1 ? '' : 's'} (each Bonsai key can sign a limited number of times; the chain doesn&apos;t show whether it is a regular or high-volume key):</p>
            <ul className="mt-1 space-y-1">
              {spendingKeys.map((address) => <KeyBudget key={address} address={address} />)}
            </ul>
          </div>
        )}
      </CardBody>
    </Card>
  );
}
