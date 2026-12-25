/** Geometry and colors shared by the on-page Market heat gauge and its share card. */
export const GAUGE = { width: 240, height: 142, center: 120, hub: 20 } as const;
export const GAUGE_COLORS = ['transparent', 'sapling', 'gold', 'deshielding', 'distinctive'] as const;
const point = (score: number, radius: number) => {
  const angle = Math.PI * (1 - score / 100);
  return `${(GAUGE.center + radius * Math.cos(angle)).toFixed(2)} ${(GAUGE.center - radius * Math.sin(angle)).toFixed(2)}`;
};
const segment = (from: number, to: number) =>
  `M ${point(from, 108)} A 108 108 0 0 1 ${point(to, 108)} L ${point(to, 74)} A 74 74 0 0 0 ${point(from, 74)} Z`;
/** Five equal 20-point arcs, cold to hot, with a hairline gap between them. */
export const GAUGE_SEGMENTS = GAUGE_COLORS.map((color, i) => ({ color, d: segment(i * 20 + (i ? 0.6 : 0), (i + 1) * 20 - (i < 4 ? 0.6 : 0)) }));
/** Needle pointing straight up; rotate by needleAngle around the hub. */
export const GAUGE_NEEDLE = `M ${GAUGE.center - 3} ${GAUGE.center} L ${GAUGE.center} 28 L ${GAUGE.center + 3} ${GAUGE.center} Z`;
export const needleAngle = (score: number) => Math.min(100, Math.max(0, score)) * 1.8 - 90;
