import type { ReactNode } from 'react';

/**
 * Post-quantum (Bonsai, NU8) marks. The hexagon is to post-quantum what the
 * shield is to shielded pools: empty, it says a transaction involves Bonsai
 * coins; with an arrow, it says which way value moved. Bonsai coins stay
 * public, so this deliberately is not a shield. Flat top and bottom, points left
 * and right: with a point on top it read like a shield at icon sizes.
 */
export type PostQuantumFlow = 'into' | 'out' | 'within';

export const POST_QUANTUM_FLOW_LABELS: Record<PostQuantumFlow, string> = {
  into: 'Into post-quantum (Bonsai) coins',
  out: 'Out of post-quantum (Bonsai) coins',
  within: 'Between post-quantum (Bonsai) coins',
};

/** Type-badge text by direction, like SHIELDING / DESHIELDING for shielded pools. */
export const POST_QUANTUM_FLOW_BADGE_LABELS: Record<PostQuantumFlow, string> = {
  into: 'INTO POST-QUANTUM',
  out: 'OUT OF POST-QUANTUM',
  within: 'POST-QUANTUM',
};

// Same rule as the shield: towards the stronger protection is green-family
// (the post-quantum colour), away from it is orange.
export const POST_QUANTUM_FLOW_COLORS: Record<PostQuantumFlow, string> = {
  into: 'text-cipher-pq',
  out: 'text-cipher-orange',
  within: 'text-cipher-pq',
};

function HexOutline({ size = 20, children }: { size?: number; children?: ReactNode }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path d="M2.5 12l4.75-8.2h9.5L21.5 12l-4.75 8.2h-9.5z" stroke="currentColor" strokeWidth={1.5} strokeLinejoin="round" />
      {children}
    </svg>
  );
}

/** Empty hexagon: the transaction involves post-quantum coins. */
export function PostQuantumMarkIcon({ size = 16 }: { size?: number }) {
  return <HexOutline size={size} />;
}

/** Hexagon with three bars: post-quantum statistics (home stats widget). */
export function PostQuantumStatsIcon({ size = 16 }: { size?: number }) {
  return (
    <HexOutline size={size}>
      <path d="M9 15.5v-3M12 15.5v-6M15 15.5v-4.5" stroke="currentColor" strokeWidth={1.5} strokeLinecap="round" />
    </HexOutline>
  );
}

/** Hexagon with the direction value moved relative to post-quantum coins. */
export function PostQuantumFlowIcon({ flow, size = 20 }: { flow: PostQuantumFlow; size?: number }) {
  const arrow = flow === 'into' ? 'M12 16V8M8.5 11.5L12 8l3.5 3.5'
    : flow === 'out' ? 'M12 8v8M8.5 12.5L12 16l3.5-3.5'
    : 'M8 10h8l-2.5-2.5M16 14H8l2.5 2.5';
  return (
    <HexOutline size={size}>
      <path d={arrow} stroke="currentColor" strokeWidth={1.5} strokeLinecap="round" strokeLinejoin="round" />
    </HexOutline>
  );
}
