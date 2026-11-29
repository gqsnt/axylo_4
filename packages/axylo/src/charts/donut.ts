import type {
  KeyboardReading,
  LookupIndex,
  NavigationKey,
  RenderEnv,
  TablePage,
} from "../shell/contracts.js";
import type {
  AnyFeature,
  CapabilitiesOf,
  FeatureIdCheck,
  MountOptions,
  ShellChart,
  ShellHost,
} from "../shell/contracts.js";
import { mount } from "../shell/index.js";
import type { ChartDriver, DiagnosticSink } from "../shell/contracts.js";
import type { NumberText } from "../shell/runtime.js";
import {
  clearSvg,
  color,
  navigateIndex,
  noHit,
  pageOf,
  report,
  svgChild,
  type BasicOptions,
} from "./basic-core.js";

export interface PolarSliceInput {
  readonly label: string;
  readonly value: number | null;
  readonly color?: string;
}
export interface PolarOptions extends BasicOptions {
  readonly data: readonly PolarSliceInput[];
  readonly locale?: string;
}
export interface DonutOptions extends PolarOptions {
  readonly innerRadiusRatio?: number;
}
export interface DonutSlice {
  readonly index: number;
  readonly label: string;
  readonly value: number | null;
  readonly share: number;
}
interface Geometry {
  readonly x: number;
  readonly y: number;
  readonly inner: number;
  readonly outer: number;
}
export interface PolarState<O extends PolarOptions> {
  readonly options: O;
  readonly kind: "donut" | "pie";
  readonly sink: DiagnosticSink;
  readonly slices: readonly PolarSliceInput[];
  readonly shares: Float64Array;
  readonly other?: DonutSlice;
  readonly shown: Uint32Array;
  readonly values: Intl.NumberFormat;
  readonly percents: Intl.NumberFormat;
  readonly ratio: number;
  geometry: Geometry | null;
}

const TURN = 6.283185307179586;
function sliceOf(s: PolarState<PolarOptions>, i: number): DonutSlice {
  if (i === s.slices.length) return s.other!;
  const { label, value } = s.slices[i]!;
  return {
    index: i,
    label,
    value: value != null && Number.isFinite(value) ? value : null,
    share: s.shares[i]!,
  };
}
function row(s: PolarState<PolarOptions>, point: DonutSlice, format?: NumberText): [string, string, string] {
  if (format) return [point.label, point.value === null ? "" : format(point.value), point.value === null ? "" : format(point.share)];
  return [
    point.label,
    point.value === null ? "No data" : s.values.format(point.value),
    point.value === null ? "—" : s.percents.format(point.share),
  ];
}
const sliceText = (s: PolarState<PolarOptions>, point: DonutSlice): string => {
  const [label, value, share] = row(s, point);
  return point.value === null ? `${label}: ${value}` : `${label}: ${value} (${share})`;
};

export function preparePolar<O extends PolarOptions>(
  options: O,
  sink: DiagnosticSink,
  ratio: number,
  kind: "donut" | "pie",
): PolarState<O> | null {
  if (!Number.isFinite(ratio) || ratio < 0 || ratio >= 1) {
    report(
      sink,
      { code: "AX150", severity: "warning", field: "innerRadiusRatio" },
      "The inner radius ratio must be at least zero and below one. The default ratio is used.",
    );
    if (options.strict) return null;
    ratio = 0.58;
  }
  const slices = options.data;
  const seen = new Set<string>();
  let max = 0,
    bad = 0,
    first = -1;
  const positive: number[] = [];
  for (let i = 0; i < slices.length; i++) {
    const { label, value } = slices[i]!;
    if (seen.has(label)) {
      report(
        sink,
        { code: "AX108", severity: "error", field: "label", index: i },
        "Polar slice labels must be unique.",
      );
      return null;
    }
    seen.add(label);
    if (value === null) continue;
    if (!Number.isFinite(value)) {
      if (!bad) first = i;
      bad++;
      continue;
    }
    if (value < 0) {
      report(
        sink,
        { code: "AX120", severity: "error", field: "value", index: i },
        "Polar slices cannot have negative values.",
      );
      return null;
    }
    if (value > 0) {
      max = Math.max(max, value);
      positive.push(i);
    }
  }
  if (bad)
    report(
      sink,
      { code: "AX103", severity: "warning", field: "value", index: first, count: bad },
      "Non-finite slices are listed as No data.",
    );
  if (positive.length > 8)
    report(
      sink,
      { code: "AX121", severity: "warning", count: positive.length },
      "Seven largest slices are retained. The remaining positive slices are grouped as Other.",
    );
  // F8 specifies an empty state and the registry has no polar diagnostic for an all-zero total.
  if (
    options.strict &&
    (bad || positive.length > 8 || (slices.length > 0 && !max && slices.some((s) => s.value === 0)))
  )
    return null;
  const shares = new Float64Array(slices.length);
  let total = 0,
    correction = 0;
  for (const i of positive) {
    const part = slices[i]!.value! / max - correction;
    const sum = total + part;
    correction = sum - total - part;
    total = sum;
  }
  const rawTotal = total * max;
  for (const i of positive)
    shares[i] = Number.isFinite(rawTotal)
      ? slices[i]!.value! / rawTotal
      : slices[i]!.value! / max / total;
  let other: DonutSlice | undefined;
  let shown = positive;
  if (positive.length > 8) {
    const largest = [...positive].sort((a, b) => slices[b]!.value! - slices[a]!.value!).slice(0, 7);
    const retained = new Set(largest);
    let share = 0,
      scaled = 0;
    shown = positive.filter((i) => {
      if (retained.has(i)) return true;
      scaled += slices[i]!.value! / max;
      share += shares[i]!;
      return false;
    });
    const summed = scaled * max;
    other = {
      index: slices.length,
      label: `Other (${positive.length - 7})`,
      value: summed,
      share: Number.isFinite(rawTotal) ? summed / rawTotal : share,
    };
    shown.push(other.index);
  }
  return {
    options,
    kind,
    sink,
    ratio,
    slices,
    shares,
    other,
    shown: Uint32Array.from(shown),
    geometry: null,
    values: new Intl.NumberFormat(options.locale, { maximumSignificantDigits: 21 }),
    percents: new Intl.NumberFormat(options.locale, { style: "percent", maximumFractionDigits: 1 }),
  };
}

function arc(g: Geometry, from: number, to: number): string {
  const xy = (r: number, a: number): string => `${g.x + Math.sin(a) * r},${g.y - Math.cos(a) * r}`;
  const draw = (r: number, stop: number, sweep: number, large: boolean): string =>
    `A${r},${r} 0 ${+large} ${sweep} ${xy(r, stop)}`;
  const { outer, inner } = g;
  if (to - from >= TURN) {
    const circle = `M${xy(outer, 0)}${draw(outer, Math.PI, 1, false)}${draw(outer, 0, 1, false)}Z`;
    return inner > 0
      ? circle + `M${xy(inner, 0)}${draw(inner, Math.PI, 0, false)}${draw(inner, 0, 0, false)}Z`
      : circle;
  }
  const large = to - from > Math.PI;
  const start = `M${xy(outer, from)}${draw(outer, to, 1, large)}`;
  return (
    start + (inner > 0 ? `L${xy(inner, to)}${draw(inner, from, 0, large)}Z` : `L${g.x},${g.y}Z`)
  );
}

function sectors(
  s: PolarState<PolarOptions>,
  visit: (index: number, from: number, to: number) => void,
): void {
  let from = 0;
  for (let rank = 0; rank < s.shown.length; rank++) {
    const i = s.shown[rank]!;
    const share = i === s.slices.length ? s.other!.share : s.shares[i]!;
    const to = rank + 1 === s.shown.length ? TURN : Math.min(TURN, from + share * TURN);
    visit(i, from, to);
    from = to;
  }
}

export function polarRender(
  s: PolarState<PolarOptions>,
  { width, height }: RenderEnv,
  svg: SVGSVGElement,
  dirty: number,
): void {
  if (!(dirty & 7) && s.geometry) return;
  clearSvg(svg);
  s.geometry = null;
  if (!(width > 0 && height > 0 && Number.isFinite(width + height))) return;
  svg.setAttribute("viewBox", `0 0 ${width} ${height}`);
  const textHeight = 16;
  const legendCount = s.slices.length + (s.other ? 1 : 0);
  const x = width / 2,
    y = height / 2;
  const outer = Math.min(x, y) - 4;
  const g = { x, y, outer, inner: outer * s.ratio };
  if (outer > 0 && s.shown.length) {
    s.geometry = g;
    sectors(s, (i, from, to) => {
      if (to <= from) return;
      svgChild(svg, "path", {
        d: arc(g, from, to),
        class: "axylo-slice axylo-arc",
        "data-index": i,
        fill: s.slices[i]?.color ?? color(i),
        "fill-rule": "evenodd",
      });
    });
  } else {
    svgChild(svg, "text", { x, y, "text-anchor": "middle" }).textContent = "No positive values";
  }
  // Put the legend beside the plot when there is room. The Frame-1 summary carries every entry.
  const legendWidth = Math.min(width * 0.44, 180);
  if (width >= 550 && legendCount * textHeight + 8 <= height) {
    const left = width - legendWidth;
    const radius = Math.min(left / 2, y) - 4;
    if (s.geometry) {
      s.geometry = { x: left / 2, y, outer: radius, inner: radius * s.ratio };
      clearSvg(svg);
      sectors(s, (i, from, to) => {
        if (to > from)
          svgChild(svg, "path", {
            d: arc(s.geometry!, from, to),
            class: "axylo-slice axylo-arc",
            "data-index": i,
            fill: s.slices[i]?.color ?? color(i),
            "fill-rule": "evenodd",
          });
      });
    }
    for (let i = 0; i < legendCount; i++) {
      svgChild(svg, "text", {
        x: left + 4,
        y: 15 + i * textHeight,
        class: "axylo-slice-label",
      }).textContent = sliceText(s, sliceOf(s, i));
    }
  } else if (s.geometry) {
    sectors(s, (i, from, to) => {
      if ((to - from) * g.outer < 38) return;
      const angle = (from + to) / 2,
        r = g.inner + (g.outer - g.inner) * 0.68;
      svgChild(svg, "text", {
        x: g.x + Math.sin(angle) * r,
        y: g.y - Math.cos(angle) * r,
        "text-anchor": "middle",
        "dominant-baseline": "middle",
        fill: "white",
        class: "axylo-slice-label",
      }).textContent = sliceOf(s, i).label;
    });
  }
}
export function polarSummary(s: PolarState<PolarOptions>): string {
  const label = s.options.label ?? (s.kind === "pie" ? "Pie chart" : "Donut chart");
  const entries = s.slices.map((_, i) => sliceText(s, sliceOf(s, i)));
  if (s.other) entries.push(sliceText(s, s.other));
  return `${label}: ${s.shown.length ? `${s.shown.length} drawn slices` : "No positive values"}.${entries.length ? " " + entries.join(". ") + "." : ""}`;
}
export function polarRead(
  s: PolarState<PolarOptions>,
  index: number,
): KeyboardReading<DonutSlice> | null {
  if (!Number.isInteger(index) || index < 0 || index >= s.slices.length + (s.other ? 1 : 0))
    return null;
  const point = sliceOf(s, index);
  return { index, point, text: sliceText(s, point) };
}
export function polarNavigate(
  s: PolarState<PolarOptions>,
  index: number,
  key: NavigationKey,
): number {
  const count = s.slices.length + (s.other ? 1 : 0);
  return navigateIndex(count, index, key);
}
export function polarTable(s: PolarState<PolarOptions>, page: number, size: number, format?: NumberText): TablePage {
  return pageOf(["Label", "Value", "Share"], s.slices.length, page, size, (i) =>
    row(s, sliceOf(s, i), format),
  );
}
export function polarLookup(s: PolarState<PolarOptions>): LookupIndex {
  const g = s.geometry;
  if (!g || !s.shown.length) return { hit: noHit };
  const ends = new Float64Array(s.shown.length);
  let at = 0;
  sectors(s, (_i, _from, end) => {
    ends[at++] = end;
  });
  return {
    hit(x, y) {
      const dx = x - g.x,
        dy = y - g.y,
        radius = Math.hypot(dx, dy);
      if (radius < g.inner || radius > g.outer) return null;
      const raw = Math.atan2(dx, -dy);
      const angle = radius === 0 ? 0 : raw < 0 ? raw + TURN : raw;
      let lo = 0,
        hi = ends.length - 1;
      while (lo < hi) {
        const mid = (lo + hi) >>> 1;
        if (ends[mid]! <= angle) lo = mid + 1;
        else hi = mid;
      }
      return { index: s.shown[lo]!, distance: 0 };
    },
  };
}

export const donutDriver: ChartDriver<DonutOptions, PolarState<DonutOptions>, DonutSlice> = {
  kind: "donut",
  prepare(options, sink) {
    const state = preparePolar(options, sink, options.innerRadiusRatio ?? 0.58, "donut");
    return state ? { ok: true, dirty: 31, state } : { ok: false };
  },
  measureAndRender: polarRender,
  summary: polarSummary,
  readPoint: polarRead,
  navigate: polarNavigate,
  table: polarTable,
  createLookup: polarLookup,
};

export type DonutHost = ShellHost<DonutOptions, DonutSlice>;
type DonutFeature = AnyFeature<DonutHost>;

export function donut<const Features extends readonly DonutFeature[]>(
  element: HTMLElement,
  options: DonutOptions,
  extra: Omit<MountOptions<DonutOptions, Features & FeatureIdCheck<Features>>, "options"> & {
    readonly features: Features & FeatureIdCheck<Features>;
  },
): ShellChart<DonutOptions, DonutSlice, CapabilitiesOf<Features>>;
export function donut<const Features extends readonly DonutFeature[] | undefined = undefined>(
  element: HTMLElement,
  options: DonutOptions,
  extra?: Omit<
    MountOptions<DonutOptions, Features & FeatureIdCheck<NonNullable<Features>>>,
    "options"
  >,
): ShellChart<DonutOptions, DonutSlice>;
export function donut(
  element: HTMLElement,
  options: DonutOptions,
  extra?: Omit<MountOptions<DonutOptions, readonly DonutFeature[] | undefined>, "options">,
): ShellChart<DonutOptions, DonutSlice> {
  return mount(element, donutDriver, { ...extra, options });
}
