export const SIGNIFICANT_FRACTION_DIGITS = 4;

/** A finite non-zero double as the shortest decimal that reads back as it: d.ddd × 10^e. */
export type Decimal = readonly [mantissa: string, exponent: number];

export function toDecimal(v: number): Decimal {
  // toExponential() without an argument gives the shortest round-trip digits.
  const text = v.toExponential();
  const e = text.indexOf("e");
  return e < 0 ? [text, 0] : [text.slice(0, e), Number(text.slice(e + 1))];
}

export function decimalDigits(mantissa: string): string {
  const start = mantissa[0] === "-" ? 1 : 0;
  return mantissa.length > start + 1
    ? mantissa[start] + mantissa.slice(start + 2)
    : mantissa.slice(start);
}

/**
 * Fraction digits a readout shows for a shown value: enough for six significant digits of the fraction,
 * not counting its leading zeros (123456.75 → 2, 0.000123456 → 9, 0.30000000000000004 → 6).
 */
export function readoutFractionDigits(abs: number): number {
  if (!abs || !Number.isFinite(abs)) return 0;
  const [mantissa, exponent] = toDecimal(abs);
  return fractionDigitsOf(decimalDigits(mantissa), exponent + 1);
}

export function fractionDigitsOf(digits: string, point: number): number {
  if (point > 0) return point < digits.length ? 3 : 0;
  for (let i = Math.max(0, point); i < digits.length; i++) {
    if (digits.charCodeAt(i) !== 48) return i - point + SIGNIFICANT_FRACTION_DIGITS;
  }
  return 0;
}
