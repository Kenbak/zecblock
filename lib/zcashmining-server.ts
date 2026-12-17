import 'server-only';

/**
 * zcashmining.net pool quality ranking, read on our server only.
 *
 * Visitors' browsers never contact zcashmining.net: pages receive this data
 * as props. A missing, stale or malformed feed becomes `available: false`
 * or `stale: true`, never zeros.
 *
 * MOCK: production design fetches this in the Node API on a schedule
 * (server/jobs) with a last-good snapshot; this reads it at render time.
 */

const BASE = 'https://zcashmining.net/api/v1';
const REVALIDATE_SECONDS = 300;
const FETCH_TIMEOUT_MS = 8_000;

import {
  QUALITY_SLUGS,
  type QualityCheck,
  type QualityCheckDetail,
  type QualityFact,
  type QualityPool,
  type QualityPoolDetail,
  type QualityWindow,
} from './zcashmining';

export * from './zcashmining';

export type QualitySnapshot =
  | { available: true; builtAt: string; ageSeconds: number; stale: boolean; window: QualityWindow; pools: QualityPool[]; notScored: string[] }
  | { available: false; reason: string };

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function num(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function str(value: unknown): string | null {
  return typeof value === 'string' && value.trim() !== '' ? value : null;
}

/** "2026-12-15T11:42Z" → ISO string; null if unparseable. */
function parseBuilt(value: unknown): string | null {
  const s = str(value);
  if (!s) return null;
  const ms = Date.parse(s.replace(/Z$/, ':00Z'));
  return Number.isFinite(ms) ? new Date(ms).toISOString() : (Number.isFinite(Date.parse(s)) ? new Date(Date.parse(s)).toISOString() : null);
}

async function getJson(path: string): Promise<unknown> {
  const res = await fetch(`${BASE}${path}`, {
    headers: { accept: 'application/json', 'user-agent': 'ZecBlock/1.0 (+https://zecblock.com)' },
    redirect: 'error',
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    next: { revalidate: REVALIDATE_SECONDS },
  });
  if (!res.ok) throw new Error(`zcashmining.net ${path} returned HTTP ${res.status}`);
  return res.json();
}

function parsePool(raw: unknown): QualityPool | null {
  if (!isObject(raw)) return null;
  const slug = str(raw.slug);
  const score = num(raw.score);
  const grade = str(raw.grade);
  if (!slug || !Object.hasOwn(QUALITY_SLUGS, slug) || score === null || score < 0 || score > 100 || !grade) return null;
  const checks: Record<string, QualityCheck> = {};
  if (isObject(raw.checks)) {
    for (const [key, value] of Object.entries(raw.checks)) {
      if (!isObject(value)) continue;
      const points = num(value.points), max = num(value.max);
      if (points !== null && max !== null && max > 0) checks[key] = { points, max };
    }
  }
  return {
    rank: num(raw.rank),
    slug,
    name: str(raw.name) ?? slug,
    url: str(raw.url),
    partial: raw.partial === true,
    score,
    grade,
    status: str(raw.status) ?? '',
    notMeasured: Array.isArray(raw.not_measured) ? raw.not_measured.filter((v): v is string => typeof v === 'string') : [],
    checks,
    highlights: Array.isArray(raw.highlights)
      ? raw.highlights.filter(isObject).map(h => ({
        check: str(h.check) ?? '', verdict: str(h.verdict) ?? '', value: str(h.value) ?? '', detail: str(h.detail) ?? '',
      }))
      : [],
    hashrate: str(raw.hashrate),
  };
}

function freshness(builtAt: string, updatedEvery: number | null) {
  const ageSeconds = Math.max(0, Math.round((Date.now() - Date.parse(builtAt)) / 1000));
  return { ageSeconds, stale: ageSeconds > 3 * (updatedEvery ?? REVALIDATE_SECONDS) };
}

function parseWindow(raw: unknown): QualityWindow | null {
  if (!isObject(raw)) return null;
  const firstHeight = num(raw.first_height), lastHeight = num(raw.last_height), blocks = num(raw.blocks);
  return firstHeight !== null && lastHeight !== null && blocks !== null ? { firstHeight, lastHeight, blocks } : null;
}

export async function getPoolQuality(): Promise<QualitySnapshot> {
  try {
    const raw = await getJson('/ranking');
    if (!isObject(raw) || !Array.isArray(raw.pools)) return { available: false, reason: 'malformed' };
    const builtAt = parseBuilt(raw.built_utc);
    const window = parseWindow(raw.window);
    if (!builtAt || !window) return { available: false, reason: 'malformed' };
    const pools = raw.pools.map(parsePool).filter((p): p is QualityPool => p !== null);
    if (pools.length === 0) return { available: false, reason: 'empty' };
    return {
      available: true,
      builtAt,
      ...freshness(builtAt, num(raw.updated_every_s)),
      window,
      pools,
      notScored: Array.isArray(raw.not_scored) ? raw.not_scored.filter((v): v is string => typeof v === 'string') : [],
    };
  } catch {
    return { available: false, reason: 'unreachable' };
  }
}

export type QualityDetailSnapshot =
  | { available: true; builtAt: string; ageSeconds: number; stale: boolean; window: QualityWindow; pool: QualityPoolDetail }
  | { available: false; reason: string };

export async function getPoolQualityDetail(slug: string): Promise<QualityDetailSnapshot> {
  if (!Object.hasOwn(QUALITY_SLUGS, slug)) return { available: false, reason: 'unknown-slug' };
  try {
    const raw = await getJson(`/pool/${encodeURIComponent(slug)}`);
    if (!isObject(raw) || !isObject(raw.pool)) return { available: false, reason: 'malformed' };
    const base = parsePool(raw.pool);
    const builtAt = parseBuilt(raw.built_utc);
    const window = parseWindow(raw.window);
    if (!base || base.slug !== slug || !builtAt || !window) return { available: false, reason: 'malformed' };
    const p = raw.pool;
    const checksDetail: QualityCheckDetail[] = Array.isArray(p.checks_detail)
      ? p.checks_detail.filter(isObject).map(c => ({
        check: str(c.check) ?? '',
        name: str(c.name) ?? str(c.check) ?? '',
        verdict: str(c.verdict) ?? '',
        points: num(c.points),
        max: num(c.max) ?? 0,
        evidence: str(c.evidence) ?? '',
      })).filter(c => c.check && c.max > 0)
      : [];
    const facts: QualityFact[] = Array.isArray(p.facts)
      ? p.facts.filter(isObject).map(f => ({ label: str(f.label) ?? '', value: str(f.value) ?? '', detail: str(f.detail) ?? undefined })).filter(f => f.label && f.value)
      : [];
    return {
      available: true,
      builtAt,
      ...freshness(builtAt, num(raw.updated_every_s)),
      window,
      pool: { ...base, verdict: str(p.verdict), mode: str(p.mode), checksDetail, facts },
    };
  } catch {
    return { available: false, reason: 'unreachable' };
  }
}
