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

const MIXED_FRACTION_DIGITS = 3;

/** Fractional precision for an unscaled value; integers have no fractional digits. */
export function readoutFractionDigits(value: number): number {
  return Number.isInteger(value) ? 0 : nonIntegerFractionDigits(value);
}

export function nonIntegerFractionDigits(value: number): number {
  if (!Number.isFinite(value)) return 0;
  if (Math.abs(value) >= 1) return MIXED_FRACTION_DIGITS;
  // A nonzero normalized mantissa starts with a significant digit. Its exponent
  // gives the leading zeros exactly, including just below powers of ten.
  const exponent = Number(value.toExponential().split("e")[1]);
  return SIGNIFICANT_FRACTION_DIGITS - (exponent + 1);
}

export function fractionDigitsOf(digits: string, point: number): number {
  if (point > 0) return point < digits.length ? MIXED_FRACTION_DIGITS : 0;
  for (let i = Math.max(0, point); i < digits.length; i++) {
    if (digits.charCodeAt(i) !== 48) return i - point + SIGNIFICANT_FRACTION_DIGITS;
  }
  return 0;
}
