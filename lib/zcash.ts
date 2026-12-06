/**
 * Detect an address family from its prefix for routing/search hints only.
 * Authoritative checksum and receiver validation happens in the API and the
 * zcash_address WASM decoder; callers must not treat this as validation.
 */
/**
 * True for a post-quantum (Bonsai) transparent address: a ZIP 316 Revision 2
 * `tu` Unified Address naming one Bonsai lock (draft NU8 PQ transparent ZIP).
 * Bonsai coins are public like other transparent coins and share the
 * transparent pool; only their signature scheme differs.
 */
export function isBonsaiAddress(address: string | null | undefined): boolean {
  return !!address && /^(?:tu|tutest|turegtest)1/.test(address);
}

export function detectAddressType(address: string): 'shielded' | 'transparent' | 'unified' | 'tex' | 'pq' | 'invalid' {
  // Post-quantum (PQ) transparent addresses (draft NU8 PQ transparent ZIP): a
  // ZIP 316 Revision 2 `tu` Unified Address naming one Bonsai lock.
  if (/^(?:tu|tutest|turegtest)1/.test(address)) {
    return 'pq';
  }
  if (address.startsWith('utest') || address.startsWith('u1')) {
    return 'unified';
  }
  if (address.startsWith('ztestsapling') || address.startsWith('zs')) {
    return 'shielded';
  }
  // TEX addresses (ZIP 320): Bech32m re-encodings of a P2PKH address
  if (address.startsWith('textest1') || address.startsWith('tex1')) {
    return 'tex';
  }
  // Transparent addresses: tm (testnet P2PKH), t1 (mainnet P2PKH), t2 (testnet P2SH), t3 (mainnet P2SH)
  if (address.startsWith('tm') || address.startsWith('t1') || address.startsWith('t2') || address.startsWith('t3')) {
    return 'transparent';
  }
  return 'invalid';
}
