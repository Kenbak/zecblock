import registry from './pool-registry.json';

export type ShieldedPoolKey = 'ironwood' | 'orchard' | 'sapling' | 'sprout';

export interface PoolConfig {
  key: ShieldedPoolKey;
  label: string;
  badgeColor: 'ironwood' | 'purple' | 'green' | 'muted';
  textClass: string;
  bgClass: string;
}

// A pool added to pool-registry.json needs its key above and its colours here.
const STYLES: Record<ShieldedPoolKey, Omit<PoolConfig, 'key' | 'label'>> = {
  ironwood: { badgeColor: 'ironwood', textClass: 'text-cipher-ironwood', bgClass: 'bg-cipher-ironwood' },
  orchard: { badgeColor: 'purple', textClass: 'text-cipher-purple', bgClass: 'bg-cipher-purple' },
  sapling: { badgeColor: 'green', textClass: 'text-cipher-green', bgClass: 'bg-cipher-green' },
  sprout: { badgeColor: 'muted', textClass: 'text-muted', bgClass: 'bg-muted' },
};

/** Newest pool first. */
export const SHIELDED_POOLS: PoolConfig[] = registry.pools.map(({ id, label }) => {
  const key = id as ShieldedPoolKey;
  return { key, label, ...STYLES[key] };
}).reverse();

export function getPoolConfig(key: string): PoolConfig | undefined {
  return SHIELDED_POOLS.find(p => p.key === key);
}

type PoolFlags = Partial<Record<`has_${ShieldedPoolKey}`, boolean>>;

/** All pools a transaction touches, newest pool first. */
export function getActivePools(tx: PoolFlags): ShieldedPoolKey[] {
  return SHIELDED_POOLS.filter(pool => tx[`has_${pool.key}`]).map(pool => pool.key);
}

/** The pool that names a transaction's badge: the newest one it touches. */
export function getDominantPool(tx: PoolFlags): ShieldedPoolKey | null {
  return getActivePools(tx)[0] ?? null;
}
