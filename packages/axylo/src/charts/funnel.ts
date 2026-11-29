import type {
  AnyFeature,
  CapabilitiesOf,
  DiagnosticSink,
  FeatureIdCheck,
  KeyboardReading,
  LookupIndex,
  MountOptions,
  NavigationKey,
  RenderEnv,
  ShellChart,
  ShellHost,
  TablePage,
} from "../shell/contracts.js";
import { mount } from "../shell/index.js";
import type { NumberText, TableDriver } from "../shell/runtime.js";
import { clearSvg, color, navigateIndex, noHit, pageOf, report, svgChild, type BasicOptions } from "./basic-core.js";
import { finite, numberFormat, percentFormat } from "./polar-core.js";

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
}

export function prepareFunnel(options: FunnelOptions, sink: DiagnosticSink): FunnelState | null {
  let stages: FunnelStage[] = options.stages
    ? [...options.stages]
    : (options.categories ?? []).map((name, i) => ({ name, value: options.values?.[i] ?? NaN }));
  for (let i = 0; i < stages.length; i++) {
    const v = stages[i]!.value;
    if (!finite(v)) {
      report(sink, { code: "AX103", severity: "error", field: "value", index: i }, __DEV__ ? "Funnel stage values must be finite numbers." : "");
      return null;
    }
    if (v < 0) {
      report(sink, { code: "AX120", severity: "error", field: "value", index: i }, __DEV__ ? "Funnel stage values cannot be negative." : "");
      return null;
    }
  }
  const neck = options.neckWidth;
  if (neck !== undefined && !(finite(neck) && neck >= 0 && neck <= 1)) {
    report(sink, { code: "AX150", severity: "warning", field: "neckWidth" }, __DEV__ ? "The neck width must be between zero and one; the last stage is drawn straight." : "");
    if (options.strict) return null;
  }
  if (options.sort === "descending") stages = stages.sort((a, b) => b.value - a.value);
  else if (options.sort === "ascending") stages = stages.sort((a, b) => a.value - b.value);
  return {
    options,
    stages,
    pyramid: options.mode === "pyramid",
    values: numberFormat(options.locale),
    percents: percentFormat(options.locale),
    geometry: null,
  };
}

/** Trapezoid edges in plot units (width W, height H): funnel widths are proportional to each stage value; pyramid bands are proportional in height under one triangle. */
export function funnelShape(s: FunnelState, W: number, H: number, visit: (i: number, top: number, bottom: number, wTop: number, wBottom: number) => void): void {
  const n = s.stages.length;
  if (!n) return;
  if (s.pyramid) {
    let total = 0;
    for (const st of s.stages) total += st.value;
    let at = 0;
    for (let i = 0; i < n; i++) {
      const next = at + s.stages[i]!.value;
      visit(i, total > 0 ? (H * at) / total : 0, total > 0 ? (H * next) / total : 0, total > 0 ? (W * at) / total : 0, total > 0 ? (W * next) / total : 0);
      at = next;
    }
    return;
  }
  let max = 0;
  for (const st of s.stages) max = Math.max(max, st.value);
  const width = (v: number): number => (max > 0 ? (W * v) / max : 0);
  const neck = s.options.neckWidth;
  for (let i = 0; i < n; i++) {
    const v = s.stages[i]!.value;
    const top = width(v);
    const bottom =
      i + 1 < n ? width(s.stages[i + 1]!.value) : v > 0 && finite(neck) && neck >= 0 && neck <= 1 ? neck * W : top;
    visit(i, (H * i) / n, (H * (i + 1)) / n, top, bottom);
  }
}

function pointOf(s: FunnelState, index: number): FunnelPoint {
  const st = s.stages[index]!,
    top = s.stages[0]!.value,
    prev = index ? s.stages[index - 1]!.value : st.value;
  return {
    index,
    name: st.name,
    value: st.value,
    share: top > 0 ? st.value / top : null,
    conversion: index === 0 ? 1 : prev > 0 ? st.value / prev : null,
  };
}
const pct = (s: FunnelState, v: number | null): string => (v === null ? "—" : s.percents.format(v));
const text = (s: FunnelState, p: FunnelPoint): string =>
  `${p.name}: ${s.values.format(p.value)} (${pct(s, p.share)} of top${p.index ? `, ${pct(s, p.conversion)} from previous` : ""})`;

export function funnelRender(s: FunnelState, { width, height }: RenderEnv, svg: SVGSVGElement, dirty: number): void {
  if (!(dirty & 3) && s.geometry) return;
  clearSvg(svg);
  s.geometry = null;
  if (!(width > 0 && height > 0 && Number.isFinite(width + height)) || !s.stages.length) return;
  svg.setAttribute("viewBox", `0 0 ${width} ${height}`);
  const W = width * 0.6,
    H = height - 16,
    cx = W / 2 + 8,
    y0 = 8;
  if (!(W > 0 && H > 0)) return;
  const geometry = new Float64Array(s.stages.length * 5);
  funnelShape(s, W, H, (i, top, bottom, wTop, wBottom) => {
    const a = y0 + top,
      b = y0 + bottom;
    if (b > a && (wTop > 0 || wBottom > 0)) {
      geometry.set([cx, a, b, wTop / 2, wBottom / 2], i * 5);
      svgChild(svg, "polygon", {
        points: `${cx - wTop / 2},${a} ${cx + wTop / 2},${a} ${cx + wBottom / 2},${b} ${cx - wBottom / 2},${b}`,
        class: "axylo-slice",
        "data-index": i,
        fill: s.stages[i]!.color ?? color(i),
        stroke: "var(--axylo-background, var(--axylo-default-background, #fff))",
      });
    }
    svgChild(svg, "text", { x: W + 20, y: (a + b) / 2, "dominant-baseline": "middle", class: "axylo-slice-label" }).textContent = text(s, pointOf(s, i));
  });
  s.geometry = geometry;
}

export function funnelSummary(s: FunnelState): string {
  const label = s.options.label ?? (s.pyramid ? "Pyramid chart" : "Funnel chart");
  const n = s.stages.length;
  if (!n) return `${label}: no stages.`;
  const first = s.stages[0]!,
    last = s.stages[n - 1]!;
  return `${label}: ${n} stages. ${first.name} to ${last.name}: overall conversion ${pct(s, first.value > 0 ? last.value / first.value : null)}. ${s.stages.map((_, i) => text(s, pointOf(s, i))).join(". ")}.`;
}
export function funnelRead(s: FunnelState, index: number): KeyboardReading<FunnelPoint> | null {
  if (!Number.isInteger(index) || index < 0 || index >= s.stages.length) return null;
  const point = pointOf(s, index);
  return { index, point, text: text(s, point) };
}
export function funnelNavigate(s: FunnelState, index: number, key: NavigationKey): number {
  return navigateIndex(s.stages.length, index, key);
}
export function funnelTable(s: FunnelState, page: number, size: number, format?: NumberText): TablePage {
  return pageOf(["Stage", "Value", "Share %", "Conversion %"], s.stages.length, page, size, (i) => {
    const p = pointOf(s, i);
    if (format)
      return [p.name, format(p.value), p.share === null ? "" : format(p.share * 100), p.conversion === null ? "" : format(p.conversion * 100)];
    return [p.name, s.values.format(p.value), pct(s, p.share), pct(s, p.conversion)];
  });
}
/** Point-in-trapezoid against the drawn edges with half a pixel of slack; zero-height or zero-width stages cannot be hit. */
export function funnelLookup(s: FunnelState): LookupIndex {
  const g = s.geometry;
  if (!g) return { hit: noHit };
  return {
    hit(x, y) {
      for (let i = 0; i < s.stages.length; i++) {
        const cx = g[i * 5]!,
          a = g[i * 5 + 1]!,
          b = g[i * 5 + 2]!,
          ht = g[i * 5 + 3]!,
          hb = g[i * 5 + 4]!;
        if (!(b > a) || !(ht > 0 || hb > 0) || y < a || y > b) continue;
        const half = ht + ((hb - ht) * (y - a)) / (b - a);
        if (Math.abs(x - cx) <= half + 0.5) return { index: i, distance: 0 };
      }
      return null;
    },
  };
}

export const funnelDriver: TableDriver<FunnelOptions, FunnelState, FunnelPoint> = {
  cssTheme: true,
  kind: "funnel",
  prepare(options, sink) {
    const state = prepareFunnel(options, sink);
    return state ? { ok: true, dirty: 31, state } : { ok: false };
  },
  measureAndRender: funnelRender,
  summary: funnelSummary,
  readPoint: funnelRead,
  navigate: funnelNavigate,
  table: funnelTable,
  createLookup: funnelLookup,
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
