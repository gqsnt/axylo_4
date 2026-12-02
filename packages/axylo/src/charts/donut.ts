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
import type { DiagnosticSink } from "../shell/contracts.js";
import { DIRTY_DATA, DIRTY_SIZE, updateSvg, type NumberText, type TableDriver } from "../shell/runtime.js";
import {
  color,
  inRange,
  navigateIndex,
  noHit,
  pageOf,
  report,
  type BasicOptions,
} from "./basic-core.js";
import {
  TURN,
  angleWithin,
  circleGeom,
  finite,
  inkOn,
  numberFormat,
  MUTED_INK,
  percentFormat,
  polarFocus,
  polarPoint,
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
  /** `"auto"` (default) labels slices that fit when there is no mounted legend. `"inside"` always tries to label them. */
  readonly labels?: "auto" | "inside" | "callout" | "side" | "none";
}
export interface DonutOptions extends PolarOptions {
  readonly innerRadiusRatio?: number;
  /** Text in the donut hole, drawn only when the hole is at least 32 px in radius. */
  readonly centerLabel?: string | { readonly value: string; readonly subtitle?: string };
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
  // Pie opts in through the shared renderer. Register on use so bare imports remain tree-shakeable.
  (polarRender as typeof polarRender & { preservesOverlay?: true }).preservesOverlay = true;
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

// Each series gets slots for its slice, label, swatch and leader. Other's slots stay fixed as its public index moves.
const sliceKey = (s: PolarState<PolarOptions>, index: number): number =>
  index === s.slices.length ? -4 : index * 4;

type Paint = (
  key: number,
  tag: string,
  attrs: Record<string, string | number | null>,
  text?: string,
) => void;
let frames: WeakMap<SVGSVGElement, Map<number, SVGElement>> | undefined;

export function polarRender(
  s: PolarState<PolarOptions>,
  env: RenderEnv,
  svg: SVGSVGElement,
  dirty: number,
): void {
  if (!(dirty & (DIRTY_DATA | DIRTY_SIZE)) && s.geometry) return;
  s.geometry = null;
  const { width, height } = env;
  const cache = (frames ??= new WeakMap());
  const previous = cache.get(svg);
  if (!(width > 0 && height > 0 && Number.isFinite(width + height))) {
    previous?.forEach((node) => node.remove());
    cache.delete(svg);
    return;
  }
  const nodes = new Map<number, SVGElement>();
  const paint: Paint = (key, tag, attrs, text) => {
    const node =
      previous?.get(key) ?? svg.ownerDocument.createElementNS("http://www.w3.org/2000/svg", tag);
    nodes.set(key, node);
    updateSvg(node, attrs, text);
  };
  const viewBox = `0 0 ${width} ${height}`;
  if (svg.getAttribute("viewBox") !== viewBox) svg.setAttribute("viewBox", viewBox);
  const n = sliceCount(s),
    x = width / 2,
    y = height / 2;
  let mode = s.options.labels ?? "auto";
  // The shell mounts the legend beside the stage before the first render.
  const legend =
    mode === "auto"
      ? svg.parentNode?.parentNode?.querySelector?.<HTMLElement>(":scope > .axylo-legend")
      : null;
  const legendHidden = legend?.hidden;
  if (legendHidden === false) mode = "none";
  if (mode === "callout" && width >= 320) {
    let left = 0,
      right = 0;
    sectors(s, (_, from, to) => {
      if (to > from) (from + to) / 2 > Math.PI ? left++ : right++;
    });
    if (Math.max(left, right) * 15 > height - 16) mode = "inside";
  }
  // A side list or callouts need room; without it the chart falls back to the centred inside layout.
  const side = mode == "side" && width >= 320 && n * 18 <= height,
    callout = mode == "callout" && width >= 320;
  const list = Math.min(width * 0.4, 200);
  // Circle and side list are centred together as one group, with a 16 px gutter between them.
  const radius = callout
    ? Math.min(width * 0.28, height * 0.42)
    : Math.max(12, Math.min(side ? (width - list - 16) / 2 : x, y) - 12);
  const cx = side ? (width - list - 16) / 2 : x;
  const g = { x: cx, y, outer: radius, inner: radius * s.ratio };
  if (radius > 0 && s.shown.length) {
    s.geometry = g;
    let drawn = 0;
    sectors(s, (_, from, to) => {
      if (to > from) drawn++;
    });
    // Seams in the background colour separate neighbours; a lone full slice has no neighbour, so it stays seamless.
    // Forced colours replace both paint attributes through the stylesheet, so the seam follows Canvas there.
    const seam = drawn > 1;
    sectors(s, (i, from, to) => {
      // data-series lets legend() toggle and emphasise a slice like any other series mark.
      if (to > from)
        paint(sliceKey(s, i), "path", {
          d: sectorPath(g, g.inner, g.outer, from, to),
          class: "axylo-slice axylo-arc",
          "data-index": i,
          "data-series": i,
          fill: paintOf(s, i),
          "fill-rule": "evenodd",
          stroke: seam ? "var(--axylo-background, var(--axylo-default-background, #ffffff))" : null,
          "stroke-width": seam ? 1.5 : null,
          "stroke-linejoin": seam ? "round" : null,
        });
    });
  } else paint(-5, "text", { x, y, "text-anchor": "middle" }, n ? "No positive values" : "No data");
  if (side) {
    const left = cx + radius + 16;
    for (let i = 0, ry = y + 9 - n * 9; i < n; i++, ry += 18) {
      const key = sliceKey(s, i);
      paint(key + 2, "rect", {
        x: left,
        y: ry - 4,
        width: 8,
        height: 8,
        rx: 2,
        fill: paintOf(s, i),
        class: "axylo-swatch",
        "data-series": i,
      });
      // Past the 8 px swatch and an 8 px gap, with a 6 px right margin, so a long row never clips at the edge.
      paint(
        key + 1,
        "text",
        {
          x: left + 16,
          y: ry,
          "text-anchor": null,
          fill: null,
          "dominant-baseline": "central",
          "font-size": 12,
          class: "axylo-slice-label",
          "data-series": i,
        },
        fitRow(sliceText(s, sliceOf(s, i)), width - left - 22),
      );
    }
  } else if (callout && s.geometry) calloutLabels(s, g, width, height, paint);
  else if (mode != "none" && s.geometry && g.outer - g.inner >= 16) {
    // Mid-ring leaves the most room for a horizontal label in a ring; a pie has more width further out.
    const at = g.inner + (g.outer - g.inner) * (g.inner ? 0.5 : 0.65);
    sectors(s, (i, from, to) => {
      const [lx, ly] = polarPoint(g, at, (from + to) / 2);
      const chord = 2 * at * Math.sin(Math.min(to - from, Math.PI) / 2);
      const label = i === s.slices.length ? s.other!.label : s.slices[i]!.label;
      const text = fitSlice(label, (w) => w <= chord && inRing(g, from, to, lx, ly, w));
      if (!text) return;
      const color = paintOf(s, i),
        fallback = inkOn(color);
      // Resolve live series tokens in CSS so changing the page palette also changes the ink.
      const ink =
        (!fallback || color.includes("var(")) &&
        globalThis.CSS?.supports("color", `contrast-color(${color})`)
          ? `contrast-color(${color})`
          : fallback;
      paint(
        sliceKey(s, i) + 1,
        "text",
        {
          x: lx,
          y: ly,
          "text-anchor": "middle",
          "dominant-baseline": "middle",
          "font-size": 12,
          "data-series": i,
          fill: ink ?? "var(--axylo-text, currentColor)",
          class: ink ? "axylo-slice-label" : "axylo-slice-label axylo-text-halo",
        },
        text,
      );
    });
  }
  // Not an axylo-slice-label, so the entrance animation keeps its slice-label timing to the slice names.
  const centre = (s.options as DonutOptions).centerLabel;
  if (centre && s.geometry && g.inner >= 32) {
    const { value, subtitle } =
      typeof centre == "string" ? { value: centre, subtitle: "" } : centre;
    // Sized to the hole and to its width at about 0.6 em per character, so the value never touches the ring.
    paint(
      -6,
      "text",
      {
        x: cx,
        y: subtitle ? y - 6 : y,
        "text-anchor": "middle",
        "dominant-baseline": "central",
        "font-size": Math.round(
          Math.max(12, Math.min(g.inner * 0.42, (g.inner * 2.6) / value.length)),
        ),
        "font-weight": 700,
        "font-variant-numeric": "tabular-nums",
        class: "axylo-value",
      },
      value,
    );
    if (subtitle)
      paint(
        -7,
        "text",
        {
          x: cx,
          y: y + 12,
          "text-anchor": "middle",
          "dominant-baseline": "hanging",
          "font-size": 11,
          fill: MUTED_INK,
          class: "axylo-tick",
        },
        fitRow(subtitle, g.inner * 1.6),
      );
  }
  previous?.forEach((node, key) => {
    if (!nodes.has(key)) node.remove();
  });
  // The cache owns only polar marks. Insert new marks before the shell's trailing overlay.
  let slot = 0;
  for (const node of nodes.values()) {
    const before = svg.children[slot++];
    if (node !== before) svg.insertBefore(node, before ?? null);
  }
  cache.set(svg, nodes);
  // Legend items are refreshed by the shell's render event, after the driver has drawn. Auto labels
  // must follow a visibility change from that refresh without waiting for a later resize.
  if (legend && s.geometry && dirty & DIRTY_DATA) {
    queueMicrotask(() => {
      if (
        cache.get(svg) === nodes &&
        legend.hidden !== legendHidden &&
        svg.parentNode?.parentNode === legend.parentNode
      )
        polarRender(s, env, svg, DIRTY_SIZE);
    });
  }
}

/** Elbow leaders to `name · share` text beside the circle, relaxed per side so rows sit at least 15 px apart. */
function calloutLabels(
  s: PolarState<PolarOptions>,
  g: Geometry,
  width: number,
  height: number,
  paint: Paint,
): void {
  // Each row: slice index, side (1 right, -1 left), leader start x and y, elbow x, relaxed y.
  const rows: number[][] = [];
  sectors(s, (i, from, to) => {
    const a = (from + to) / 2,
      [x0, y0] = polarPoint(g, g.outer + 3, a),
      [x1, y1] = polarPoint(g, g.outer + 14, a);
    if (to > from) rows.push([i, a > Math.PI ? -1 : 1, x0, y0, x1, y1]);
  });
  rows.sort((p, q) => p[1]! - q[1]! || p[5]! - q[5]!);
  // Push each row down past the previous one on its side, then back up from the bottom edge, never above the top.
  for (let k = 0; k < rows.length; k++) {
    const r = rows[k]!,
      prev = rows[k - 1];
    r[5] = Math.max(r[5]!, prev && prev[1] === r[1] ? prev[5]! + 15 : 8);
  }
  for (let k = rows.length; k--;) {
    const r = rows[k]!,
      next = rows[k + 1];
    r[5] = Math.max(8, Math.min(r[5]!, next && next[1] === r[1] ? next[5]! - 15 : height - 8));
  }
  for (const [i, side, x0, y0, x1, y] of rows as [
    number,
    number,
    number,
    number,
    number,
    number,
  ][]) {
    const x2 = x1 + side * 10,
      tx = x2 + side * 3,
      p = sliceOf(s, i),
      share = ` · ${s.percents.format(p.share)}`;
    const key = sliceKey(s, i);
    paint(key + 3, "path", {
      d: `M${x0},${y0}L${x1},${y}L${x2},${y}`,
      fill: "none",
      stroke: MUTED_INK,
      class: "axylo-leader",
      "data-series": i,
    });
    // The name gives way first, so the share always stays readable at the end of the row.
    paint(
      key + 1,
      "text",
      {
        x: tx,
        y,
        "text-anchor": side > 0 ? "start" : "end",
        fill: null,
        "dominant-baseline": "central",
        "font-size": 12,
        class: "axylo-slice-label",
        "data-series": i,
      },
      fitRow(p.label, Math.max(7, (side > 0 ? width - tx : tx) - 4 - share.length * 7)) + share,
    );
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
  const count = s.shown.length
    ? `${s.shown.length} drawn slices`
    : entries.length ? "No positive values" : "No data";
  return `${label}: ${count}.${entries.length ? " " + entries.join(". ") + "." : ""}`;
}
export const polarRead = (
  s: PolarState<PolarOptions>,
  index: number,
): KeyboardReading<DonutSlice> | null => {
  if (!inRange(index, sliceCount(s))) return null;
  const slice = sliceOf(s, index);
  // Pie uses the inspection fallback for visibility. Keep its series key off the enumerable reading fields.
  const point =
    s.kind === "pie" ? Object.defineProperty({ ...slice }, "seriesIndex", { value: index }) : slice;
  return { index, point, text: sliceText(s, point) };
};
export const polarNavigate = (
  s: PolarState<PolarOptions>,
  index: number,
  key: NavigationKey,
): number =>
  s.other
    ? (s.shown[navigateIndex(s.shown.length, s.shown.indexOf(index), key)] ?? -1)
    : navigateIndex(s.slices.length, index, key);
export const polarTable = (
  s: PolarState<PolarOptions>,
  page: number,
  size: number,
  format?: NumberText,
): TablePage =>
  pageOf(["Label", "Value", "Share"], s.slices.length, page, size, (i) =>
    row(s, sliceOf(s, i), format),
  );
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
  preservesOverlay: true,
  kind: "donut",
  defaultLookupMode: "nearest",
  prepare: (options, sink) => wrapPrepared(preparePolar(options, sink, options.innerRadiusRatio ?? 0.58, "donut")),
  measureAndRender: polarRender,
  summary: polarSummary,
  readPoint: polarRead,
  seriesIndex: (_, index) => index,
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
