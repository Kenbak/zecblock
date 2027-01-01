export const BLOCK_FILTER_KEYS = [
  "software", "pool", "order", "from", "to", "min_height", "max_height",
  "min_interval", "max_interval", "min_size", "max_size",
  "min_fees", "max_fees", "min_txs", "max_txs",
] as const;
export type BlockFilterValues = Partial<
  Record<(typeof BLOCK_FILTER_KEYS)[number], string>
>;

// URL and API sizes are bytes. The form converts KB before validation.
const limits = [
  ['height', 'Block height', '2,147,483,647'],
  ['interval', 'Block interval', '2,147,483,647 seconds'],
  ['size', 'Block size', '2,147,483.647 KB'],
  ['fees', 'Total fees', '21,000,000 ZEC'],
  ['txs', 'Transaction count', '2,147,483,647'],
] as const;

export function blockFilterProblem(values: BlockFilterValues) {
  for (const [metric, label, display] of limits) {
    const fees = metric === 'fees';
    const pattern = fees ? /^\d{1,8}(?:\.\d{1,8})?$/ : metric === 'height' ? /^\d+$/ : /^\d{1,10}$/;
    for (const bound of ['min', 'max'] as const) {
      const field = `${bound}_${metric}` as const;
      const value = values[field];
      if (!value) continue;
      if (Number(value) > (fees ? 21000000 : 2147483647)) {
        return { field, message: `${label} is too large. The highest value allowed is ${display}.` };
      }
      if (!pattern.test(value)) {
        return { field, message: `Enter ${fees ? 'a non-negative ZEC amount with up to 8 decimals' : `a non-negative whole number${metric === 'size' ? ' of bytes' : ''}`} for ${label.toLowerCase()}.` };
      }
    }
    const min = values[`min_${metric}`];
    const max = values[`max_${metric}`];
    if (min && max && Number(min) > Number(max)) {
      return { field: `max_${metric}`, message: 'Maximum must be at least the minimum.' };
    }
  }
  if (values.from && values.to && values.from > values.to) {
    return { field: 'to', message: 'End date must be on or after the start date.' };
  }
  return null;
}
