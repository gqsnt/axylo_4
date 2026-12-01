import { readoutFractionDigits } from "./fraction.js";

export interface NumberFormatter {
  format(value: number): string;
}

const cache = new Map<string, Intl.NumberFormat>();
const english = (locale?: string): boolean => !locale || /^en(-us)?$/i.test(locale);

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

const group = (whole: string): string => whole.replace(/\B(?=(\d{3})+$)/g, ",");
const sign = (value: number): string => (value < 0 || Object.is(value, -0) ? "-" : "");
const magnitude = (value: number): number => Math.abs(value);

function decimal(digits: string, point: number): string {
  digits = digits.replace(/0+$/, "");
  if (!digits) return "0";
  if (point <= 0) return "0." + "0".repeat(-point) + digits;
  return (
    group(digits.slice(0, point).padEnd(point, "0")) +
    (point < digits.length ? "." + digits.slice(point) : "")
  );
}

const groupDecimal = (text: string): string =>
  text.replace(/(?<=^-?\d+)(?=(\d{3})+\b)/g, ",").replace("Infinity", "∞");

export function formatSig6(value: number, locale?: string): string {
  if (!english(locale) || String(value).includes("e"))
    return cachedNumberFormat(locale, "s6", { maximumSignificantDigits: 6 }).format(value);
  if (Object.is(value, -0)) return "-0";
  // A binary approximation to a decimal tie can round down in toPrecision.
  const nudged = +value.toExponential().replace(/(\.\d{5})5e/, "$16e");
  return groupDecimal(String(+nudged.toPrecision(6)).replace("1e+21", "1000000000000000000000"));
}

/** The shortest spelling of a double can have 17 digits, so a kept prefix can exceed 2^53. */
function increment(digits: string): string {
  return digits.replace(/\d9*$/, (tail) => String(+tail[0]! + 1) + "0".repeat(tail.length - 1));
}

function plain(value: number, shift: number, fraction: number): string {
  if (!isFinite(value)) return String(value).replace("Infinity", "∞");
  const [mantissa, exponent] = magnitude(value).toExponential().split("e");
  let digits = mantissa!.replace(".", "");
  let point = +exponent! + 1 + shift;
  const keep = point + fraction;
  if (keep < digits.length) {
    const head = digits.slice(0, Math.max(0, keep));
    digits = digits[keep]! >= "5" ? increment(head || "0") : head;
    if (digits.length > keep) point += digits.length - keep;
  }
  return sign(value) + decimal(digits, point);
}

export function formatExact(value: number, locale?: string): string {
  const text = String(value);
  if (!english(locale) || text.includes("e"))
    return cachedNumberFormat(locale, "s21", { maximumSignificantDigits: 21 }).format(value);
  return Object.is(value, -0) ? "-0" : groupDecimal(text);
}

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

export function formatFixed(value: number, maxFrac: number, locale?: string): string {
  if (!english(locale))
    return cachedNumberFormat(locale, "f" + maxFrac, { maximumFractionDigits: maxFrac }).format(
      value,
    );
  if (!(maxFrac >= 0 && maxFrac <= 100)) throw new RangeError("maximumFractionDigits out of range");
  return plain(value, 0, Math.floor(maxFrac));
}

/** Full integer part and six significant fractional digits (F6), including leading fractional zeros. */
export function formatReadout(value: number, locale?: string): string {
  if (Number.isInteger(value)) return formatExact(value || 0, locale);
  const places = readoutFractionDigits(Math.abs(value));
  if (places > 100)
    return cachedNumberFormat(locale, "readout-scientific", { notation: "scientific", maximumSignificantDigits: 6 }).format(value);
  return formatFixed(value, places, locale);
}

export const fastNumberFormatter = (locale?: string): NumberFormatter => ({
  format: (value) => formatExact(value, locale),
});
export const fastPercentFormatter = (locale?: string): NumberFormatter => ({
  format: (value) => formatPercent1(value, locale),
});
