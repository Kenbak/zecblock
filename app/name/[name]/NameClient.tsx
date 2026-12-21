'use client';

import Link from 'next/link';
import { getApiUrl } from '@/lib/api-config';
import { readApiData } from '@/lib/api-client';
import { useState, useEffect } from 'react';
import { Card, CardHeader, CardBody } from '@/components/ui/Card';
import { Badge } from '@/components/ui/Badge';
import { HashLink } from '@/components/ui/HashLink';
import { CopyButton } from '@/components/CopyButton';
import type { NameSnapshot, NameRegistration as Registration, NameEvent as Event, NameAction, NameEventsResult, NamePricing as Pricing } from '@/lib/name-types';
import { fetchLiveResponse, startLiveRefresh } from '@/lib/live-refresh';

const ZCASHNAMES_URL = 'https://www.zcashnames.com';

type BadgeColor = 'green' | 'gold' | 'purple' | 'orange' | 'muted';
const ACTION_COLOR: Record<NameAction, BadgeColor> = {
  claim: 'green',
  update: 'purple',
  release: 'muted',
  sale: 'gold',
  list: 'orange',
  auction: 'orange',
  delist: 'orange',
};
// A resolver newer than this SDK may report an action it does not know yet.
const actionColor = (action: string): BadgeColor => ACTION_COLOR[action as NameAction] ?? 'muted';

const formatUsd = (usd: number): string => `$${usd.toLocaleString('en-US')}`;

// The resolver reports expiry as unix seconds, or "none" for a name without one.
function formatExpiry(expiresAt: string | undefined): string {
  if (expiresAt === 'none') return 'No expiry';
  if (expiresAt === undefined || !/^\d+$/.test(expiresAt)) return '—';
  const date = new Date(Number(expiresAt) * 1000);
  return Number.isNaN(date.getTime()) ? '—' : `${date.toISOString().slice(0, 10)} UTC`;
}

export default function NameClient({ name, initialData, pricing }: { name: string; initialData: NameSnapshot; pricing: Pricing }) {
  const [snapshot, setSnapshot] = useState(initialData);
  const [refreshFailed, setRefreshFailed] = useState(false);

  useEffect(() => {
    let active = true;
    const stop = startLiveRefresh(async () => {
      const [details, history] = await Promise.allSettled([
        // An unregistered name reads as { pricing: null }: the resolver no longer publishes prices.
        fetchLiveResponse(`${getApiUrl()}/v1/names/${encodeURIComponent(name)}`, readApiData<Registration | { pricing: unknown }>),
        fetchLiveResponse(`${getApiUrl()}/v1/names/${encodeURIComponent(name)}/events`, readApiData<Partial<NameEventsResult>>),
      ]);
      if (!active) return;
      if (details.status === 'fulfilled') {
        const data = details.value;
        if (data && 'address' in data && typeof data.address === 'string') {
          setSnapshot({ state: 'registered', registration: data,
            events: history.status === 'fulfilled' && Array.isArray(history.value?.events)
              ? history.value.events : null });
          setRefreshFailed(false);
        } else if (data && 'pricing' in data) {
          setSnapshot({ state: 'available' });
          setRefreshFailed(false);
        } else setRefreshFailed(true);
      } else setRefreshFailed(true);
    }, 60_000);
    return () => { active = false; stop(); };
  }, [name]);

  // A blocked/failed browser request must not erase successfully rendered data.
  return (
    <>
      {refreshFailed && snapshot.state !== 'error' && (
        <p role="status" className="container mx-auto px-4 pt-4 max-w-4xl text-sm text-muted">
          Live refresh is unavailable. Showing the last successful lookup; reload to check the latest status.
        </p>
      )}
      {snapshot.state === 'registered' ? (
        <RegisteredView name={name} registration={snapshot.registration} events={snapshot.events} CopyButton={CopyButton} />
      ) : snapshot.state === 'available' ? (
        <AvailableView name={name} pricing={pricing} />
      ) : (
        <div className="container mx-auto px-4 py-8 max-w-4xl">
          <Card><CardBody><p className="text-secondary">Name data is temporarily unavailable. Please try again shortly.</p></CardBody></Card>
        </div>
      )}
    </>
  );
}

function RegisteredView({
  name,
  registration,
  events,
  CopyButton,
}: {
  name: string;
  registration: Registration;
  events: Event[] | null;
  CopyButton: ({ text, label }: { text: string; label: string }) => React.ReactElement;
}) {

  return (
    <div className="container mx-auto px-4 py-8 max-w-4xl space-y-6">
      <Card>
        <CardHeader>
          <div className="flex items-center justify-between flex-wrap gap-3">
            <h2 className="text-3xl font-mono">{name}</h2>
            <div className="flex gap-2">
              <Badge color={actionColor(registration.lastAction)}>
                {registration.lastAction}
              </Badge>
            </div>
          </div>
        </CardHeader>
        <CardBody>
          <Field label="Resolves to">
            <div className="flex items-center">
              <Link
                href={`/address/${registration.address}`} prefetch={false}
                className="font-mono text-sm hover:text-primary transition-colors break-all"
              >
                {registration.address}
              </Link>
              <CopyButton text={registration.address} label="address" />
            </div>
          </Field>
          <Field label="Expires">
            <span className="font-mono text-sm">{formatExpiry(registration.expiresAt)}</span>
          </Field>
        </CardBody>
      </Card>

      <Card>
        <CardHeader>
          <h2 className="text-lg font-semibold">Last action</h2>
        </CardHeader>
        <CardBody>
          <Field label="Transaction">
            <HashLink value={registration.txid} href={`/tx/${registration.txid}`} />
          </Field>
          <Field label="Block">
            <div className="flex items-center">
              <Link
                href={`/block/${registration.height}`} prefetch={false}
                className="font-mono text-sm hover:text-primary transition-colors"
              >
                {registration.height.toLocaleString('en-US')}
              </Link>
              <CopyButton text={registration.height.toString()} label="block" />
            </div>
          </Field>
        </CardBody>
      </Card>

      <Card>
        <CardHeader>
          <h2 className="text-lg font-semibold">History{events ? ` (${events.length})` : ''}</h2>
        </CardHeader>
        <CardBody>
          {events === null ? (
            <p className="text-muted text-sm">History is temporarily unavailable.</p>
          ) : events.length === 0 ? (
            <p className="text-muted text-sm">No events.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-left text-muted border-b border-white/10">
                    <th className="py-2 pr-4">Action</th>
                    <th className="py-2 pr-4">Block</th>
                    <th className="py-2 pr-4">Tx</th>
                    <th className="py-2">Expires</th>
                  </tr>
                </thead>
                <tbody>
                  {events.map((e) => (
                    <tr key={e.id} className="border-b border-white/5">
                      <td className="py-2 pr-4">
                        <Badge color={actionColor(e.action)}>{e.action}</Badge>
                      </td>
                      <td className="py-2 pr-4 font-mono">
                        <Link
                          href={`/block/${e.height}`} prefetch={false}
                          className="hover:text-primary transition-colors"
                        >
                          {e.height.toLocaleString('en-US')}
                        </Link>
                      </td>
                      <td className="py-2 pr-4 font-mono">
                        <HashLink value={e.txid} href={`/tx/${e.txid}`} copy={false} />
                      </td>
                      <td className="py-2 font-mono">
                        {formatExpiry(e.expiresAt)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardBody>
      </Card>
    </div>
  );
}

function AvailableView({ name, pricing }: { name: string; pricing: Pricing }) {
  return (
    <div className="container mx-auto px-4 py-8 max-w-4xl space-y-6">
      <Card>
        <CardHeader>
          <div className="flex items-center justify-between flex-wrap gap-3">
            <h2 className="text-3xl font-mono">{name}</h2>
            <Badge color="green">AVAILABLE</Badge>
          </div>
        </CardHeader>
        <CardBody>
          <Field label={`Yearly price (${name.length}-char name)`}>
            <span className="font-mono text-lg">{formatUsd(pricing.annualUsd)} per year</span>
          </Field>
          <Field label="Forever price">
            <span className="font-mono text-lg">{formatUsd(pricing.foreverUsd)} once</span>
          </Field>
          <p className="text-muted text-sm mt-2">
            Prices are in US dollars and depend on the name&apos;s length. The ZNS mint charges the ZEC equivalent at the time of payment.
          </p>
          <a
            href={ZCASHNAMES_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-block mt-3 px-4 py-2 rounded bg-brand-gold/20 border border-cipher-gold/40 text-cipher-gold hover:bg-brand-gold/30 transition-colors"
          >
            Claim on zcashnames.com →
          </a>
        </CardBody>
      </Card>
    </div>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="py-2 flex flex-col sm:flex-row sm:items-center gap-1 sm:gap-4">
      <span className="text-muted text-sm sm:w-48 shrink-0">{label}</span>
      <span className="min-w-0">{children}</span>
    </div>
  );
}
