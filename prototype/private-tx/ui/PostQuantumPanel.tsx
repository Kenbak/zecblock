import { Card, CardBody } from '@/components/ui/Card';
import { PostQuantumFlowIcon, POST_QUANTUM_FLOW_COLORS, POST_QUANTUM_FLOW_LABELS } from '@/components/icons/post-quantum-flow';
import type { TxClassification } from '@/app/tx/[txid]/components/types';

// The public page's post-quantum panel (TxPostQuantumPanel) without the parts
// the private record doesn't carry: signature sizes come from decoded input
// scripts, and each key's signing budget from a separate public API request.
export function PostQuantumPanel({ classification }: { classification: TxClassification }) {
  if (!classification.hasBonsai) return null;
  const flow = classification.bonsaiFlow ?? 'into';
  return <Card className="mb-6">
    <CardBody>
      <div className="flex items-center gap-2">
        <span className={POST_QUANTUM_FLOW_COLORS[flow]}><PostQuantumFlowIcon flow={flow} size={18} /></span>
        <h2 className="text-xs font-mono text-muted uppercase tracking-wider">Post-quantum</h2>
      </div>
      <p className="mt-2 text-sm text-secondary">
        {POST_QUANTUM_FLOW_LABELS[flow]}.
        {flow === 'out' && <span className="text-cipher-orange"> Value leaving Bonsai coins is no longer protected by a hash-based signature.</span>}
      </p>
    </CardBody>
  </Card>;
}
