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
import { mount } from "../shell/index.js";
import type { NumberText, TableDriver } from "../shell/runtime.js";
import { color, inRange, navigateIndex, noHit, pageOf, report, svgChild, type BasicOptions } from "./basic-core.js";
import { BG_INK, beginSvg, dotFocus, finite, numberFormat, percentFormat, plotOf, readOf, wrapPrepared } from "./polar-core.js";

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
  /** Funnel only: bottom edge of the last stage as a fraction of the plot width; default keeps it straight. */
  readonly neckWidth?: number;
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

export function prepareFunnel(options: FunnelOptions, sink: DiagnosticSink): FunnelState | null {
  const stages: FunnelStage[] = options.stages
    ? [...options.stages]
    : (options.categories ?? []).map((name, i) => ({ name, value: options.values?.[i] ?? NaN }));
  for (let i = 0; i < stages.length; i++) {
    const v = stages[i]!.value;
    if (!finite(v)) return (report(sink, { code: "AX103", severity: "error", field: "value", index: i }, __DEV__ ? "Funnel stage values must be finite numbers." : ""), null);
    if (v < 0) return (report(sink, { code: "AX120", severity: "error", field: "value", index: i }, __DEV__ ? "Funnel stage values cannot be negative." : ""), null);
  }
  const neck = options.neckWidth;
  if (neck !== undefined && !(finite(neck) && neck >= 0 && neck <= 1)) {
    report(sink, { code: "AX150", severity: "warning", field: "neckWidth" }, __DEV__ ? "The neck width must be between zero and one; the last stage is drawn straight." : "");
    if (options.strict) return null;
  }
  if (options.sort === "descending") stages.sort((a, b) => b.value - a.value);
  else if (options.sort === "ascending") stages.sort((a, b) => a.value - b.value);
  return { options, stages, pyramid: options.mode === "pyramid", values: numberFormat(options.locale), percents: percentFormat(options.locale), geometry: null, plot: null };
}

export function funnelShape(s: FunnelState, W: number, H: number, visit: (i: number, top: number, bottom: number, wTop: number, wBottom: number) => void): void {
  const n = s.stages.length;
  if (!n) return;
  if (s.pyramid) {
    let total = 0, at = 0;
    for (const st of s.stages) total += st.value;
    const sc = (k: number, v: number): number => (total > 0 ? (k * v) / total : 0);
    for (let i = 0; i < n; i++) {
      const next = at + s.stages[i]!.value;
      visit(i, sc(H, at), sc(H, next), sc(W, at), sc(W, next));
      at = next;
    }
    return;
  }
  let max = 0;
  for (const st of s.stages) max = Math.max(max, st.value);
  const width = (v: number): number => (max > 0 ? (W * v) / max : 0), neck = s.options.neckWidth;
  for (let i = 0; i < n; i++) {
    const v = s.stages[i]!.value, top = width(v);
    visit(i, (H * i) / n, (H * (i + 1)) / n, top, i + 1 < n ? width(s.stages[i + 1]!.value) : v > 0 && finite(neck) && neck >= 0 && neck <= 1 ? neck * W : top);
  }
}

function pointOf(s: FunnelState, index: number): FunnelPoint {
  const st = s.stages[index]!, top = s.stages[0]!.value, prev = index ? s.stages[index - 1]!.value : st.value;
  return { index, name: st.name, value: st.value, share: top > 0 ? st.value / top : null, conversion: index ? (prev > 0 ? st.value / prev : null) : 1 };
}
const pct = (s: FunnelState, v: number | null): string => (v === null ? "—" : s.percents.format(v));
const text = (s: FunnelState, p: FunnelPoint): string =>
  `${p.name}: ${s.values.format(p.value)} (${pct(s, p.share)} of top${p.index ? `, ${pct(s, p.conversion)} from previous` : ""})`;

/**
 * The stage label cut with an ellipsis to the right gutter, so it never runs past the viewBox (the full text
 * stays in the tooltip and table); null when not even 28 px fit. 12 px text is about 7 px per character.
 */
function gutterText(label: string, room: number): string | null {
  const chars = Array.from(label), max = Math.floor(room / 7);
  if (chars.length <= max) return label;
  return max >= 4 ? chars.slice(0, max - 1).join("").trimEnd() + "\u2026" : null;
}

export function funnelRender(s: FunnelState, { width, height }: RenderEnv, svg: SVGSVGElement, dirty: number): void {
  if (!(dirty & 3) && s.geometry) return;
  s.geometry = s.plot = null;
  if (!beginSvg(svg, width, height) || !s.stages.length) return;
  const W = width * 0.6, H = height - 16, cx = W / 2 + 8, y0 = 8;
  if (!(W > 0 && H > 0)) return;
  const geometry = new Float64Array(s.stages.length * 5);
  let drawn = 0;
  funnelShape(s, W, H, (i, top, bottom, wTop, wBottom) => {
    const a = y0 + top, b = y0 + bottom, ht = wTop / 2, hb = wBottom / 2;
    if (b > a && (ht > 0 || hb > 0)) {
      drawn = 1;
      geometry.set([cx, a, b, ht, hb], i * 5);
      svgChild(svg, "polygon", {
        points: `${cx - ht},${a} ${cx + ht},${a} ${cx + hb},${b} ${cx - hb},${b}`,
        class: "axylo-slice", "data-index": i, fill: s.stages[i]!.color ?? color(i), stroke: BG_INK,
      });
    }
    const label = gutterText(text(s, pointOf(s, i)), width - W - 24);
    if (label) svgChild(svg, "text", { x: W + 20, y: (a + b) / 2, "dominant-baseline": "middle", "font-size": 12, class: "axylo-slice-label" }, label);
  });
  s.geometry = geometry;
  if (drawn) s.plot = { left: 8, top: y0, width: W, height: H };
}

export function funnelSummary(s: FunnelState): string {
  const label = s.options.label ?? (s.pyramid ? "Pyramid chart" : "Funnel chart"), n = s.stages.length;
  if (!n) return `${label}: no stages.`;
  const first = s.stages[0]!, last = s.stages[n - 1]!;
  return `${label}: ${n} stages. ${first.name} to ${last.name}: overall conversion ${pct(s, first.value > 0 ? last.value / first.value : null)}. ${s.stages.map((_, i) => text(s, pointOf(s, i))).join(". ")}.`;
}
export const funnelRead = (s: FunnelState, index: number): KeyboardReading<FunnelPoint> | null =>
  readOf(s.stages.length, index, s, pointOf, text);
export const funnelNavigate = (s: FunnelState, index: number, key: NavigationKey): number =>
  navigateIndex(s.stages.length, index, key);
export function funnelTable(s: FunnelState, page: number, size: number, format?: NumberText): TablePage {
  return pageOf(["Stage", "Value", "Share %", "Conversion %"], s.stages.length, page, size, (i) => {
    const p = pointOf(s, i);
    return format
      ? [p.name, format(p.value), p.share === null ? "" : format(p.share * 100), p.conversion === null ? "" : format(p.conversion * 100)]
      : [p.name, s.values.format(p.value), pct(s, p.share), pct(s, p.conversion)];
  });
}
export function funnelLookup(s: FunnelState): LookupIndex {
  const g = s.geometry;
  if (!g) return { hit: noHit };
  return {
    hit(x, y) {
      for (let i = 0; i < s.stages.length; i++) {
        const o = i * 5, cx = g[o]!, a = g[o + 1]!, b = g[o + 2]!, ht = g[o + 3]!, hb = g[o + 4]!;
        if (b > a && (ht > 0 || hb > 0) && y >= a && y <= b && Math.abs(x - cx) <= ht + ((hb - ht) * (y - a)) / (b - a) + 0.5)
          return { index: i, distance: 0 };
      }
      return null;
    },
  };
}

export const funnelDriver: TableDriver<FunnelOptions, FunnelState, FunnelPoint> = {
  cssTheme: true,
  kind: "funnel",
  defaultLookupMode: "nearest",
  prepare: (options, sink) => wrapPrepared(prepareFunnel(options, sink)),
  measureAndRender: funnelRender,
  summary: funnelSummary,
  readPoint: funnelRead,
  navigate: funnelNavigate,
  table: funnelTable,
  createLookup: funnelLookup,
  geometry: plotOf,
  focusCoords(s, index) {
    const g = s.geometry;
    if (!g || !inRange(index, s.stages.length)) return null;
    const o = index * 5, a = g[o + 1]!, b = g[o + 2]!;
    return b > a && (g[o + 3]! > 0 || g[o + 4]! > 0) ? dotFocus(g[o]!, (a + b) / 2) : null;
  },
  keyOf: (s, index) => (inRange(index, s.stages.length) ? s.stages[index]!.name : null),
  resolveKey: (s, key) => (typeof key === "string" ? s.stages.findIndex((st) => st.name === key) : -1),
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
  extra?: Omit<MountOptions<FunnelOptions, Features & FeatureIdCheck<NonNullable<Features>>>, "options">,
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
  extra?: Omit<MountOptions<FunnelOptions, Features & FeatureIdCheck<NonNullable<Features>>>, "options">,
): ShellChart<FunnelOptions, FunnelPoint>;
export function pyramid(
  element: HTMLElement,
  options: FunnelOptions,
  extra?: Omit<MountOptions<FunnelOptions, readonly FunnelFeature[] | undefined>, "options">,
): ShellChart<FunnelOptions, FunnelPoint> {
  return mount(element, funnelDriver, { ...extra, options: { ...options, mode: "pyramid" } });
}
