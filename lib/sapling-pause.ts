import { NU7_TARGET_SECONDS } from './block-speed';

function isPositiveHeight(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0 && value < 500_000_000;
}

type BlockchainInfo = {
  data?: { blocks?: unknown; shieldedPoolFreezes?: { sapling?: { height?: unknown } } };
};

/** The freeze height is the first block that excludes Sapling components. */
export function describeSaplingPause(body: unknown, nowMs: number, currency: string) {
  const data = (body as BlockchainInfo | null)?.data;
  const height = data?.shieldedPoolFreezes?.sapling?.height;
  const tip = data?.blocks;
  if (!isPositiveHeight(height) || !isPositiveHeight(tip)) return null;

  const effect = `${currency} in Sapling cannot move until a later upgrade.`;
  if (tip >= height) {
    return { height, lead: 'Sapling has been paused since block', detail: `. ${effect}` };
  }

  const estimate = new Date(nowMs + (height - tip) * NU7_TARGET_SECONDS * 1000);
  const day = estimate.toLocaleDateString('en-US', { dateStyle: 'long', timeZone: 'UTC' });
  return { height, lead: 'Sapling pauses at block', detail: `, around ${day}. After that, ${effect}` };
}
