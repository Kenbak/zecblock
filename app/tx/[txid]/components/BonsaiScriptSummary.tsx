/** Decoded post-quantum (Bonsai) input script, from the API's pqvin decode. */
export interface BonsaiScript {
  kind: 'single' | 'multisig' | 'unknown';
  threshold: number | null;
  publicKeys: string[];
  signatureBytes: number[];
  scriptBytes: number;
  bodyBytes: number;
}

function kb(bytes: number) {
  return `${(bytes / 1000).toLocaleString('en-US', { maximumFractionDigits: 2 })} KB`;
}

function shortKey(hex: string) {
  return `${hex.slice(0, 8)}…${hex.slice(-6)}`;
}

/**
 * One line instead of ~15,700 hex characters: how the coin was unlocked
 * (single key or k-of-n), the signatures and their size, and the 40-byte
 * Bonsai public keys. Sizes are the signature pushes as decoded: 7,813 B
 * (signature plus a sighash type byte) before Common#865, the bare 7,812-byte
 * signature after it.
 */
export function BonsaiScriptSummary({ script }: { script: BonsaiScript }) {
  const keys = script.publicKeys.length;
  const sigs = script.signatureBytes.length;
  const how = script.kind === 'single' ? 'Single-key spend'
    : script.kind === 'multisig' ? `${script.threshold ?? '?'}-of-${keys} multisig`
    : 'Unrecognised post-quantum script';
  return (
    <p className="mt-1 text-caption text-muted font-mono leading-relaxed">
      <span className="text-cipher-pq">{how}</span>
      {' · '}{sigs.toLocaleString('en-US')} hash-based signature{sigs === 1 ? '' : 's'}
      {sigs > 0 && <> ({script.signatureBytes.map(b => `${b.toLocaleString('en-US')} B`).join(', ')})</>}
      {keys > 0 && <>{' · '}{keys === 1 ? 'public key' : `${keys} public keys`} {script.publicKeys.map(shortKey).join(', ')} (40 B each)</>}
      {' · '}script {kb(script.scriptBytes)}
    </p>
  );
}
