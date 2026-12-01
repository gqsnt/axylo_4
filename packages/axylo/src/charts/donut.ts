import type {
  FocusCoords,
  KeyboardReading,
  LookupIndex,
  NavigationKey,
  RenderEnv,
  SyncKey,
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
import type { TableDriver } from "../shell/runtime.js";
import type { DiagnosticSink } from "../shell/contracts.js";
import type { NumberText } from "../shell/runtime.js";
import {
  color,
  inRange,
  navigateIndex,
  noHit,
  pageOf,
  report,
  svgChild,
  type BasicOptions,
} from "./basic-core.js";
import {
  TURN,
  angleWithin,
  beginSvg,
  circleGeom,
  finite,
  inkOn,
  numberFormat,
  percentFormat,
  polarFocus,
  polarPoint,
  readOf,
  sectorPath,
  toPolar,
  wrapPrepared,
} from "./polar-core.js";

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
  readonly values: { format(value: number): string };
  readonly percents: { format(value: number): string };
  readonly ratio: number;
  geometry: Geometry | null;
}

const sliceCount = (s: PolarState<PolarOptions>): number => s.slices.length + (s.other ? 1 : 0);

function sliceOf(s: PolarState<PolarOptions>, i: number): DonutSlice {
  if (i === s.slices.length) return s.other!;
  const { label, value } = s.slices[i]!;
  return { index: i, label, value: finite(value) ? value : null, share: s.shares[i]! };
}
function row(s: PolarState<PolarOptions>, p: DonutSlice, format?: NumberText): [string, string, string] {
  const v = p.value;
  return format
    ? [p.label, v === null ? "" : format(v), v === null ? "" : format(p.share)]
    : [p.label, v === null ? "No data" : s.values.format(v), v === null ? "—" : s.percents.format(p.share)];
}
const sliceText = (s: PolarState<PolarOptions>, p: DonutSlice): string => {
  const [label, value, share] = row(s, p);
  return p.value === null ? `${label}: ${value}` : `${label}: ${value} (${share})`;
};

export function preparePolar<O extends PolarOptions>(
  options: O,
  sink: DiagnosticSink,
  ratio: number,
  kind: "donut" | "pie",
): PolarState<O> | null {
  if (!finite(ratio) || ratio < 0 || ratio >= 1) {
    report(sink, { code: "AX150", severity: "warning", field: "innerRadiusRatio" }, __DEV__ ? "The inner radius ratio must be at least zero and below one. The default ratio is used." : "");
    if (options.strict) return null;
    ratio = 0.58;
  }
  const slices = options.data, seen = new Set<string>(), positive: number[] = [];
  let max = 0, bad = 0, first = -1;
  for (let i = 0; i < slices.length; i++) {
    const { label, value } = slices[i]!;
    if (seen.has(label)) return (report(sink, { code: "AX108", severity: "error", field: "label", index: i }, __DEV__ ? "Polar slice labels must be unique." : ""), null);
    seen.add(label);
    if (value === null) continue;
    if (!finite(value)) {
      if (!bad++) first = i;
      continue;
    }
    if (value < 0) return (report(sink, { code: "AX120", severity: "error", field: "value", index: i }, __DEV__ ? "Polar slices cannot have negative values." : ""), null);
    if (value > 0) (max = Math.max(max, value), positive.push(i));
  }
  if (bad) report(sink, { code: "AX103", severity: "warning", field: "value", index: first, count: bad }, __DEV__ ? "Non-finite slices are listed as No data." : "");
  if (positive.length > 8) report(sink, { code: "AX121", severity: "warning", count: positive.length }, __DEV__ ? "Seven largest slices are retained. The remaining positive slices are grouped as Other." : "");
  if (options.strict && (bad || positive.length > 8 || (slices.length > 0 && !max && slices.some((s) => s.value === 0)))) return null;
  const shares = new Float64Array(slices.length);
  let total = 0, correction = 0;
  for (const i of positive) {
    const part = slices[i]!.value! / max - correction, sum = total + part;
    correction = sum - total - part;
    total = sum;
  }
  const rawTotal = total * max;
  for (const i of positive) shares[i] = finite(rawTotal) ? slices[i]!.value! / rawTotal : slices[i]!.value! / max / total;
  let other: DonutSlice | undefined, shown = positive;
  if (positive.length > 8) {
    const retained = new Set([...positive].sort((a, b) => slices[b]!.value! - slices[a]!.value!).slice(0, 7));
    let share = 0, scaled = 0;
    shown = positive.filter((i) => retained.has(i) || ((scaled += slices[i]!.value! / max), (share += shares[i]!), false));
    const summed = scaled * max;
    other = { index: slices.length, label: `Other (${positive.length - 7})`, value: summed, share: finite(rawTotal) ? summed / rawTotal : share };
    shown.push(other.index);
  }
  return {
    options, kind, sink, ratio, slices, shares, other, shown: Uint32Array.from(shown),
    geometry: null, values: numberFormat(options.locale), percents: percentFormat(options.locale),
  };
}

function sectors(s: PolarState<PolarOptions>, visit: (index: number, from: number, to: number) => void): void {
  let from = 0;
  for (let rank = 0, m = s.shown.length; rank < m; rank++) {
    const i = s.shown[rank]!, share = i === s.slices.length ? s.other!.share : s.shares[i]!;
    const to = rank + 1 === m ? TURN : Math.min(TURN, from + share * TURN);
    visit(i, from, to);
    from = to;
  }
}

export function polarRender(s: PolarState<PolarOptions>, { width, height }: RenderEnv, svg: SVGSVGElement, dirty: number): void {
  if (!(dirty & 3) && s.geometry) return;
  s.geometry = null;
  if (!beginSvg(svg, width, height)) return;
  const legendCount = sliceCount(s), x = width / 2, y = height / 2;
  const left = width - Math.min(width * 0.44, 220);
  const side = width >= 550 && legendCount * 16 + 8 <= height;
  const outer = Math.min(x, y) - 4, radius = side ? Math.min(left / 2, y) - 4 : outer;
  const g = { x: side ? left / 2 : x, y, outer: radius, inner: radius * s.ratio };
  if (outer > 0 && s.shown.length) {
    s.geometry = g;
    let drawn = 0;
    sectors(s, (_, from, to) => { if (to > from) drawn++; });
    // Seams in the background colour separate neighbours; a lone full slice has no neighbour, so it stays seamless.
    // Forced colours replace both paint attributes through the stylesheet, so the seam follows Canvas there.
    const seam = drawn > 1
      ? { stroke: "var(--axylo-background, var(--axylo-default-background, #ffffff))", "stroke-width": 1.5, "stroke-linejoin": "round" }
      : null;
    sectors(s, (i, from, to) => {
      if (to > from)
        svgChild(svg, "path", {
          d: sectorPath(g, g.inner, g.outer, from, to), class: "axylo-slice axylo-arc",
          "data-index": i, fill: paintOf(s, i), "fill-rule": "evenodd", ...seam,
        });
    });
  } else svgChild(svg, "text", { x, y, "text-anchor": "middle" }, "No positive values");
  if (side) {
    for (let i = 0; i < legendCount; i++) {
      const y = 15 + i * 16;
      svgChild(svg, "rect", { x: left + 4, y: y - 9, width: 8, height: 8, rx: 2, fill: paintOf(s, i), class: "axylo-swatch" });
      // Past the 8 px swatch and its 16 px offset, with a 6 px right margin, so a long row never clips at the edge.
      svgChild(svg, "text", { x: left + 16, y, "font-size": 12, class: "axylo-slice-label" }, fitRow(sliceText(s, sliceOf(s, i)), width - left - 22));
    }
  } else if (s.geometry && g.outer - g.inner >= 16) {
    // Mid-ring leaves the most room for a horizontal label in a ring; a pie has more width further out.
    const at = g.inner + (g.outer - g.inner) * (g.inner ? 0.5 : 0.65);
    sectors(s, (i, from, to) => {
      const [lx, ly] = polarPoint(g, at, (from + to) / 2);
      const chord = 2 * at * Math.sin(Math.min(to - from, Math.PI) / 2);
      const text = fitSlice(sliceOf(s, i).label, (w) => w <= chord && inRing(g, from, to, lx, ly, w));
      if (!text) return;
      const paint = paintOf(s, i), fallback = inkOn(paint);
      // Resolve live series tokens in CSS so changing the page palette also changes the ink.
      const ink = (!fallback || paint.includes("var(")) && globalThis.CSS?.supports("color", `contrast-color(${paint})`)
        ? `contrast-color(${paint})`
        : fallback;
      svgChild(svg, "text", {
        x: lx, y: ly, "text-anchor": "middle", "dominant-baseline": "middle", "font-size": 12,
        fill: ink ?? "var(--axylo-text, currentColor)", class: ink ? "axylo-slice-label" : "axylo-slice-label axylo-text-halo",
      }, text);
    });
  }
}

// 12 px text at about 7 px per character; a middle ellipsis keeps the value and share at the row's end.
const fitRow = (text: string, pixels: number): string => {
  const n = Math.floor(pixels / 7), head = n >> 1;
  return text.length <= n ? text : n > 1 ? text.slice(0, head) + "\u2026" + text.slice(text.length - n + head + 1) : "\u2026";
};
const paintOf = (s: PolarState<PolarOptions>, i: number): string => s.slices[i]?.color ?? color(i);
// Slice labels are 12 px text: about 7 px per character, 4 px of padding each side, 7 px above and below centre.
const labelWidth = (text: string): number => Array.from(text).length * 7 + 8;
const HALF_HEIGHT = 7;

/** Whether a label box centred on (x, y) stays inside the slice's ring sector, so it never spills onto the page. */
function inRing(g: Geometry, from: number, to: number, x: number, y: number, w: number): boolean {
  for (let dx = -1; dx <= 1; dx++)
    for (let dy = -1; dy <= 1; dy++) {
      const [r, a] = toPolar(g, x + (dx * w) / 2, y + dy * HALF_HEIGHT, 0);
      if (r < g.inner + 1 || r > g.outer - 1 || !angleWithin(a, from, to)) return false;
    }
  return true;
}

/** The label, or its longest ellipsized prefix that fits and is at least 28 px wide; null leaves the slice bare. */
function fitSlice(label: string, fits: (width: number) => boolean): string | null {
  if (fits(labelWidth(label))) return label;
  const chars = Array.from(label);
  for (let k = chars.length - 1; k > 0; k--) {
    const cut = chars.slice(0, k).join("").trimEnd() + "\u2026", w = labelWidth(cut);
    if (w < 28) break;
    if (fits(w)) return cut;
  }
  return null;
}
export function polarSummary(s: PolarState<PolarOptions>): string {
  const label = s.options.label ?? (s.kind === "pie" ? "Pie chart" : "Donut chart");
  const entries = s.slices.map((_, i) => sliceText(s, sliceOf(s, i)));
  if (s.other) entries.push(sliceText(s, s.other));
  return `${label}: ${s.shown.length ? `${s.shown.length} drawn slices` : "No positive values"}.${entries.length ? " " + entries.join(". ") + "." : ""}`;
}
export const polarRead = (s: PolarState<PolarOptions>, index: number): KeyboardReading<DonutSlice> | null =>
  readOf(sliceCount(s), index, s, sliceOf, sliceText);
export const polarNavigate = (s: PolarState<PolarOptions>, index: number, key: NavigationKey): number =>
  navigateIndex(sliceCount(s), index, key);
export const polarTable = (s: PolarState<PolarOptions>, page: number, size: number, format?: NumberText): TablePage =>
  pageOf(["Label", "Value", "Share"], s.slices.length, page, size, (i) => row(s, sliceOf(s, i), format));
export function polarLookup(s: PolarState<PolarOptions>): LookupIndex {
  const g = s.geometry;
  if (!g || !s.shown.length) return { hit: noHit };
  const ends = new Float64Array(s.shown.length);
  let at = 0;
  sectors(s, (_i, _from, end) => { ends[at++] = end; });
  return {
    hit(x, y) {
      const [radius, angle] = toPolar(g, x, y, 0);
      if (radius < g.inner || radius > g.outer) return null;
      let lo = 0, hi = ends.length - 1;
      while (lo < hi) {
        const mid = (lo + hi) >>> 1;
        if (ends[mid]! <= angle) lo = mid + 1;
        else hi = mid;
      }
      return { index: s.shown[lo]!, distance: 0 };
    },
  };
}

export function polarFocusCoords(s: PolarState<PolarOptions>, index: number): FocusCoords | null {
  const g = s.geometry;
  if (!g || !inRange(index, sliceCount(s))) return null;
  let out: FocusCoords | null = null;
  sectors(s, (i, from, to) => {
    if (i === index && to > from) out = polarFocus(g, (g.inner + g.outer) / 2, (from + to) / 2, 6);
  });
  return out;
}
export function polarHoverPath(s: PolarState<PolarOptions>, index: number): string | null {
  const g = s.geometry;
  if (!g) return null;
  let path: string | null = null;
  sectors(s, (i, from, to) => {
    if (i === index && to > from) path = sectorPath(g, g.inner, g.outer, from, to);
  });
  return path;
}
export const polarKeyOf = (s: PolarState<PolarOptions>, index: number): SyncKey | null =>
  inRange(index, sliceCount(s)) ? (index === s.slices.length ? "Other" : s.slices[index]!.label) : null;
export const polarResolveKey = (s: PolarState<PolarOptions>, key: SyncKey): number => {
  if (typeof key !== "string") return -1;
  const i = s.slices.findIndex((x) => x.label === key);
  return i >= 0 ? i : s.other && (key === "Other" || key === s.other.label) ? s.slices.length : -1;
};

export const donutDriver: TableDriver<DonutOptions, PolarState<DonutOptions>, DonutSlice> = {
  cssTheme: true,
  kind: "donut",
  defaultLookupMode: "nearest",
  prepare: (options, sink) => wrapPrepared(preparePolar(options, sink, options.innerRadiusRatio ?? 0.58, "donut")),
  measureAndRender: polarRender,
  summary: polarSummary,
  readPoint: polarRead,
  navigate: polarNavigate,
  table: polarTable,
  createLookup: polarLookup,
  geometry: circleGeom,
  focusCoords: polarFocusCoords,
  hoverPath: polarHoverPath,
  keyOf: polarKeyOf,
  resolveKey: polarResolveKey,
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
