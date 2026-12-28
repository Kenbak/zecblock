/** Exact ZEC amounts for tools: zatoshis are integers, so no float ever decides a digit. */
const ZATOSHIS = BigInt(100_000_000);

const GROUPED_INTEGER = /^[1-9]\d{0,2}(?:,\d{3})+$/;

export function parseZatoshi(text: string): bigint | null {
  const value = text.trim();
  if (/^\d+$/.test(value)) return BigInt(value);
  return GROUPED_INTEGER.test(value) ? BigInt(value.replace(/,/g, '')) : null;
}

/** Prefer grouped thousands ("1,234") over a decimal comma ("1,5" or "0,123"). */
export function parseZec(text: string): bigint | null {
  let value = text.trim();
  if (value.includes(',')) {
    const [whole, ...rest] = value.split('.');
    if (GROUPED_INTEGER.test(whole)) {
      value = [whole.replace(/,/g, ''), ...rest].join('.');
    } else if (!value.includes('.')) {
      value = value.replace(',', '.');
    }
  }
  const match = /^(\d*)(?:\.(\d*))?$/.exec(value);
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
