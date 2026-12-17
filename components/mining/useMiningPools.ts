'use client';

import { useMemo } from 'react';
import { useApiQuery } from '@/hooks/useApiQuery';
import { QUALITY_SLUGS, type QualityPool } from '@/lib/zcashmining';
import type { QualitySnapshot } from '@/lib/zcashmining-server';
import type { Period } from './periods';

export interface PoolRank {
  rank: number;
  address: string | null;
  name: string;
  /** Company behind the pool; differs from `name` for brands like ViaBTC-Solo. */
  operator?: string | null;
  url: string | null;
  region: string | null;
  blocks: number;
  share: number;
  totalFeesZat: string;
  avgBlockInterval: number | null;
}

interface OrphanPoolRate { name: string; canonicalBlocks: number; orphanedBlocks: number; raceOrphanedBlocks?: number; lateOrphanedBlocks?: number }
interface OrphanWindow { period: string; unavailableReason?: string | null; pools?: OrphanPoolRate[]; raceRate?: number | null; rate: number | null; raceOrphanedBlocks?: number; lateOrphanedBlocks?: number; orphanedBlocks: number; canonicalBlocks: number }
export interface OrphanRatesResponse { periods: OrphanWindow[] }

/** Race orphans, late blocks and canonical blocks over our 30-day window. */
export interface OrphanCounts { race: number; late: number; canonical: number }

export interface PoolRow {
  /** Stable row id: our registry label, or `slug:<slug>` for a rated pool we do not label separately. */
  key: string;
  name: string;
  logoName: string;
  slug: string | null;
  quality: QualityPool | null;
  /** Registry rows that share an operator-level zcashmining.net score (ViaBTC + ViaBTC-Solo). */
  sharedScore: boolean;
  region: string | null;
  operator: string | null;
  production: PoolRank | null;
  orphan: OrphanCounts | null;
}

const SLUG_BY_NAME = new Map(Object.entries(QUALITY_SLUGS).flatMap(([slug, m]) => m.registry.map(name => [name, slug] as const)));

export function orphanRate(o: OrphanCounts | null): number | null {
  return o && o.canonical + o.race > 0 ? o.race / (o.canonical + o.race) : null;
}

function countsFor(pools: OrphanPoolRate[] | null, names: string[]): OrphanCounts | null {
  if (!pools || !names.length) return null;
  const rows = pools.filter(p => names.includes(p.name));
  if (!rows.length) return null;
  return rows.reduce((acc, p) => ({
    race: acc.race + (p.raceOrphanedBlocks ?? p.orphanedBlocks),
    late: acc.late + (p.lateOrphanedBlocks ?? 0),
    canonical: acc.canonical + p.canonicalBlocks,
  }), { race: 0, late: 0, canonical: 0 });
}

/**
 * One row per pool for the hub: our block ranking for the period, our 30-day
 * orphan counts and the zcashmining.net score, keyed on our registry labels.
 */
export function useMiningPools(quality: QualitySnapshot, period: Period) {
  const ranking = useApiQuery<{ ranking: PoolRank[]; totalBlocks: number }>(`/v1/mining/pool-ranking?period=${period}`);
  const orphans = useApiQuery<OrphanRatesResponse>('/v1/mining/orphan-rates', undefined, { refreshInterval: 60_000 });

  const orphanWindow = useMemo(() => orphans.data?.periods?.find(p => p.period === '30d') ?? null, [orphans.data]);
  const orphanPools = useMemo(() => (orphanWindow && !orphanWindow.unavailableReason ? orphanWindow.pools ?? [] : null), [orphanWindow]);

  const rows = useMemo<PoolRow[]>(() => {
    const qualityBySlug = new Map((quality.available ? quality.pools : []).map(p => [p.slug, p]));
    const out: PoolRow[] = [];
    const seenSlugs = new Set<string>();
    for (const r of ranking.data?.ranking ?? []) {
      const slug = SLUG_BY_NAME.get(r.name) ?? null;
      if (slug) seenSlugs.add(slug);
      out.push({
        key: r.name, name: r.name, logoName: r.name, slug,
        quality: slug ? qualityBySlug.get(slug) ?? null : null,
        sharedScore: slug ? QUALITY_SLUGS[slug].registry.length > 1 : false,
        region: r.region, operator: r.operator ?? null, production: r,
        orphan: countsFor(orphanPools, [r.name]),
      });
    }
    // Rated pools with no blocks in this period, or none labelled separately by us.
    for (const q of qualityBySlug.values()) {
      if (seenSlugs.has(q.slug)) continue;
      const names = QUALITY_SLUGS[q.slug]?.registry ?? [];
      out.push({
        key: `slug:${q.slug}`, name: q.name, logoName: names[0] ?? q.name, slug: q.slug, quality: q,
        sharedScore: false, region: null, operator: QUALITY_SLUGS[q.slug]?.operator ?? null, production: null,
        orphan: countsFor(orphanPools, names),
      });
    }
    return out;
  }, [quality, ranking.data, orphanPools]);

  return {
    rows,
    totalBlocks: ranking.data?.totalBlocks ?? null,
    rankingLoading: ranking.loading && !ranking.data,
    orphanWindow,
    orphansLoading: orphans.loading && !orphans.data,
  };
}

/** zcashmining.net's 13 checks in four groups (max points sum to 100). */
export const SCORE_GROUPS = [
  { key: 'blocks', label: 'Blocks', checks: ['empty', 'orphans'] },
  { key: 'work', label: 'Work & fees', checks: ['refresh', 'efffee', 'minpay'] },
  { key: 'transparency', label: 'Transparency', checks: ['api', 'stratum', 'nodetag', 'pooltag', 'verify'] },
  { key: 'network', label: 'Network health', checks: ['dec', 'shielded', 'shieldpool'] },
] as const;

export function scoreGroups(pool: QualityPool) {
  return SCORE_GROUPS.map(g => {
    let points = 0, max = 0, measured = 0;
    for (const id of g.checks) {
      const c = pool.checks[id];
      if (!c) continue;
      max += c.max;
      if (!pool.notMeasured.includes(id)) { points += c.points; measured += c.max; }
    }
    return { key: g.key, label: g.label, points, max, measured };
  });
}
