// axylo/features/time: calendar-aware ticks and Intl formatting for an x axis holding epoch milliseconds.
import { dateFormatter } from "../format/date.js";
import type { FeaturePlugin } from "../shell/contracts.js";

export interface TimeAxisOptions {
  readonly timeZone?: string;
  readonly locale?: string;
}
export interface TimeAxis {
  readonly ticks: (min: number, max: number, count: number) => readonly number[];
  readonly format: (v: number) => string;
}

const M = 6e4,
  D = 864e5;
const fixedSteps = [
  1e3, 5e3, 15e3, 30e3,
  6e4, 3e5, 9e5, 18e5,
  36e5, 108e5, 216e5, 432e5,
  864e5, 1728e5, 6048e5,
];

/** Fixed-length steps up to a week, then whole months and years in UTC, so ticks never drift across DST. */
export function timeTicks(min: number, max: number, count: number): number[] {
  // Clamp to the Date range before computing steps or calendar boundaries.
  const R = 864e13;
  min = Math.max(min, -R);
  max = Math.min(max, R);
  if (!(max > min)) return [];
  const out: number[] = [];
  const raw = (max - min) / Math.max(1, count || 1);
  const step = fixedSteps.find((step) => step >= raw);
  if (step) {
    for (let t = Math.ceil(min / step) * step; t <= max && out.length < 1000; t += step)
      out.push(t);
    return out;
  }
  const months =
    [1, 2, 3, 6, 12, 24, 60, 120].find((m) => m * 30 * D >= raw) ?? Math.ceil(raw / (365 * D)) * 12;
  const date = new Date(min);
  const year = date.getUTCFullYear();
  let month = Math.ceil(date.getUTCMonth() / months) * months;
  date.setTime(0);
  for (; out.length < 1000; month += months) {
    // setUTCFullYear avoids Date.UTC remapping years 0–99 to 1900–1999.
    const t = date.setUTCFullYear(year, month, 1);
    if (!(t <= max)) break;
    if (t >= min) out.push(t);
  }
  return out;
}

export function createTimeAxis(opts: TimeAxisOptions = {}): TimeAxis {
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
              : { month: "short", year: "numeric" };
      return dateFormatter(opts.locale, opts.timeZone, o)(v);
    },
  };
}
export const timeAxis = createTimeAxis;

/** A feature form for symmetry with the other plugins; the axis itself is passed through `xAxis`. */
export function time(opts: TimeAxisOptions = {}): FeaturePlugin<unknown, TimeAxis, "time"> {
  return { id: "time", setup: () => ({ capability: createTimeAxis(opts) }) };
}
