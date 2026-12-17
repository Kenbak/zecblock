// Crosslink finalizer addresses come from a live roster poll. The private
// explorer is mainnet-only and makes no ordinary API requests, so no
// finalizer has a known address here.
const NONE: Map<string, string> = new Map();

export function useFinalizerAddresses(): Map<string, string> {
  return NONE;
}

export function FinalizerAddress(_props: { address: string | null | undefined; lead?: number; tail?: number; full?: boolean; className?: string }) {
  return null;
}
