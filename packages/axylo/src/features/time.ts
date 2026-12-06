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
  1e3, 5e3, 15e3, 30e3, 6e4, 3e5, 9e5, 18e5, 36e5, 108e5, 216e5, 432e5, 864e5, 1728e5, 6048e5,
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
  // Labels follow the step timeTicks snaps up to, read off the requested spacing at the bounds of its step
  // table (anything above 12 hours becomes whole days, above 7 days whole months), not the spacing itself,
  // which would print a day's ticks as identical midnights. A clock-time step over more than a day adds the date.
  let span = D,
    total = D;
  // Milliseconds east of UTC at `t`, read from the "GMT-8" or "GMT+5:30" the zone writes in English (plain
  // "GMT" is none). English whatever the axis locale: other locales write other digits and minus signs.
  const off = (t: number): number => {
    const m = /([+-])(\d+):?(\d*)/.exec(
      dateFormatter("en", opts.timeZone, { timeZoneName: "shortOffset" })(t),
    );
    return m ? +(m[1]! + M) * (+m[2]! * 60 + +m[3]!) : 0;
  };
  return {
    ticks(min, max, count) {
      span = (total = max - min) / Math.max(1, count);
      // Every zone is a multiple of 15 minutes from UTC, so steps that fine already stand on its clock, and
      // the hour a clock change repeats keeps its ticks (9e5 ms is 15 minutes). A formatter throws near the ends
      // of the Date range.
      // UTC is its own wall clock, so it skips the offset formatter as well.
      if (opts.timeZone == "UTC" || !(span > 9e5 && min > -8e15 && max < 8e15))
        return timeTicks(min, max, count);
      // Labels are written in the zone, so a tick has to stand where the zone's own day, month or year
      // begins: a UTC month start is still the evening of the month before anywhere west of Greenwich, and
      // would be labelled with that month. Ticks are laid out on the zone's wall clock and mapped back.
      const o = off(min),
        from = min + o,
        to = max + off(max);
      // The step is chosen from the time that really passes, not from a wall clock an hour longer or shorter.
      // A first guess with the offset at the start is at most a clock change away; its own offset settles it.
      return timeTicks(from, to, (count * (to - from)) / (max - min))
        .map((wall) => wall - off(wall - off(wall - o)))
        .filter((t, i, all) => t >= min && t <= max && !(t <= all[i - 1]!));
    },
    format(v) {
      if (!Number.isFinite(v)) return "No data";
      const o: Intl.DateTimeFormatOptions =
        span <= 3e4
          ? { hour: "2-digit", minute: "2-digit", second: "2-digit" }
          : span <= 432e5
            ? total < D
              ? { hour: "2-digit", minute: "2-digit" }
              : { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" }
            : span <= 6048e5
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
