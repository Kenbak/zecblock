/**
 * Exposed ZEC moved into Bonsai over time, from /v1/quantum/daily
 * `exposedMoves`: per UTC day, legacy transparent ZEC moved into Bonsai coins
 * and the part from addresses whose public key was already on-chain. Pure, so
 * it can be unit-tested.
 */

/** One day of `exposedMoves`; amounts are integer zatoshis as decimal strings. */
export interface ExposedMovesDay { date: string; movedZat: string; fromExposedZat: string; addresses: number; exposedAddresses: number }

/** Running totals at the end of UTC day `date` (`t`, in ms). `exposed`/`hidden` are ZEC for the chart; the zat strings stay exact. */
export interface ExposedMovesPoint {
  date: string; t: number;
  exposedZat: string; hiddenZat: string; movedZat: string;
  exposed: number; hidden: number;
  dayExposedZat: string; dayMovedZat: string;
}

const DAY_MS = 86_400_000;
const toZec = (zat: bigint) => Number(zat / BigInt(1e8)) + Number(zat % BigInt(1e8)) / 1e8;
const dateOf = (t: number) => new Date(t).toISOString().slice(0, 10);

/**
 * Cumulative series. `t` is the end of the point's UTC day, so a step drawn
 * back from each point (stepBefore) covers the day it happened in; the first
 * point is zero at the start of the first day, which is exact: nothing moved
 * into Bonsai before the first recorded day. Days without moves between the
 * first and last day get their own point carrying the total; otherwise the
 * step drawn back from the next point would show that later total early.
 */
export function buildExposedMoves(days: ExposedMovesDay[] | null | undefined): ExposedMovesPoint[] {
  const sorted = [...(days ?? [])].sort((a, b) => a.date.localeCompare(b.date));
  if (!sorted.length) return [];
  const firstT = Date.parse(`${sorted[0].date}T00:00:00Z`);
  const points: ExposedMovesPoint[] = [{
    date: dateOf(firstT - DAY_MS), t: firstT, exposedZat: '0', hiddenZat: '0', movedZat: '0',
    exposed: 0, hidden: 0, dayExposedZat: '0', dayMovedZat: '0',
  }];
  const byDate = new Map(sorted.map(d => [d.date, d]));
  const lastT = Date.parse(`${sorted.at(-1)!.date}T00:00:00Z`);
  let exposed = BigInt(0);
  let moved = BigInt(0);
  for (let dayT = firstT; dayT <= lastT; dayT += DAY_MS) {
    const d = byDate.get(dateOf(dayT)) ?? { date: dateOf(dayT), movedZat: '0', fromExposedZat: '0' };
    const dayExposed = BigInt(d.fromExposedZat);
    const dayMoved = BigInt(d.movedZat);
    exposed += dayExposed;
    moved += dayMoved;
    const hidden = moved - exposed;
    points.push({
      date: d.date, t: dayT + DAY_MS,
      exposedZat: exposed.toString(), hiddenZat: hidden.toString(), movedZat: moved.toString(),
      exposed: toZec(exposed), hidden: toZec(hidden),
      dayExposedZat: dayExposed.toString(), dayMovedZat: dayMoved.toString(),
    });
  }
  return points;
}
