import { PageHeader } from '@/components/ui';
import { STATE_LABELS, catalogIsStale, type Catalog, type VoteState } from '@/lib/governance';
import { getBaseUrl } from '@/lib/seo';
import { GovernanceRefresh } from './GovernanceRefresh';
import { StatusBadge } from './VoteHeader';
import type { VoteTone } from '@/lib/governance-hub';

const STATE_TONE: Record<VoteState, VoteTone> = { active: 'open', upcoming: 'upcoming', tallying: 'counting', results: 'closed', failed: 'problem', unavailable: 'problem' };

export function Status({ state }: { state: VoteState }) {
  return <StatusBadge label={STATE_LABELS[state]} tone={STATE_TONE[state]} />;
}

/** `subtitle` overrides the visible intro (null hides it); `description` always feeds the structured data. */
export function GovernanceShell({ title, description, subtitle, path, children, back = true }: { title: string; description: string; subtitle?: string | null; path: string; children: React.ReactNode; back?: boolean }) {
  const base = getBaseUrl();
  const data = { '@context': 'https://schema.org', '@type': 'CollectionPage', '@id': `${base}${path}#webpage`, url: `${base}${path}`, name: title, description, isPartOf: { '@id': `${base}/#website` }, publisher: { '@id': `${base}/#organization` } };
  return <div className="mx-auto max-w-7xl px-4 py-6 sm:px-6 sm:py-8 lg:px-8">
    <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(data).replace(/</g, '\\u003c') }} />
    <GovernanceRefresh />
    <PageHeader back={back ? { href: '/governance', label: 'Governance' } : undefined} title={title} subtitle={subtitle === undefined ? description : subtitle ?? undefined} />
    {children}
  </div>;
}

/** Shown only when the vote data is late or missing. */
export function Freshness({ catalog }: { catalog: Catalog }) {
  if (!catalogIsStale(catalog, Date.now())) return null;
  return <p role="status" className="my-5 text-sm text-warning">
    {catalog.unavailable ? 'Vote data unavailable.' : 'Live vote updates delayed.'}
    {catalog.checkedAt > 0 && <> Last checked {new Date(catalog.checkedAt).toLocaleString('en-GB', { timeZone: 'UTC', dateStyle: 'medium', timeStyle: 'short' })} UTC.</>}
  </p>;
}

export function SourceNote() {
  return <p className="mt-10 text-xs leading-relaxed text-muted">ZecBlock lists rounds it has reviewed and rounds endorsed by ZODL on the Valar voting chain.</p>;
}
