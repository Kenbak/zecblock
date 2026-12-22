import { hasValidSupplyTotals, MAX_SUPPLY_ZAT, type ShieldedPoolKey } from './supply-treemap-layout';

export type SupplyRowKey = 'transparent' | 'pq' | 'shielded' | ShieldedPoolKey | 'lockboxes' | 'lockbox' | 'fdldf' | 'issued' | 'unmined';

/** One snapshot, in integer zatoshis. Null means unknown. */
export type SupplySnapshot = Record<ShieldedPoolKey | 'transparent' | 'shielded' | 'chainSupply', number> & {
  bonsai?: number | null;
  lockbox?: number | null;
  fdldf?: number | null;
};
/** Seven-day changes in zatoshis. Null or absent means unknown. */
export type SupplyDeltas = Partial<Record<ShieldedPoolKey | 'transparent' | 'shielded' | 'chainSupply' | 'bonsai', number | null>>;

export interface SupplyRow {
  key: SupplyRowKey;
  zat: number;
  /** Share of the 21M cap. */
  pct: number;
  delta: number | null;
  /** Part of the row above it, so not added to the total again. */
  nested?: boolean;
}

/**
 * Every ZEC under the 21M cap: transparent, shielded and lockboxes add up to
 * issued supply, and issued plus not-yet-issued add up to the cap. Lockboxes are
 * what issued supply holds outside the other two, from the same snapshot; the
 * two funds are nested when the node reports them. Empty when totals conflict.
 */
export function buildSupplyRows(s: SupplySnapshot, d: SupplyDeltas, pools: readonly ShieldedPoolKey[]): SupplyRow[] {
  if (!hasValidSupplyTotals(s)) return [];
  const known = (value: number | null | undefined) => value != null && Number.isFinite(value) ? value : null;
  const row = (key: SupplyRowKey, zat: number, delta: number | null | undefined, extra: Partial<SupplyRow> = {}): SupplyRow =>
    ({ key, zat, pct: zat / MAX_SUPPLY_ZAT * 100, delta: known(delta), ...extra });

  const issued = known(d.chainSupply), transparent = known(d.transparent), shielded = known(d.shielded);
  const lockboxes = s.chainSupply - s.transparent - s.shielded;
  const lockboxesDelta = issued != null && transparent != null && shielded != null ? issued - transparent - shielded : null;
  const bonsai = s.bonsai ?? 0;
  const funds = ([['lockbox', s.lockbox ?? 0], ['fdldf', s.fdldf ?? 0]] as const).filter(([, zat]) => zat > 0);

  return [
    row('transparent', s.transparent, transparent),
    ...(bonsai > 0 && bonsai <= s.transparent ? [row('pq', bonsai, d.bonsai, { nested: true })] : []),
    row('shielded', s.shielded, shielded),
    ...pools.map(key => row(key, s[key], d[key], { nested: true })),
    // Below 1 ZEC the remainder is rounding, not a lockbox.
    ...(lockboxes >= 1e8 ? [
      row('lockboxes', lockboxes, lockboxesDelta),
      ...(funds.length > 1 ? funds.map(([key, zat]) => row(key, zat, null, { nested: true })) : []),
    ] : []),
    row('issued', s.chainSupply, issued),
    row('unmined', MAX_SUPPLY_ZAT - s.chainSupply, issued == null ? null : -issued),
  ];
}

/** A small but real balance reads "<0.1%", never "0.0%". */
export function formatSupplyShare(pct: number): string {
  if (pct === 0) return '0%';
  return pct < 0.1 ? '<0.1%' : `${pct.toFixed(1)}%`;
}
