/** zcashmining.net pool quality: shared constants and types (client-safe). */

export const QUALITY_SOURCE = {
  name: 'zcashmining.net',
  url: 'https://zcashmining.net/',
  note: 'Built by zecminingpool.com, which also runs one of the ranked pools. Every pool is scored by the same code and rules.',
} as const;

/**
 * His slug → our registry label (server/api/mining-pools.js).
 * `viabtc` is operator-level: our ViaBTC + ViaBTC-Solo (6,991 vs his 6,985
 * blocks over 7 days on 2026-12-15). `2miners-solo` has no separate label here.
 */
export const QUALITY_SLUGS: Readonly<Record<string, { registry: string[]; operator: string | null }>> = {
  sluicey: { registry: ['Sluicey Pool'], operator: 'Sluicey Pool' },
  zecminingpool: { registry: ['ZEC Mining Pool'], operator: 'ZEC Mining Pool' },
  luxor: { registry: ['Luxor'], operator: 'Luxor' },
  kupool: { registry: ['KuPool'], operator: 'KuPool' },
  kryptex: { registry: ['Kryptex'], operator: 'Kryptex' },
  antpool: { registry: ['AntPool'], operator: 'AntPool' },
  '2miners': { registry: ['2Miners'], operator: '2Miners' },
  '2miners-solo': { registry: [], operator: '2Miners' },
  f2pool: { registry: ['F2Pool'], operator: 'F2Pool' },
  viabtc: { registry: ['ViaBTC', 'ViaBTC-Solo'], operator: 'ViaBTC' },
  foundry: { registry: ['Foundry USA'], operator: 'Foundry USA' },
  molepool: { registry: ['Molepool'], operator: 'Molepool' },
};

export const RATER_SLUG = 'zecminingpool';

export interface QualityCheck { points: number; max: number }
export interface QualityHighlight { check: string; verdict: string; value: string; detail: string }
export interface QualityCheckDetail { check: string; name: string; verdict: string; points: number | null; max: number; evidence: string }
export interface QualityFact { label: string; value: string; detail?: string }

export interface QualityPool {
  rank: number | null;
  slug: string;
  name: string;
  url: string | null;
  partial: boolean;
  score: number;
  grade: string;
  status: string;
  notMeasured: string[];
  checks: Record<string, QualityCheck>;
  highlights: QualityHighlight[];
  hashrate: string | null;
}

export interface QualityPoolDetail extends QualityPool {
  verdict: string | null;
  mode: string | null;
  checksDetail: QualityCheckDetail[];
  facts: QualityFact[];
}

export interface QualityWindow { firstHeight: number; lastHeight: number; blocks: number }
