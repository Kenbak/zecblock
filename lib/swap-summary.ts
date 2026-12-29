/**
 * 30-day ZEC swap figures per venue, written as sentences for the server HTML
 * of /crosschain. Venue records can overlap, so venues are never added up.
 */
import { SWAP_VENUES, formatUsd, venueSummary, type SwapVenue } from './fact-cards';

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const whole = (value: number) => Math.round(value).toLocaleString('en-US');
const day = (iso: string) => new Date(iso).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' });

/** Swaps without a USD or ZEC value are left out of the sums, so they must be stated. */
function missing(summary: Record<string, unknown>, key: string): number | null {
  const value = Number(summary[key]);
  return summary[key] != null && Number.isSafeInteger(value) && value >= 0 ? value : null;
}

export interface SwapSentence { venue: SwapVenue; label: string; text: string; note: string | null; volumeUsd: number; end: string }

/** Null when the venue index is stale or any figure it needs is absent. */
export function describeVenue(venue: SwapVenue, payload: unknown): SwapSentence | null {
  const summary = venueSummary(venue, payload);
  const data = isRecord(payload) && isRecord(payload.data) ? payload.data : payload;
  if (!summary || summary.swaps <= 0 || !isRecord(data) || !isRecord(data.summary)) return null;
  if (typeof data.end !== 'string' || !Number.isFinite(Date.parse(data.end))) return null;
  const missingUsd = missing(data.summary, 'missing_usd');
  const missingZec = missing(data.summary, 'missing_zec');
  if (missingUsd == null || missingZec == null) return null;
  const { label } = SWAP_VENUES[venue];
  const notes = [
    summary.partialFrom ? `Records start on ${day(summary.partialFrom)}.` : null,
    missingUsd > 0 ? `${whole(missingUsd)} ${missingUsd === 1 ? 'swap has' : 'swaps have'} no dollar value and ${missingUsd === 1 ? 'is' : 'are'} not in the volume.` : null,
    missingZec > 0 ? `${whole(missingZec)} ${missingZec === 1 ? 'swap has' : 'swaps have'} no ZEC amount and ${missingZec === 1 ? 'is' : 'are'} not in the ZEC totals.` : null,
  ].filter(Boolean);
  return {
    venue, label, volumeUsd: summary.volumeUsd, end: data.end,
    text: `${whole(summary.swaps)} swaps worth ${formatUsd(summary.volumeUsd)}. ${whole(Number(summary.inZec))} ZEC swapped in and ${whole(Number(summary.outZec))} ZEC swapped out.`,
    note: notes.length ? notes.join(' ') : null,
  };
}

export interface SwapSummary { venues: SwapSentence[]; unavailable: string[]; asOf: string }

/** Largest venue first. Venues without current data are named, not hidden. */
export function summarizeSwaps(payloads: Partial<Record<SwapVenue, unknown>>): SwapSummary | null {
  const ids = Object.keys(SWAP_VENUES) as SwapVenue[];
  const venues = ids.flatMap(id => describeVenue(id, payloads[id]) ?? []).sort((a, b) => b.volumeUsd - a.volumeUsd);
  if (!venues.length) return null;
  const oldest = venues.map(venue => venue.end).sort((a, b) => Date.parse(a) - Date.parse(b))[0];
  const time = new Date(oldest).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'UTC' });
  return {
    venues,
    unavailable: ids.filter(id => !venues.some(venue => venue.venue === id)).map(id => SWAP_VENUES[id].label),
    asOf: `${day(oldest)} at ${time} UTC`,
  };
}
