import type {
  AnyFeature,
  CapabilitiesOf,
  Diagnostic,
  DiagnosticSink,
  FeatureIdCheck,
  MountOptions,
  ShellChart,
  ShellHost,
} from "../shell/contracts.js";
import type { NumberText, TableDriver } from "../shell/runtime.js";
import { mountCssChart as mount } from "./basic-core.js";
import { navigateIndex, noHit, pageOf, report, SERIES_PAINT, type BasicOptions } from "./basic-core.js";
import { inRange, numberText, plotFor, plotGeometry, reuseLayer, round } from "./basic-cartesian.js";
import type { Plot } from "./cartesian-core.js";
import { adoptCursors, beginCursor } from "./cursor.js";

type CalendarData =
  | { readonly dates: readonly string[]; readonly values: ArrayLike<number>; readonly entries?: never }
  | { readonly entries: readonly { readonly date: string; readonly value: number }[]; readonly dates?: never };
interface CalendarSettings extends BasicOptions {
  /** 0 = weeks start on Sunday (default), 1 = Monday. */
  readonly weekStart?: 0 | 1;
  readonly startDate?: string;
  readonly endDate?: string;
  /** Value domain of the colour ramp; defaults to the observed data range. */
  readonly colorRange?: readonly [number, number];
}
export type CalendarOptions = CalendarSettings & (CalendarData | { readonly data: CalendarData });
export interface CalendarPoint {
  readonly index: number;
  readonly date: string;
  /** 0 = Sunday … 6 = Saturday. */
  readonly weekday: number;
  readonly value: number | null;
}
interface CalendarState {
  readonly options: CalendarOptions;
  readonly sink: DiagnosticSink;
  readonly first: number;
  readonly values: Float64Array;
  readonly lead: number;
  readonly weeks: number;
  readonly dataLow: number;
  readonly dataHigh: number;
  readonly scaleLow: number;
  readonly scaleHigh: number;
  readonly active: number;
  plot: Plot | null;
  group: Element | null;
}

/** Days since 1970-01-01 of a proleptic Gregorian civil date (Hinnant's days_from_civil). */
export function daysFromCivil(y: number, m: number, d: number): number {
  const fl = Math.floor;
  y -= m <= 2 ? 1 : 0;
  const era = fl(y / 400),
    yoe = y - era * 400,
    doy = fl((153 * (m + (m > 2 ? -3 : 9)) + 2) / 5) + d - 1;
  return era * 146097 + yoe * 365 + fl(yoe / 4) - fl(yoe / 100) + doy - 719468;
}
export function civilFromDays(z: number): readonly [number, number, number] {
  const fl = Math.floor;
  z += 719468;
  const era = fl(z / 146097),
    doe = z - era * 146097,
    yoe = fl((doe - fl(doe / 1460) + fl(doe / 36524) - fl(doe / 146096)) / 365),
    doy = doe - (365 * yoe + fl(yoe / 4) - fl(yoe / 100)),
    mp = fl((5 * doy + 2) / 153),
    m = mp < 10 ? mp + 3 : mp - 9;
  return [yoe + era * 400 + (m <= 2 ? 1 : 0), m, doy - fl((153 * mp + 2) / 5) + 1];
}
/** Days since 1970-01-01, or null unless `text` is a real `YYYY-MM-DD` date. */
export function parseCivilDate(text: string): number | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
  if (!match) return null;
  const y = +match[1]!,
    m = +match[2]!,
    d = +match[3]!,
    len = m === 2 ? (y % 4 || (!(y % 100) && y % 400) ? 28 : 29) : (2640 >> m) & 1 ? 30 : 31;
  return m >= 1 && m <= 12 && d >= 1 && d <= len ? daysFromCivil(y, m, d) : null;
}
/** 0 = Sunday; 1970-01-01 was a Thursday. */
export const weekdayOf = (days: number): number => (((days + 4) % 7) + 7) % 7;
const pad = (n: number, w = 2): string => String(n).padStart(w, "0");
export const civilText = (days: number): string => {
  const [y, m, d] = civilFromDays(days);
  return `${pad(y, 4)}-${pad(m)}-${pad(d)}`;
};
const MONTHS = "JanFebMarAprMayJunJulAugSepOctNovDec";
const WEEKDAYS = "SunMonTueWedThuFriSat";
const round3 = (v: number): number => Math.round(v * 1000) / 1000;
const cellOf = (size: number): number => Math.max(0.25, size - Math.min(2, size * 0.2));

const pointOf = (s: CalendarState, index: number): CalendarPoint => {
  const v = s.values[index]!;
  return { index, date: civilText(s.first + index), weekday: weekdayOf(s.first + index), value: Number.isNaN(v) ? null : v };
};

export const calendarDriver: TableDriver<CalendarOptions, CalendarState, CalendarPoint> = {
  cssTheme: true,
  adoptSvg(svg, state, seeds) {
    const group = svg.firstElementChild;
    if (group?.getAttribute("class") === "axylo-calendar") {
      adoptCursors(group, seeds);
      state.group = group as SVGGElement;
    }
  },
  kind: "calendar",
  defaultLookupMode: "nearest",
  prepare(options, sink) {
    const fail = (code: Diagnostic["code"], field: string, msg: string, index?: number): { ok: false } => {
      report(sink, index === undefined ? { code, severity: "error", field } : { code, severity: "error", field, index }, msg);
      return { ok: false };
    };
    const data = "data" in options ? options.data : options,
      n = data.entries ? data.entries.length : data.dates.length;
    if (!data.entries && data.values.length !== n)
      return fail("AX100", "values", __DEV__ ? `dates has ${n} entries and values ${data.values.length}.` : "");
    const range = options.colorRange;
    if (range !== undefined && (!Number.isFinite(range[0]) || !Number.isFinite(range[1]) || !(range[0] < range[1])))
      return fail("AX199", "colorRange", __DEV__ ? "colorRange must be two finite numbers in increasing order." : "");
    const days = new Float64Array(n);
    let lo = Infinity,
      hi = -Infinity;
    for (let i = 0; i < n; i++) {
      const text = data.entries ? data.entries[i]!.date : data.dates[i]!,
        day = parseCivilDate(text);
      if (day === null)
        return fail("AX199", "dates", __DEV__ ? `"${text}" is not a valid YYYY-MM-DD calendar date.` : "", i);
      days[i] = day;
      if (day < lo) lo = day;
      if (day > hi) hi = day;
    }
    for (const field of ["startDate", "endDate"] as const) {
      const text = options[field];
      if (text === undefined) continue;
      const day = parseCivilDate(text);
      if (day === null)
        return fail("AX199", field, __DEV__ ? `${field} "${text}" is not a valid YYYY-MM-DD calendar date.` : "");
      if (field === "startDate") lo = day;
      else hi = day;
    }
    if (!(lo <= hi) || hi - lo >= 36600)
      return fail("AX199", "dates", __DEV__ ? "The calendar needs a date range of 1 day to 100 years." : "");
    const values = new Float64Array(hi - lo + 1).fill(NaN),
      seen = new Uint8Array(values.length);
    let outside = 0,
      duplicate = -1,
      gaps = 0;
    for (let i = 0; i < n; i++) {
      const at = days[i]! - lo,
        v = data.entries ? data.entries[i]!.value : data.values[i]!;
      if (at < 0 || at >= values.length) {
        outside++;
        continue;
      }
      if (seen[at] && duplicate < 0) duplicate = i;
      seen[at] = 1;
      if (!Number.isFinite(v)) gaps++;
      values[at] = Number.isFinite(v) ? v : NaN;
    }
    if (duplicate >= 0) return fail("AX108", "dates", __DEV__ ? "A date appears more than once." : "", duplicate);
    if (gaps)
      report(sink, { code: "AX103", severity: "warning", field: "values", count: gaps }, __DEV__ ? "Values that are not finite are drawn as empty days." : "");
    if (outside)
      report(sink, { code: "AX199", severity: "warning", field: "dates", count: outside }, __DEV__ ? "Dates outside startDate–endDate are not drawn." : "");
    let dataLow = Infinity,
      dataHigh = -Infinity,
      active = 0;
    for (let i = 0; i < values.length; i++) {
      const v = values[i]!;
      if (Number.isNaN(v)) continue;
      active++;
      if (v < dataLow) dataLow = v;
      if (v > dataHigh) dataHigh = v;
    }
    const lead = (weekdayOf(lo) - (options.weekStart ?? 0) + 7) % 7;
    return {
      ok: true,
      dirty: 31,
      state: {
        options,
        sink,
        first: lo,
        values,
        lead,
        weeks: Math.ceil((values.length + lead) / 7),
        dataLow,
        dataHigh,
        scaleLow: range ? range[0] : dataLow,
        scaleHigh: range ? range[1] : dataHigh,
        active,
        plot: null,
        group: null,
      },
    };
  },
  measureAndRender(s, env, svg, dirty) {
    if (!(dirty & 3) && s.plot) return;
    if (!plotFor(svg, env, s.sink)) {
      s.plot = null;
      return;
    }
    const size = Math.min((env.width - 40) / s.weeks, (env.height - 24) / 7);
    if (!(size > 0)) {
      s.plot = null;
      report(s.sink, { code: "AX142", severity: "hint" }, __DEV__ ? "The plot is too small to draw." : "");
      return;
    }
    // One prepared state keeps its layer across resizes so the cursor can retain nodes; a new state starts from
    // a cleared layer, so nothing the cursor did not write survives into it.
    const group = (s.group = s.group?.parentNode === svg ? s.group : reuseLayer(svg, s.group, "axylo-calendar")),
      out = beginCursor(group),
      cell = cellOf(size),
      inset = (size - cell) / 2,
      sz = round3(cell),
      gridW = size * s.weeks,
      left = Math.max(32, Math.floor((env.width - gridW + 24) / 2)),
      plot = (s.plot = { left, top: 18, width: gridW, height: size * 7 }),
      start = s.options.weekStart ?? 0;
    // Keep the series in a fixed cursor slot even when a resize hides weekday labels.
    const cells = beginCursor(out.write("g", { class: "axylo-series" }));
    let lastRowY = -Infinity;
    for (let r = 0; r < 7; r += 2) {
      const y = plot.top + (r + 0.5) * size;
      if (y - lastRowY < 12) continue;
      lastRowY = y;
      const w = (r + start) % 7;
      out.write(
        "text",
        { class: "axylo-tick", x: left - 4, y: round(y), "text-anchor": "end", "dominant-baseline": "central" },
        WEEKDAYS.slice(w * 3, w * 3 + 3),
      );
    }
    const span = s.scaleHigh - s.scaleLow,
      // One subpath per day preserves the grid, with only one node per opacity plus the empty-day outline.
      runs: string[] = [],
      tail = `h${sz}v${sz}h${-sz}z`;
    let lastMonthX = -Infinity;
    const [y0, m0, d0] = civilFromDays(s.first),
      // A range that starts mid-month (a rolling year) opens with a stub month. Where its label would crowd out
      // the next month's, the next month keeps the slot: otherwise the stub name sits over weeks of the next month
      // and that month is never named. Month 13 is January of the next year in the March-based formula.
      next = daysFromCivil(y0, m0 + 1, 1) - s.first,
      stub = d0 > 1 && next < s.values.length && (((next + s.lead) / 7) | 0) * size < 28;
    for (let i = 0; i < s.values.length; i++) {
      const at = i + s.lead,
        col = (at / 7) | 0,
        row = at - col * 7,
        [, month, d] = civilFromDays(s.first + i);
      if (d === 1 || (!i && !stub)) {
        const mx = plot.left + col * size;
        if (mx - lastMonthX >= 28 && mx + 20 <= env.width) {
          lastMonthX = mx;
          out.write("text", { class: "axylo-tick", x: round(mx), y: 12 }, MONTHS.slice(month * 3 - 3, month * 3));
        }
      }
      const v = s.values[i]!,
        opacity = span > 0 ? Math.min(1, Math.max(0, (v - s.scaleLow) / span)) : 1,
        // An overflowing span can give NaN at the high end. SVG used its default opacity there.
        step = Number.isNaN(v) ? 0 : 1 + (Number.isNaN(opacity) ? 100 : Math.round(100 * (0.15 + 0.85 * opacity)));
      runs[step] = (runs[step] ?? "") + `M${round3(plot.left + col * size + inset)} ${round3(plot.top + row * size + inset)}${tail}`;
    }
    for (let step = 0; step < runs.length; step++) {
      const d = runs[step];
      if (d === undefined) continue;
      cells.write(
        "path",
        step
          ? { class: "axylo-cell", d, fill: SERIES_PAINT[0], "fill-opacity": (step - 1) / 100 }
          : { class: "axylo-cell", d, fill: "none", stroke: "currentColor", "stroke-opacity": 0.2 },
      );
    }
    cells.finish();
    out.finish();
  },
  summary: (s) =>
    `${s.options.label ?? "Calendar heatmap"}: ${civilText(s.first)} to ${civilText(s.first + s.values.length - 1)}, ${s.active} days with data` +
    (s.active ? `, values from ${numberText(s.dataLow)} to ${numberText(s.dataHigh)}.` : "."),
  readPoint(s, index) {
    if (!inRange(index, s.values.length)) return null;
    const point = pointOf(s, index);
    return {
      index,
      point,
      text: `${WEEKDAYS.slice(point.weekday * 3, point.weekday * 3 + 3)} ${point.date}: ${numberText(point.value ?? NaN)}`,
    };
  },
  navigate(s, index, key) {
    const count = s.values.length;
    if (index < 0) return navigateIndex(count, index, key);
    const d = key === "ArrowLeft" ? -7 : key === "ArrowRight" ? 7 : key === "ArrowUp" ? -1 : key === "ArrowDown" ? 1 : 0;
    if (d) {
      const to = index + d;
      return to >= 0 && to < count ? to : index;
    }
    return navigateIndex(count, index, key);
  },
  table: (s, page, size, raw: NumberText = numberText) =>
    pageOf(["Date", "Value"], s.values.length, page, size, (i) => {
      const p = pointOf(s, i);
      return [p.date, raw(p.value ?? NaN)];
    }),
  createLookup(s) {
    const plot = s.plot;
    if (!plot) return { hit: noHit };
    const size = plot.height / 7;
    return {
      hit(x, y) {
        if (x < plot.left || x >= plot.left + plot.width || y < plot.top || y >= plot.top + plot.height) return null;
        const col = Math.floor((x - plot.left) / size),
          row = Math.floor((y - plot.top) / size),
          index = col * 7 + row - s.lead;
        return row >= 0 && row < 7 && col >= 0 && col < s.weeks && index >= 0 && index < s.values.length
          ? { index, distance: 0 }
          : null;
      },
    };
  },
  geometry: (s) => plotGeometry(s.plot),
  focusCoords(s, i) {
    const p = s.plot;
    if (!p || !inRange(i, s.values.length)) return null;
    const size = p.height / 7,
      cell = cellOf(size),
      inset = (size - cell) / 2,
      at = i + s.lead;
    return { x: p.left + ((at / 7) | 0) * size + inset, y: p.top + (at % 7) * size + inset, width: cell, height: cell };
  },
  keyOf: (s, i) => (inRange(i, s.values.length) ? civilText(s.first + i) : null),
  resolveKey(s, key) {
    const d = typeof key === "string" ? parseCivilDate(key) : null;
    return d !== null && d >= s.first && d < s.first + s.values.length ? d - s.first : -1;
  },
};

export type CalendarHost = ShellHost<CalendarOptions, CalendarPoint>;
type CalendarFeature = AnyFeature<CalendarHost>;

export function calendar<const Features extends readonly CalendarFeature[]>(
  element: HTMLElement,
  options: CalendarOptions,
  extra: Omit<MountOptions<CalendarOptions, Features & FeatureIdCheck<Features>>, "options"> & {
    readonly features: Features & FeatureIdCheck<Features>;
  },
): ShellChart<CalendarOptions, CalendarPoint, CapabilitiesOf<Features>>;
export function calendar<const Features extends readonly CalendarFeature[] | undefined = undefined>(
  element: HTMLElement,
  options: CalendarOptions,
  extra?: Omit<MountOptions<CalendarOptions, Features & FeatureIdCheck<NonNullable<Features>>>, "options">,
): ShellChart<CalendarOptions, CalendarPoint>;
export function calendar(
  element: HTMLElement,
  options: CalendarOptions,
  extra?: Omit<MountOptions<CalendarOptions, readonly CalendarFeature[] | undefined>, "options">,
): ShellChart<CalendarOptions, CalendarPoint> {
  return mount(element, calendarDriver, { ...extra, options });
}
