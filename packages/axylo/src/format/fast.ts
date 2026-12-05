import { nonIntegerFractionDigits } from "./fraction.js";

export interface NumberFormatter {
  format(value: number): string;
}

const cache = new Map<string, Intl.NumberFormat>();
export const english = (locale?: string): boolean => !locale || /^en(-us)?$/i.test(locale);

export function cachedNumberFormat(
  locale: string | undefined,
  key: string,
  options: Intl.NumberFormatOptions,
): Intl.NumberFormat {
  locale ||= "en";
  const id = locale + ":" + key;
  let format = cache.get(id);
  if (!format) {
    format = new Intl.NumberFormat(locale, options);
    if (cache.size === 64) cache.delete(cache.keys().next().value!);
    cache.set(id, format);
  }
  return format;
}

function decimal(digits: string, point: number): string {
  digits = digits.replace(/0+$/, "");
  if (!digits) return "0";
  if (point <= 0) return "0." + "0".repeat(-point) + digits;
  return (
    groupDecimal(digits.slice(0, point).padEnd(point, "0")) +
    (point < digits.length ? "." + digits.slice(point) : "")
  );
}

const groupDecimal = (text: string): string => text.replace(/(?<=^-?\d+)(?=(\d{3})+\b)/g, ",");

export function formatSig6(value: number, locale?: string): string {
  const text = String(value);
  // A short decimal already fits six significant digits. Larger or exponential
  // values use Intl's decimal rounding, including halfway cases.
  if (text.length <= 6 && Math.abs(value) < 1000 && !text.includes("e") && english(locale))
    return Object.is(value, -0) ? "-0" : text;
  return cachedNumberFormat(locale, "s6", { maximumSignificantDigits: 6 }).format(value);
}

function plain(value: number, shift: number, fraction: number): string {
  if (!isFinite(value)) return String(value).replace("Infinity", "∞");
  const [mantissa, exponent] = Math.abs(value).toExponential().split("e");
  let digits = mantissa!.replace(".", "");
  let point = +exponent! + 1 + shift;
  const keep = point + fraction;
  if (keep < digits.length) {
    const head = digits.slice(0, Math.max(0, keep));
    // A round-trip decimal can keep 16 digits before a carry, beyond safe integer precision.
    digits = digits[keep]! >= "5" ? String(BigInt(head) + 1n) : head;
    if (digits.length > keep) point += digits.length - keep;
  }
  // Finite here, so the reciprocal's sign is the value's own, minus zero included.
  return (1 / value < 0 ? "-" : "") + decimal(digits, point);
}

// An exponent or "Infinity" (the y) is Intl's to spell: it writes ∞ itself.
function spell(value: number, locale?: string): string {
  const text = String(value);
  return english(locale) && !/[ey]/.test(text)
    ? groupDecimal(text)
    : cachedNumberFormat(locale, "s21", { maximumSignificantDigits: 21 }).format(value);
}

export const formatExact = (value: number, locale?: string): string =>
  Object.is(value, -0) && english(locale) ? "-0" : spell(value, locale);

export const formatPercent1 = (value: number, locale?: string): string =>
  english(locale)
    ? plain(value, 2, 1) + "%"
    : cachedNumberFormat(locale, "p1", { style: "percent", maximumFractionDigits: 1 }).format(
        value,
      );

export const formatPercentExact = (value: number, locale?: string): string =>
  english(locale)
    ? plain(value, 2, Infinity) + "%"
    : cachedNumberFormat(locale, "p21", { style: "percent", maximumSignificantDigits: 21 }).format(
        value,
      );

function localizedFixed(value: number, maxFrac: number, locale?: string): string {
  return cachedNumberFormat(locale, "f" + maxFrac, { maximumFractionDigits: maxFrac }).format(value);
}

export function formatFixed(value: number, maxFrac: number, locale?: string): string {
  if (!english(locale)) return localizedFixed(value, maxFrac, locale);
  if (!(maxFrac >= 0 && maxFrac <= 100)) throw new RangeError("maximumFractionDigits out of range");
  return plain(value, 0, Math.floor(maxFrac));
}

/** Keep the full integer part and count fractional precision after any leading zeros below one. */
export function formatReadout(value: number, locale?: string): string {
  if (Number.isInteger(value)) return spell(value || 0, locale);
  const places = nonIntegerFractionDigits(value);
  // Past a hundred places only the exponent can be read.
  if (places > 100) return tickText(value, locale, formatExact);
  return english(locale) ? plain(value, 0, places) : localizedFixed(value, places, locale);
}

/**
 * Text people read or hear (summary, table, label): the full integer part and at most six digits of the
 * fraction, counted after its leading zeros below one (F6), so 0.1 + 0.2 reads "0.3" and not the seventeen
 * digits of its double. CSV asks the drivers for raw numbers and never comes through here.
 */
export const fastNumberFormatter = (locale?: string): NumberFormatter => ({
  format: (value) =>
    spell(Math.abs(value) < 1 ? +value.toPrecision(6) : +value.toFixed(6), locale),
});
export const fastPercentFormatter = (locale?: string): NumberFormatter => ({
  format: (value) => formatPercent1(value, locale),
});

/**
 * Ticks may be compact (F6). Where the double spells itself with an exponent (below 1e-6, from 1e21) the
 * decimal is a run of zeros nobody can count and the gutter cuts through, so the tick keeps the exponent:
 * six digits of mantissa in the chart's own number style, then `E` and the power of ten.
 */
export function tickText(
  value: number,
  locale: string | undefined,
  plain: (value: number, locale?: string) => string,
): string {
  // Six digits first: a tick computed as 9.999999999999999e-30 is the 1e-29 gridline.
  const [mantissa, exponent] = String(+value.toPrecision(6)).split("e");
  return exponent ? plain(+mantissa!, locale) + "E" + +exponent : plain(value, locale);
}
