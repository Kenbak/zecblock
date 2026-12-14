/**
 * Shareable NU8 fact cards: one fact each. Pure models; the image route only
 * draws them. A builder returns null without authoritative data, so the route
 * answers 503 and the page hides the card.
 */
import { estimateBlockArrival, estimateBlockArrivalDate, formatUpgradeDuration, type UpgradeSnapshot } from './network-upgrades';
import { zatHeadline, type Nu7Card } from './nu7-cards';

export const NU8_CARDS = ['countdown', 'readiness', 'supply', 'transactions'] as const;
export type Nu8CardId = typeof NU8_CARDS[number];
export const NU8_CARD_LABELS: Record<Nu8CardId, string> = {
  countdown: 'NU8 status', readiness: 'Node readiness', supply: 'Bonsai supply', transactions: 'Post-quantum transactions',
};

type Network = 'mainnet' | 'testnet';
const label = (network: Network) => network === 'mainnet' ? 'Zcash mainnet' : 'Zcash testnet';
const count = (value: number) => Math.round(value).toLocaleString('en-US');

export function nu8CountdownCard(network: Network, snapshot: UpgradeSnapshot | null): Nu7Card | null {
  const height = snapshot?.schedule.nu8Height;
  if (!snapshot || height == null) return null;
  if (snapshot.height >= height) {
    return {
      eyebrow: `NU8 · ${label(network)}`, headline: 'NU8 is live',
      caption: `Active since block #${height.toLocaleString('en-US')}`,
      detail: `Post-quantum Bonsai signatures for transparent ${network === 'mainnet' ? 'ZEC' : 'TAZ'}.`,
      visual: null, source: 'Serving-node upgrade schedule',
    };
  }
  const estimate = estimateBlockArrival(snapshot, height);
  const date = estimateBlockArrivalDate(snapshot, height);
  const remaining = height - snapshot.height;
  const from = snapshot.schedule.nu7Height;
  const percent = from != null && from < height ? (snapshot.height - from) / (height - from) * 100 : null;
  return {
    eyebrow: `NU8 · ${label(network)}`,
    headline: estimate ? formatUpgradeDuration(estimate.seconds) : `${count(remaining)} blocks`,
    caption: estimate ? 'until NU8 activates (estimated)' : 'until NU8 activates',
    detail: `${count(remaining)} blocks to go · block #${height.toLocaleString('en-US')}${date ? ` · ${date.label}` : ''}`,
    visual: percent != null ? { kind: 'progress', percent: Math.max(0, Math.min(100, percent)), from: 'NU7', to: 'NU8' } : null,
    source: `Serving-node schedule · estimate from ${estimate?.basis ?? 'target spacing'}`,
  };
}

export function nu8ReadinessCard(network: Network, readiness: { referenceUpgrade?: string; latestProtocol?: number; readinessPct?: number | null; latestCount?: number; totalActive?: number } | null): Nu7Card | null {
  // A census still measuring an earlier upgrade's protocol says nothing about NU8.
  if (readiness?.referenceUpgrade !== 'NU8' || typeof readiness.readinessPct !== 'number' || !Number.isFinite(readiness.readinessPct)
    || !readiness.totalActive || readiness.latestProtocol == null) return null;
  return {
    eyebrow: `NU8 · ${label(network)}`, headline: `${readiness.readinessPct}%`,
    caption: 'of observed nodes advertise the NU8 protocol',
    detail: `${count(readiness.latestCount ?? 0)} of ${count(readiness.totalActive)} nodes report protocol ${readiness.latestProtocol} or newer. Self-reported.`,
    visual: { kind: 'share', percent: readiness.readinessPct, label: `Protocol ${readiness.latestProtocol}+` },
    source: 'Observed peer census',
  };
}

/** Integer zatoshis as a decimal string, from a JSON number or string; null otherwise. */
function zat(value: unknown): string | null {
  if (typeof value === 'number') return Number.isSafeInteger(value) ? String(value) : null;
  return typeof value === 'string' && /^(0|[1-9]\d*)$/.test(value) ? value : null;
}

/**
 * Transparent value held in Bonsai coins. Needs the pool snapshot to be taken
 * at or after activation, and a positive balance: before the first Bonsai coin
 * there is nothing to state.
 */
export function bonsaiSupplyCard(network: Network, nu8Height: number | null, overview: { current?: { bonsai?: unknown; bonsaiHeight?: unknown } | null } | null): Nu7Card | null {
  const current = overview?.current;
  const at = current?.bonsaiHeight;
  const balance = zat(current?.bonsai);
  if (nu8Height == null || typeof at !== 'number' || !Number.isSafeInteger(at) || at < nu8Height || balance == null || BigInt(balance) <= BigInt(0)) return null;
  const headline = zatHeadline(balance, network === 'mainnet' ? 'ZEC' : 'TAZ');
  if (!headline) return null;
  return {
    eyebrow: `NU8 · ${label(network)}`, headline, caption: 'in post-quantum Bonsai coins',
    detail: `As of block #${at.toLocaleString('en-US')}.`,
    visual: null, source: 'Canonical Bonsai outputs, unspent',
  };
}

type Activity = { daysCovered?: number; daily?: { date?: string; transactions?: number }[] };

/**
 * Bonsai transactions per UTC day from the post-quantum summary. Totals are
 * stated only when the summary is complete (`flows` present); today is a
 * partial day, drawn outlined. Within 30 days of NU8 the window holds every
 * Bonsai transaction, so the total is "since NU8".
 */
export function pqTransactionsCard(network: Network, stats: { flows?: unknown; network?: { activity?: Activity | null } | null } | null, now = new Date()): Nu7Card | null {
  const activity = stats?.flows ? stats.network?.activity : null;
  const days = activity?.daily;
  if (!Array.isArray(days) || !days.length || !Number.isSafeInteger(activity?.daysCovered)) return null;
  if (!days.every(day => typeof day.date === 'string' && Number.isSafeInteger(day.transactions) && day.transactions! >= 0)) return null;
  const total = days.reduce((sum, day) => sum + day.transactions!, 0);
  if (total <= 0) return null;
  const today = now.toISOString().slice(0, 10);
  const sinceNu8 = activity!.daysCovered! < 30;
  const bars = days.slice(-28).map(day => ({ value: day.transactions!, nu7: true, projected: day.date === today }));
  return {
    eyebrow: `NU8 · ${label(network)}`, headline: count(total),
    caption: sinceNu8 ? 'post-quantum transactions since NU8' : 'post-quantum transactions in 30 days',
    detail: '',
    visual: { kind: 'bars', bars, unit: 'Bonsai transactions per UTC day' },
    source: 'Canonical blocks · Bonsai transactions',
  };
}
