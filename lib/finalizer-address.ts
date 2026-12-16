/**
 * Crosslink finalizer addresses (`zfinv1…`).
 *
 * Format (crosslink_monolith `zcash_primitives::bft::FinalizerAddress`):
 * the prefix `zfinv1` followed by exactly 128 base64url characters encoding
 * 96 bytes: the finalizer's 32-byte public key in RAW byte order, then a
 * 64-byte ed25519 signature over a fixed message. There is no checksum; the
 * signature is the integrity check, which this explorer does not verify.
 *
 * Because the address embeds a signature, it cannot be derived from a key:
 * an explorer only knows a finalizer's address when the node reports it
 * (the current roster). The key, however, can always be read back out of an
 * address, which is what search and the finalizer route use.
 */

export const FINALIZER_ADDRESS_PREFIX = 'zfinv1';
export const FINALIZER_ADDRESS_PATTERN = /^zfinv1[A-Za-z0-9_-]{128}$/;

const B64URL = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';

export function isFinalizerAddress(value: unknown): value is string {
  return typeof value === 'string' && FINALIZER_ADDRESS_PATTERN.test(value);
}

/**
 * The raw-order hex public key carried by a `zfinv1` address, or null for
 * anything that is not structurally a v1 finalizer address. Raw order is the
 * order ZecBlock stores and links (`/finalizer/<raw>`).
 */
export function finalizerKeyFromAddress(value: unknown): string | null {
  if (!isFinalizerAddress(value)) return null;
  const payload = value.slice(FINALIZER_ADDRESS_PREFIX.length);
  const bytes: number[] = [];
  // 11 groups of 4 chars = 33 bytes; the key is the first 32.
  for (let i = 0; i < 44; i += 4) {
    const [a, b, c, d] = [0, 1, 2, 3].map(j => B64URL.indexOf(payload[i + j]));
    bytes.push((a << 2 | b >> 4) & 0xff, (b << 4 | c >> 2) & 0xff, (c << 6 | d) & 0xff);
  }
  return bytes.slice(0, 32).map(byte => byte.toString(16).padStart(2, '0')).join('');
}

/** `zfinv1Smqve5…q3QYutz` style shortening for tables and badges. */
export function shortFinalizerAddress(address: string, lead = 12, tail = 6): string {
  if (address.length <= lead + tail + 1) return address;
  return `${address.slice(0, lead)}…${address.slice(-tail)}`;
}

/** Map raw finalizer key → zfinv1 address for the members that carry one. */
export function finalizerAddressMap(
  roster: ReadonlyArray<{ identity?: unknown; finalizer_address?: unknown }> | null | undefined,
): Map<string, string> {
  const map = new Map<string, string>();
  if (!Array.isArray(roster)) return map;
  for (const member of roster) {
    if (typeof member?.identity !== 'string' || !isFinalizerAddress(member.finalizer_address)) continue;
    const key = member.identity.toLowerCase();
    // Never show an address that does not carry this member's key.
    if (finalizerKeyFromAddress(member.finalizer_address) !== key) continue;
    map.set(key, member.finalizer_address);
  }
  return map;
}
