import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { readApiData } from '@/lib/api-client';
import { getApiUrl } from '@/lib/api-config';
import { buildPageMetadata, getBaseUrl } from '@/lib/seo';
import { Card, CardBody } from '@/components/ui/Card';
import { PageHeader, SectionHeader } from '@/components/ui';
import { Badge } from '@/components/ui/Badge';
import { PoolGradeBadge } from '@/components/mining/PoolGradeBadge';
import { PoolLogo } from '@/components/PoolLogo';
import { ScoreComposition } from '@/components/mining/pool/ScoreComposition';
import { RangeTracks, type RangeTrack } from '@/components/mining/pool/RangeTracks';
import { CheckTiles } from '@/components/mining/pool/CheckTiles';
import { PoolShareChart } from '@/components/mining/pool/PoolShareChart';
import { PoolOrphanStrip } from '@/components/mining/pool/PoolOrphanStrip';
import { PoolLag, type PoolLagData, type LagSummary } from '@/components/mining/pool/PoolLag';
import {
  formatAge, formatPercent, groupScores, median, orphanMetric, orphanTotals, qualityMetric,
  type Measured, type OrphanRow,
} from '@/components/mining/pool/pool-metrics';
import {
  getPoolQuality,
  getPoolQualityDetail,
  QUALITY_SLUGS,
  QUALITY_SOURCE,
  type QualityPool,
} from '@/lib/zcashmining-server';

export const revalidate = 300;
/** Only the allowlisted slugs exist; anything else is a real 404, not a soft 200. */
export const dynamicParams = false;

const SLUG_NAMES: Readonly<Record<string, string>> = {
  sluicey: 'Sluicey', zecminingpool: 'ZEC Mining Pool', luxor: 'Luxor', kupool: 'KuPool', kryptex: 'Kryptex',
  antpool: 'AntPool', '2miners': '2Miners', '2miners-solo': '2Miners Solo', f2pool: 'F2Pool', viabtc: 'ViaBTC',
  foundry: 'Foundry USA', molepool: 'Molepool',
};

/** Slugs with no ZecBlock registry label of their own: thin on our data, so noindex. */
const NOINDEX_SLUGS = new Set(['2miners-solo']);

type Params = Promise<{ slug: string }>;

export async function generateStaticParams() {
  return Object.keys(QUALITY_SLUGS).map(slug => ({ slug }));
}

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const { slug } = await params;
  const name = SLUG_NAMES[slug];
  if (!name) return {};
  return buildPageMetadata({
    title: `${name} Zcash Mining Pool: Score, Fees & Orphan Rate | ZecBlock`,
    description: `${name} on Zcash: quality score and grade from zcashmining.net, empty blocks, job freshness, effective fee, payout method, and ZecBlock's measured orphan rate and block share.`,
    path: `/mining/pool/${slug}`,
    index: !NOINDEX_SLUGS.has(slug),
    networks: ['mainnet'],
    imageAlt: `${name} Zcash mining pool on ZecBlock`,
  });
}

const FETCH_OPTS = () => ({ next: { revalidate: 300 }, signal: AbortSignal.timeout(5_000) });

async function getApi(path: string) {
  return fetch(`${getApiUrl()}${path}`, FETCH_OPTS()).then(r => (r.ok ? readApiData(r) : null)).catch(() => null);
}

/** All pools' 30-day orphan rows from ZecBlock; null when the window is unavailable. */
async function getOrphanRows(): Promise<OrphanRow[] | null> {
  const data = await getApi('/v1/mining/orphan-rates');
  const period = data?.periods?.find((p: { period: string }) => p.period === '30d');
  return period && !period.unavailableReason && Array.isArray(period.pools) ? period.pools : null;
}

async function getLag(): Promise<PoolLagData | null> {
  const data = await getApi('/v1/mining/observation-lag');
  const p = data?.periods?.find((x: { period: string }) => x.period === '7d');
  if (!p) return null;
  const pick = (r: LagSummary) => ({ observed: r.observed, medianSeconds: r.medianSeconds ?? null, p90Seconds: r.p90Seconds ?? null });
  return {
    period: '7d',
    minSample: data.minSample ?? 10,
    network: pick(p),
    pools: (p.pools ?? []).map((r: { name: string } & LagSummary) => ({ name: r.name, ...pick(r) })),
  };
}

export default async function PoolPage({ params }: { params: Params }) {
  const { slug } = await params;
  if (!Object.hasOwn(QUALITY_SLUGS, slug)) notFound();
  const mapping = QUALITY_SLUGS[slug];
  const names = mapping.registry;
  const [detail, ranking, orphanRows, lag] = await Promise.all([getPoolQualityDetail(slug), getPoolQuality(), getOrphanRows(), getLag()]);
  const name = detail.available ? detail.pool.name : SLUG_NAMES[slug];
  const url = `${getBaseUrl()}/mining/pool/${slug}`;
  const checks = detail.available ? [...detail.pool.checksDetail].sort((a, b) => b.max - a.max) : [];
  const groups = groupScores(checks);
  const ownOrphans = orphanTotals(orphanRows, names);
  const rankedCount = ranking.available ? ranking.pools.filter(p => p.rank !== null).length : null;

  // Comparison tracks: every scored pool from the ranking feed, this pool's own detail value.
  const pools: QualityPool[] = ranking.available ? ranking.pools : [];
  const rankingDown = ranking.available ? undefined : `${QUALITY_SOURCE.name} ranking unavailable right now`;
  const selfQuality = (metric: (p: QualityPool) => Measured): Measured =>
    detail.available ? metric(detail.pool) : { value: null, reason: `${QUALITY_SOURCE.name} unavailable` };
  const numeric = (metric: (p: QualityPool) => Measured) =>
    pools.map(metric).flatMap(m => (m.value === null ? [] : [m.value]));
  const orphanValues = orphanRows
    ? pools.map(p => orphanMetric(orphanRows, p.slug)).flatMap(m => (m.value === null ? [] : [m.value]))
    : [];
  const tracks: RangeTrack[] = [
    { key: 'empty', label: 'Empty blocks', unit: '%', source: QUALITY_SOURCE.name, self: selfQuality(qualityMetric.empty), values: numeric(qualityMetric.empty), unavailable: rankingDown, format: v => `${v.toFixed(0)}%` },
    { key: 'fresh', label: 'Job refresh interval', unit: 's', source: QUALITY_SOURCE.name, self: selfQuality(qualityMetric.freshness), values: numeric(qualityMetric.freshness), unavailable: rankingDown, format: v => `${v.toFixed(1)} s` },
    { key: 'fee', label: 'Effective fee', unit: '%', source: 'stated by pools', self: selfQuality(qualityMetric.fee), values: numeric(qualityMetric.fee), unavailable: rankingDown, format: v => `${v.toFixed(2)}%` },
    { key: 'orphan', label: 'Race orphan rate · 30d', unit: '%', source: 'ZecBlock', self: orphanMetric(orphanRows, slug), values: orphanValues, unavailable: orphanRows ? rankingDown : 'ZecBlock orphan data unavailable right now', format: formatPercent },
  ];

  const facts = detail.available ? detail.pool.facts.filter(f => !/blocks found|orphan rate/i.test(f.label)) : [];

  const schema = {
    '@context': 'https://schema.org', '@type': 'WebPage', '@id': `${url}#webpage`, url,
    name: `${name} Zcash mining pool`, isPartOf: { '@id': `${getBaseUrl()}/#website` },
    about: { '@type': 'Organization', name, ...(detail.available && detail.pool.url ? { url: detail.pool.url } : {}) },
  };

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 sm:py-12 overflow-x-hidden">
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(schema).replace(/</g, '\\u003c') }} />
      <PageHeader
        eyebrow="MINING"
        eyebrowHref="/mining"
        title={<span className="inline-flex items-center gap-3"><PoolLogo name={names[0] ?? name} className="h-8 w-8" />{name} mining pool</span>}
        subtitle={detail.available ? detail.pool.verdict ?? undefined : `Pool quality data from ${QUALITY_SOURCE.name} is unavailable right now. ZecBlock's own measurements are below.`}
        actions={detail.available && detail.pool.url ? (
          <a href={detail.pool.url} target="_blank" rel="noopener noreferrer" className="text-sm font-mono text-secondary hover:text-cipher-gold">Visit pool ↗</a>
        ) : undefined}
      >
        {detail.available && (
          <div className="flex flex-wrap items-center gap-2 mt-4">
            <PoolGradeBadge grade={detail.pool.grade} partial={detail.pool.partial} />
            <Badge color="muted" variant="subtle">
              {detail.pool.rank ? `Rank #${detail.pool.rank}${rankedCount ? ` of ${rankedCount}` : ''}` : 'Not ranked (partial)'}
            </Badge>
            {detail.pool.mode && <Badge color="muted" variant="subtle">{detail.pool.mode === 'solo' ? 'Solo' : 'Pool'}</Badge>}
            {mapping.operator && mapping.operator !== name && <Badge color="muted" variant="subtle">by {mapping.operator}</Badge>}
            {detail.stale && <Badge color="orange" variant="subtle">Stale score</Badge>}
          </div>
        )}
      </PageHeader>

      <div className="grid gap-6 lg:grid-cols-5 mb-6">
        <Card className="lg:col-span-3">
          <CardBody>
            <SectionHeader card label="Quality score" actions={<span className="text-caption font-mono text-muted">{QUALITY_SOURCE.name}</span>} />
            <ScoreComposition score={detail.available ? detail.pool.score : null} groups={groups} />
          </CardBody>
        </Card>
        <Card className="lg:col-span-2">
          <CardBody>
            <SectionHeader card label="Pool facts" />
            {facts.length > 0 ? (
              <dl className="grid grid-cols-2 gap-3 text-sm">
                {facts.map(f => (
                  <div key={f.label}>
                    <dt className="text-caption font-mono text-muted uppercase tracking-widest">{f.label}</dt>
                    <dd className="text-primary">{f.value}{f.detail && <span className="block text-caption text-muted">{f.detail}</span>}</dd>
                  </div>
                ))}
              </dl>
            ) : <p className="text-sm text-muted">Payout and fee facts are unavailable right now.</p>}
            <div className="mt-5 pt-4 border-t border-cipher-border/60">
              <p className="text-caption font-mono text-muted uppercase tracking-widest mb-2">Header time to first seen · 7d · ZecBlock</p>
              <PoolLag data={lag} names={names} />
            </div>
          </CardBody>
        </Card>
      </div>

      <Card className="mb-6">
        <CardBody>
          <SectionHeader card label="Compared with other pools" actions={<span className="text-caption text-muted">Lower is better on every line</span>} />
          <RangeTracks tracks={tracks} median={median} />
          <p className="mt-4 text-caption text-muted flex flex-wrap items-center gap-x-4 gap-y-1">
            <span className="inline-flex items-center gap-1.5"><span className="w-2.5 h-2.5 rounded-full bg-cipher-gold" aria-hidden="true" />{name}</span>
            <span className="inline-flex items-center gap-1.5"><span className="w-1.5 h-1.5 rounded-full bg-muted/50" aria-hidden="true" />Other pools</span>
            <span className="inline-flex items-center gap-1.5"><span className="w-px h-3 bg-secondary" aria-hidden="true" />Median</span>
          </p>
        </CardBody>
      </Card>

      <div className="grid gap-6 lg:grid-cols-2 mb-6">
        <Card>
          <CardBody>
            <SectionHeader card label="Block share · 30 days" actions={<span className="text-caption font-mono text-muted">ZecBlock</span>} />
            <PoolShareChart names={names} poolName={name} />
          </CardBody>
        </Card>
        <Card>
          <CardBody>
            <SectionHeader card label="Orphans · 30 days" actions={<span className="text-caption font-mono text-muted">ZecBlock</span>} />
            <PoolOrphanStrip names={names} poolName={name} summary={ownOrphans} />
          </CardBody>
        </Card>
      </div>

      <Card className="mb-6">
        <CardBody>
          <SectionHeader card label="Score breakdown" actions={<span className="text-caption font-mono text-muted">{checks.length || 13} checks · {QUALITY_SOURCE.name}</span>} />
          {checks.length ? <CheckTiles checks={checks} /> : <p className="text-sm text-muted">The check breakdown is unavailable right now.</p>}
        </CardBody>
      </Card>

      <nav className="mb-6 flex flex-wrap gap-x-6 gap-y-2 text-sm" aria-label="Related mining pages">
        <Link href="/mining#ranking" className="text-cipher-gold hover:underline">All pools ranked →</Link>
        <Link href="/mining/orphans" className="text-cipher-gold hover:underline">Orphan rates for every pool →</Link>
        <Link href="/reorgs" className="text-cipher-gold hover:underline">Forks &amp; orphaned blocks →</Link>
      </nav>

      <p className="text-caption text-muted font-mono">
        Score and checks by <a href={QUALITY_SOURCE.url} target="_blank" rel="noopener noreferrer" className="text-secondary hover:text-cipher-gold">{QUALITY_SOURCE.name} ↗</a>
        {detail.available && <>, {detail.window.blocks.toLocaleString()} blocks (heights {detail.window.firstHeight.toLocaleString()}–{detail.window.lastHeight.toLocaleString()}), updated {formatAge(detail.ageSeconds)}</>}.
        {' '}Orphans, share and header-time gaps measured by ZecBlock.
      </p>
    </div>
  );
}
