import { labelRows } from "./labels.js";
import { adoptRootCursor } from "./cursor.js";
import type {
  AnyFeature,
  CapabilitiesOf,
  DiagnosticSink,
  FeatureIdCheck,
  KeyboardReading,
  LookupIndex,
  MountOptions,
  NavigationKey,
  PlotRect,
  RenderEnv,
  ShellChart,
  ShellHost,
  TablePage,
} from "../shell/contracts.js";
import { mountCssChart as mount } from "./basic-core.js";
import type { NumberText, TableDriver } from "../shell/runtime.js";
import { fastNumberFormatter, fastPercentFormatter } from "../format/fast.js";
import {
  color,
  explainPreset,
  inRange,
  navigateIndex,
  pageOf,
  type BasicOptions,
} from "./basic-core.js";
import { BG_INK, INK, inkOn, cursorPass, open, put } from "./polar-core.js";

export interface FunnelStage {
  readonly name: string;
  readonly value: number;
  readonly color?: string;
}
export interface FunnelOptions extends BasicOptions {
  readonly stages?: readonly FunnelStage[];
  readonly categories?: readonly string[];
  readonly values?: ArrayLike<number>;
  readonly mode?: "funnel" | "pyramid";
  readonly sort?: "none" | "descending" | "ascending";
  /** Funnel only: bottom edge of the last stage as a fraction of the plot width; defaults to a taper. */
  readonly neckWidth?: number;
  /** Stage label placement. Defaults to "side". */
  readonly labelMode?: "side" | "inside" | "none";
  readonly locale?: string;
}
export interface FunnelPoint {
  readonly index: number;
  readonly name: string;
  readonly value: number;
  /** Fraction of the first (top) stage; null when the top stage is zero. */
  readonly share: number | null;
  /** Fraction of the previous stage; 1 for the first stage, null after a zero stage. */
  readonly conversion: number | null;
}
export interface FunnelState {
  readonly options: FunnelOptions;
  readonly stages: readonly FunnelStage[];
  readonly pyramid: boolean;
  readonly values: { format(value: number): string };
  readonly percents: { format(value: number): string };
  /** Per stage: centre x, top y, bottom y, top half-width, bottom half-width. */
  geometry: Float64Array | null;
  plot: PlotRect | null;
}

const validNeck = (value: unknown): value is number =>
  typeof value === "number" && value >= 0 && value <= 1;

export function prepareFunnel(options: FunnelOptions, sink: DiagnosticSink): FunnelState | null {
  const stages: FunnelStage[] = options.stages
    ? [...options.stages]
    : (options.categories ?? []).map((name, i) => ({ name, value: options.values?.[i] ?? NaN }));
  for (let i = 0; i < stages.length; i++) {
    const v = stages[i]!.value;
    const invalid = !Number.isFinite(v);
    if (invalid || v < 0) {
      sink.report({
        code: invalid ? "AX103" : "AX120",
        severity: "error",
        field: "value",
        index: i,
        ...(__DEV__
          ? {
              message: invalid
                ? "Funnel stage values must be finite numbers."
                : "Funnel stage values cannot be negative.",
            }
          : null),
      });
      return null;
    }
  }
  const neck = options.neckWidth;
  if (neck !== undefined && !validNeck(neck)) {
    sink.report({
      code: "AX150",
      severity: "warning",
      field: "neckWidth",
      ...(__DEV__
        ? {
            message:
              "The neck width must be between zero and one; the last stage is drawn straight.",
          }
        : null),
    });
    if (options.strict) return null;
  }
  if (options.sort === "descending") stages.sort((a, b) => b.value - a.value);
  else if (options.sort === "ascending") stages.sort((a, b) => a.value - b.value);
  const { locale } = options;
  return {
    options,
    stages,
    pyramid: options.mode === "pyramid",
    values: fastNumberFormatter(locale),
    percents: fastPercentFormatter(locale),
    geometry: null,
    plot: null,
  };
}

export function funnelShape(
  s: FunnelState,
  W: number,
  H: number,
  visit: (i: number, top: number, bottom: number, wTop: number, wBottom: number) => void,
): void {
  const { stages, pyramid } = s,
    n = stages.length,
    neck = s.options.neckWidth;
  let scale = 0;
  for (const { value } of stages) scale = pyramid ? scale + value : Math.max(scale, value);
  // The product overflows for a value within a factor of the plot size of Number.MAX_VALUE, and Infinity in
  // a polygon blanks the whole funnel; the ratio taken first cannot overflow.
  const scaled = (span: number, value: number): number =>
    scale > 0 ? (span * value < Infinity ? (span * value) / scale : span * (value / scale)) : 0;
  let at = 0,
    top = 0,
    wTop = pyramid ? 0 : scaled(W, stages[0]?.value ?? 0);
  for (let end = 1; end <= n; end++) {
    if (pyramid) at += stages[end - 1]!.value;
    const bottom = pyramid ? scaled(H, at) : (H * end) / n;
    let wBottom = scaled(W, pyramid ? at : (stages[end]?.value ?? 0));
    if (!pyramid && end === n && stages[end - 1]!.value > 0) {
      wBottom =
        neck === undefined
          ? Math.min(wTop, Math.max(W * 0.08, wTop * 0.55))
          : validNeck(neck)
            ? neck * W
            : wTop;
    }
    visit(end - 1, top, bottom, wTop, wBottom);
    top = bottom;
    wTop = wBottom;
  }
}

const ratio = (value: number, base: number): number | null => (base > 0 ? value / base : null);

function pointOf(s: FunnelState, index: number): FunnelPoint {
  const { name, value } = s.stages[index]!;
  return {
    index,
    name,
    value,
    share: ratio(value, s.stages[0]!.value),
    conversion: index ? ratio(value, s.stages[index - 1]!.value) : 1,
  };
}
const pct = (s: FunnelState, v: number | null): string => (v === null ? "—" : s.percents.format(v));
const text = (s: FunnelState, p: FunnelPoint): string =>
  `${p.name}: ${s.values.format(p.value)} (${pct(s, p.share)} of top${p.index ? `, ${pct(s, p.conversion)} from previous` : ""})`;

// Estimate the width of 12 px text without a layout read.
const CHAR_WIDTH = 6.8;
function gutterText(label: string, max: number): string {
  if (label.length <= max) return label;
  let count = 0,
    cut = 0;
  for (const char of label) {
    if (!(++count <= max)) return max >= 4 ? label.slice(0, cut).trimEnd() + "…" : "";
    if (count <= max - 1) cut += char.length;
  }
  return label;
}

export function funnelRender(s: FunnelState, env: RenderEnv, svg: SVGSVGElement, dirty: number): void {
  cursorPass(funnelDraw, s, env, svg, dirty);
}

function funnelDraw(
  s: FunnelState,
  { width, height }: RenderEnv,
  svg: SVGSVGElement,
  dirty: number,
): void {
  if (!(dirty & 3) && s.geometry) return;
  s.geometry = s.plot = null;
  if (!open(svg, width, height) || !s.stages.length) return;
  const { stages } = s,
    { labelMode = "side" } = s.options,
    side = labelMode === "side",
    H = height - 16;
  if (H <= 0 || width <= (side ? 8 + 60 : 24)) return;
  const topValue = stages[0]!.value;
  let labelCol = 92;
  const labels =
    labelMode === "none"
      ? null
      : stages.map(({ name, value }) => {
          // A stage with no name (a SQL NULL group is JSON null) is labelled by its value, not by the word "null".
          const label = `${name ? name + " · " : ""}${s.values.format(value)}${topValue > 0 ? ` (${s.percents.format(value / topValue)})` : ""}`;
          labelCol = Math.max(labelCol, label.length * CHAR_WIDTH + 16);
          return label;
        });
  labelCol = Math.min(width * 0.36, labelCol);
  const available = Math.min(width - (side ? labelCol + 28 : 24), height * 1.5);
  const W = side ? Math.max(60, available) : available;
  const left = side ? Math.max(8, (width - (W + 16 + labelCol)) / 2) : (width - W) / 2;
  const cx = left + W / 2,
    labelX = left + W + 18;
  const sideLimit = (width - labelX - left) / CHAR_WIDTH;
  const geometry = new Float64Array(stages.length * 5),
    draws: ((place?: (y: number) => number) => void)[] = [];
  funnelShape(s, W, H, (i, top, bottom, wTop, wBottom) => {
    const a = 8 + top,
      b = 8 + bottom,
      ht = wTop / 2,
      hb = wBottom / 2;
    if (!(b > a && (ht > 0 || hb > 0))) return;
    s.plot ??= { left, top: 8, width: W, height: H };
    const offset = i * 5;
    geometry[offset] = cx;
    geometry[offset + 1] = a;
    geometry[offset + 2] = b;
    geometry[offset + 3] = ht;
    geometry[offset + 4] = hb;
    const stage = stages[i]!,
      fill = stage.color ?? color(i);
    put("polygon", {
      points: `${cx - ht},${a} ${cx + ht},${a} ${cx + hb},${b} ${cx - hb},${b}`,
      class: "axylo-slice",
      "data-index": i,
      "data-series": i,
      fill,
      stroke: BG_INK,
      "stroke-width": 1.5,
      "stroke-linejoin": "round",
    });
    if (!labels) return;
    const y = (a + b) / 2;
    draws.push((place) => {
      const at = place ? place(y) : y;
      const limit = side ? sideLimit : (Math.min(wTop, wBottom) - 12) / CHAR_WIDTH;
      let label = labels[i]!;
      if (label.length > limit) {
        label = label.replace(/ \([^)]*\)$/, "");
        if (label.length > limit) label = gutterText(stage.name ?? "", limit);
      }
      if (!label) return;
      if (side) {
        const x = cx + (ht + hb) / 2 + 2;
        put("line", {
          class: "axylo-funnel-leader",
          "data-series": i,
          x1: x,
          y1: y,
          x2: labelX - 5,
          y2: at,
          stroke: fill,
          "stroke-opacity": 0.7,
          "stroke-width": 1.25,
        });
        put("circle", { cx: x, cy: y, r: 2, fill, "data-series": i });
      }
      const liveInk = side ? "" : `contrast-color(${fill})`;
      const ink = side ? null : globalThis.CSS?.supports("color", liveInk) ? liveInk : inkOn(fill);
      put(
        "text",
        {
          x: side ? labelX : cx,
          y: at,
          "dominant-baseline": "middle",
          "font-size": 12,
          "data-series": i,
          class: side || ink ? "axylo-slice-label" : "axylo-slice-label axylo-text-halo",
          ...(side ? null : { "text-anchor": "middle", fill: ink ?? INK }),
        },
        label,
      );
    });
  });
  // Decimate the painted stages before placing labels. All polygons stay below the label layer.
  const step = side ? Math.max(1, Math.ceil(draws.length / Math.floor(H / 14 + 1))) : 1;
  const place = side ? labelRows(Math.ceil(draws.length / step), 14, 8, 8 + H) : undefined;
  for (let j = 0; j < draws.length; j += step) draws[j]!(place);
  s.geometry = geometry;
}

export function funnelSummary(s: FunnelState): string {
  const label = s.options.label ?? (s.pyramid ? "Pyramid chart" : "Funnel chart"),
    n = s.stages.length;
  if (!n) return `${label}: no stages.`;
  const first = s.stages[0]!,
    last = s.stages[n - 1]!;
  return `${label}: ${n} stages. ${first.name} to ${last.name}: overall conversion ${pct(s, ratio(last.value, first.value))}. ${s.stages.map((_, i) => text(s, pointOf(s, i))).join(". ")}.`;
}
export function funnelRead(s: FunnelState, index: number): KeyboardReading<FunnelPoint> | null {
  if (!inRange(index, s.stages.length)) return null;
  const point = pointOf(s, index);
  return { index, point, text: text(s, point) };
}
export const funnelNavigate = (s: FunnelState, index: number, key: NavigationKey): number =>
  navigateIndex(s.stages.length, index, key);
export function funnelTable(
  s: FunnelState,
  page: number,
  size: number,
  format?: NumberText,
): TablePage {
  const percent = (v: number | null): string =>
    format ? (v === null ? "" : format(v * 100)) : pct(s, v);
  return pageOf(["Stage", "Value", "Share %", "Conversion %"], s.stages.length, page, size, (i) => {
    const { name, value, share, conversion } = pointOf(s, i);
    return [
      name,
      format ? format(value) : s.values.format(value),
      percent(share),
      percent(conversion),
    ];
  });
}
export function funnelLookup(s: FunnelState): LookupIndex {
  const g = s.geometry;
  return {
    hit(x, y) {
      for (let o = 0; g && o < g.length; o += 5) {
        const a = g[o + 1]!,
          b = g[o + 2]!,
          ht = g[o + 3]!;
        // A missing band has a === b; its interpolated width is NaN.
        if (
          y >= a &&
          y <= b &&
          Math.abs(x - g[o]!) <= ht + ((g[o + 4]! - ht) * (y - a)) / (b - a) + 0.5
        )
          return { index: o / 5, distance: 0 };
      }
      return null;
    },
  };
}

export const funnelDriver: TableDriver<FunnelOptions, FunnelState, FunnelPoint> = {
  cssTheme: true,
  adoptSvg: adoptRootCursor,
  kind: "funnel",
  defaultLookupMode: "nearest",
  prepare(options, sink) {
    const state = prepareFunnel(options, sink);
    return state ? { ok: true, dirty: 31, state } : { ok: false };
  },
  measureAndRender: funnelRender,
  summary: funnelSummary,
  readPoint: funnelRead,
  seriesIndex: (_, index) => index,
  navigate: funnelNavigate,
  table: funnelTable,
  createLookup: funnelLookup,
  geometry: ({ plot }) => plot && { plot },
  focusCoords(s, index) {
    const g = s.geometry;
    if (!g || !inRange(index, s.stages.length)) return null;
    const o = index * 5,
      a = g[o + 1]!,
      b = g[o + 2]!;
    return b > a ? { x: g[o]!, y: a + (b - a) / 2, r: 5 } : null;
  },
  keyOf: (s, index) => (inRange(index, s.stages.length) ? s.stages[index]!.name : null),
  resolveKey: (s, key) =>
    typeof key === "string" ? s.stages.findIndex((st) => st.name === key) : -1,
};

export type FunnelHost = ShellHost<FunnelOptions, FunnelPoint>;
type FunnelFeature = AnyFeature<FunnelHost>;

export function funnel<const Features extends readonly FunnelFeature[]>(
  element: HTMLElement,
  options: FunnelOptions,
  extra: Omit<MountOptions<FunnelOptions, Features & FeatureIdCheck<Features>>, "options"> & {
    readonly features: Features & FeatureIdCheck<Features>;
  },
): ShellChart<FunnelOptions, FunnelPoint, CapabilitiesOf<Features>>;
export function funnel<const Features extends readonly FunnelFeature[] | undefined = undefined>(
  element: HTMLElement,
  options: FunnelOptions,
  extra?: Omit<
    MountOptions<FunnelOptions, Features & FeatureIdCheck<NonNullable<Features>>>,
    "options"
  >,
): ShellChart<FunnelOptions, FunnelPoint>;
export function funnel(
  element: HTMLElement,
  options: FunnelOptions,
  extra?: Omit<MountOptions<FunnelOptions, readonly FunnelFeature[] | undefined>, "options">,
): ShellChart<FunnelOptions, FunnelPoint> {
  return mount(element, funnelDriver, { ...extra, options });
}

export function pyramid<const Features extends readonly FunnelFeature[]>(
  element: HTMLElement,
  options: FunnelOptions,
  extra: Omit<MountOptions<FunnelOptions, Features & FeatureIdCheck<Features>>, "options"> & {
    readonly features: Features & FeatureIdCheck<Features>;
  },
): ShellChart<FunnelOptions, FunnelPoint, CapabilitiesOf<Features>>;
export function pyramid<const Features extends readonly FunnelFeature[] | undefined = undefined>(
  element: HTMLElement,
  options: FunnelOptions,
  extra?: Omit<
    MountOptions<FunnelOptions, Features & FeatureIdCheck<NonNullable<Features>>>,
    "options"
  >,
): ShellChart<FunnelOptions, FunnelPoint>;
export function pyramid(
  element: HTMLElement,
  options: FunnelOptions,
  extra?: Omit<MountOptions<FunnelOptions, readonly FunnelFeature[] | undefined>, "options">,
): ShellChart<FunnelOptions, FunnelPoint> {
  const chart = mount(element, funnelDriver, { ...extra, options: { ...options, mode: "pyramid" } });
  if (__DEV__) explainPreset(chart, "pyramid", { mode: "pyramid" });
  return chart;
}
