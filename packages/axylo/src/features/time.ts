// axylo/features/time: calendar-aware ticks and Intl formatting for an x axis holding epoch milliseconds.
import type { FeaturePlugin } from "../shell/contracts.js";

export interface TimeAxisOptions {
  readonly timeZone?: string;
  readonly locale?: string;
}
export interface TimeAxis {
  readonly ticks: (min: number, max: number, count: number) => readonly number[];
  readonly format: (v: number) => string;
}

const S = 1e3,
  M = 6e4,
  H = 36e5,
  D = 864e5;

/** Fixed-length steps up to a week, then whole months and years in UTC, so ticks never drift across DST. */
export function timeTicks(min: number, max: number, count: number): number[] {
  const out: number[] = [];
  // Clamp to the JS Date range: outside it Date.UTC yields NaN and the calendar loop would never terminate.
  const R = 864e13;
  min = Math.max(min, -R);
  max = Math.min(max, R);
  if (!(max > min) || !Number.isFinite(max - min)) return out;
  const raw = (max - min) / Math.max(1, count > 0 ? count : 1);
  // Built per call: a module-level array literal survives a bare import in unminified builds.
  const step = [
    S,
    5 * S,
    15 * S,
    30 * S,
    M,
    5 * M,
    15 * M,
    30 * M,
    H,
    3 * H,
    6 * H,
    12 * H,
    D,
    2 * D,
    7 * D,
  ].find((s) => s >= raw);
  if (step) {
    for (let t = Math.ceil(min / step) * step; t <= max && out.length < 1000; t += step)
      out.push(t);
    return out;
  }
  const months =
    [1, 2, 3, 6, 12, 24, 60, 120].find((m) => m * 30 * D >= raw) ?? Math.ceil(raw / (365 * D)) * 12;
  const d = new Date(min);
  d.setUTCHours(0, 0, 0, 0);
  let y = d.getUTCFullYear(),
    m = Math.ceil(d.getUTCMonth() / months) * months;
  for (;;) {
    // setUTCFullYear avoids Date.UTC remapping years 0–99 to 1900–1999.
    const t = d.setUTCFullYear(y, m, 1);
    if (!(t <= max) || out.length >= 1000) break;
    if (t >= min) out.push(t);
    m += months;
  }
  return out;
}

// Shared by every time axis so remounts reuse formatters; at most 64 entries, oldest dropped first.
const dateFormats = new Map<string, Intl.DateTimeFormat>();

export function createTimeAxis(opts: TimeAxisOptions = {}): TimeAxis {
  const fmt = (o: Intl.DateTimeFormatOptions): Intl.DateTimeFormat => {
    // JSON keeps (locale, timeZone, options) apart where plain joining could collide.
    const key = JSON.stringify([opts.locale, opts.timeZone, o]);
    let f = dateFormats.get(key);
    if (!f) {
      f = new Intl.DateTimeFormat(opts.locale, { timeZone: opts.timeZone, ...o });
      if (dateFormats.size > 63) dateFormats.delete(dateFormats.keys().next().value!);
      dateFormats.set(key, f);
    }
    return f;
  };
  let span = D;
  return {
    ticks(min, max, count) {
      span = (max - min) / Math.max(1, count);
      return timeTicks(min, max, count);
    },
    format(v) {
      if (!Number.isFinite(v)) return "No data";
      const o: Intl.DateTimeFormatOptions =
        span < M
          ? { hour: "2-digit", minute: "2-digit", second: "2-digit" }
          : span < D
            ? { hour: "2-digit", minute: "2-digit" }
            : span < 28 * D
              ? { month: "short", day: "numeric" }
              : { year: "numeric", month: "short" };
      return fmt(o).format(v);
    },
  };
}
export const timeAxis = createTimeAxis;

/** A feature form for symmetry with the other plugins; the axis itself is passed through `xAxis`. */
export function time(opts: TimeAxisOptions = {}): FeaturePlugin<unknown, TimeAxis, "time"> {
  return { id: "time", setup: () => ({ capability: createTimeAxis(opts) }) };
}
