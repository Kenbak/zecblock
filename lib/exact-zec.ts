/** Exact ZEC amounts for tools: zatoshis are integers, so no float ever decides a digit. */
const ZATOSHIS = BigInt(100_000_000);

/** "1,234.5" -> 123450000000n. Null for anything that is not a plain amount with at most 8 decimals. */
export function parseZec(text: string): bigint | null {
  const match = /^(\d*)(?:\.(\d*))?$/.exec(text.trim().replace(/,/g, ''));
  if (!match || !(match[1] || match[2]) || (match[2]?.length ?? 0) > 8) return null;
  return BigInt(match[1] || '0') * ZATOSHIS + BigInt((match[2] ?? '').padEnd(8, '0'));
}

/** 1000000000n -> "10"; 1n -> "0.00000001". Only zeros after the decimal point are dropped. */
export function formatZatoshisAsZec(zatoshis: bigint): string {
  const fraction = (zatoshis % ZATOSHIS).toString().padStart(8, '0').replace(/0+$/, '');
  return `${zatoshis / ZATOSHIS}${fraction ? `.${fraction}` : ''}`;
}

/** For APIs that return ZEC as a number: exact to the zatoshi, never in scientific notation. */
export function formatZecNumber(zec: number): string {
  return formatZatoshisAsZec(BigInt(Math.round(zec * 1e8)));
}
