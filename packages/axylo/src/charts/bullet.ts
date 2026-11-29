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
import { finite, numberFormat } from "./polar-core.js";

export interface BulletItem {
  readonly label: string;
  readonly value: number;
  readonly target?: number;
  readonly ranges?: readonly number[];
  readonly max?: number;
  readonly unit?: string;
  readonly color?: string;
}
export interface BulletItemsOptions extends BasicOptions {
  readonly items: readonly BulletItem[];
  readonly orientation?: "horizontal" | "vertical";
  readonly locale?: string;
}
/** Single-item shorthand: the item's fields sit on the options themselves. */
export interface BulletSingleOptions extends BasicOptions, Omit<BulletItem, "label"> {
  readonly orientation?: "horizontal" | "vertical";
  readonly locale?: string;
}
export type BulletOptions = BulletItemsOptions | BulletSingleOptions;
export interface BulletPoint {
  readonly index: number;
  readonly label: string;
  readonly value: number;
  readonly target: number | null;
  readonly max: number;
}
interface Prepared {
  readonly item: Omit<BulletItem, "label">;
  readonly label: string;
  readonly ranges: Float64Array;
  readonly max: number;
}
export interface BulletState {
  readonly options: BulletOptions;
  readonly items: readonly Prepared[];
  readonly vertical: boolean;
  readonly values: { format(value: number): string };
  /** Per item: track x, y, width, height in pixels. */
  geometry: Float64Array | null;
}

export function prepareBullet(options: BulletOptions, sink: DiagnosticSink): BulletState | null {
  const list: readonly (Omit<BulletItem, "label"> & { readonly label?: string })[] = "items" in options ? options.items : [options];
  const items: Prepared[] = [];
  for (let i = 0; i < list.length; i++) {
    const item = list[i]!;
    if (!finite(item.value) || (item.target !== undefined && !finite(item.target))) {
      report(sink, { code: "AX103", severity: "error", field: "value", index: i }, __DEV__ ? "Bullet values and targets must be finite numbers." : "");
      return null;
    }
    const givenRanges = item.ranges ?? [];
    const raw = givenRanges.filter(finite);
    if (raw.length !== givenRanges.length) {
      report(sink, { code: "AX103", severity: "warning", field: "ranges", index: i }, __DEV__ ? "Non-finite bullet ranges are skipped." : "");
      if (options.strict) return null;
    }
    if (raw.some((r) => r < 0) || item.value < 0 || (item.target ?? 0) < 0) {
      report(sink, { code: "AX120", severity: "error", field: "value", index: i }, __DEV__ ? "Bullet measures, targets and ranges start at zero and cannot be negative." : "");
      return null;
    }
    const ranges = Float64Array.from(raw).sort();
    if (raw.some((r, k) => r !== ranges[k])) {
      report(sink, { code: "AX150", severity: "warning", field: "ranges", index: i }, __DEV__ ? "Bullet ranges are listed in ascending order." : "");
      if (options.strict) return null;
    }
    const max = item.max ?? Math.max(item.value, item.target ?? 0, ranges[ranges.length - 1] ?? 0);
    if (!(finite(max) && max > 0)) {
      report(sink, { code: "AX150", severity: "error", field: "max", index: i }, __DEV__ ? "A bullet needs a positive maximum." : "");
      return null;
    }
    if (item.value > max || (item.target !== undefined && item.target > max)) {
      report(sink, { code: "AX150", severity: "warning", field: "value", index: i }, __DEV__ ? "Bullet value or target exceeds max and is clipped to the scale end." : "");
      if (options.strict) return null;
    }
    items.push({ item, label: item.label ?? `Item ${i + 1}`, ranges, max });
  }
  return { options, items, vertical: options.orientation === "vertical", values: numberFormat(options.locale), geometry: null };
}

const show = (s: BulletState, v: number, unit?: string): string => s.values.format(v) + (unit ? ` ${unit}` : "");
function pointOf(s: BulletState, index: number): BulletPoint {
  const p = s.items[index]!;
  return { index, label: p.label, value: p.item.value, target: p.item.target ?? null, max: p.max };
}
function text(s: BulletState, p: BulletPoint): string {
  const unit = s.items[p.index]!.item.unit;
  return `${p.label}: ${show(s, p.value, unit)}${p.target === null ? "" : `, target ${show(s, p.target, unit)}`} of ${show(s, p.max, unit)}`;
}

export function bulletRender(s: BulletState, { width, height }: RenderEnv, svg: SVGSVGElement, dirty: number): void {
  if (!(dirty & 3) && s.geometry) return;
  clearSvg(svg);
  s.geometry = null;
  if (!(width > 0 && height > 0 && Number.isFinite(width + height)) || !s.items.length) return;
  svg.setAttribute("viewBox", `0 0 ${width} ${height}`);
  const n = s.items.length;
  const geometry = new Float64Array(n * 4);
  // Horizontal: one row per item, label gutter on the left. Vertical: one column per item, label below.
  const across = s.vertical ? width : height;
  const slot = across / n;
  const band = Math.min(40, slot * 0.6);
  for (let i = 0; i < n; i++) {
    const p = s.items[i]!;
    const x = s.vertical ? i * slot + (slot - band) / 2 : 100,
      y = s.vertical ? 8 : i * slot + (slot - band) / 2;
    const w = s.vertical ? band : width - 112,
      h = s.vertical ? height - 32 : band;
    if (!(w > 0 && h > 0)) continue;
    geometry.set([x, y, w, h], i * 4);
    const along = (v: number): number => (Math.min(v, p.max) / p.max) * (s.vertical ? h : w);
    const rect = (t: number, inset: number, cls: string, attrs: Record<string, string | number>): void => {
      const l = along(t);
      svgChild(svg, "rect", {
        x: s.vertical ? x + inset : x,
        y: s.vertical ? y + h - l : y + inset,
        width: s.vertical ? w - 2 * inset : l,
        height: s.vertical ? l : h - 2 * inset,
        class: cls,
        ...attrs,
      });
    };
    // Widest band first so narrower, darker tiers paint on top; tiers differ by opacity, not hue.
    for (let r = p.ranges.length - 1; r >= 0; r--)
      rect(p.ranges[r]!, 0, "axylo-range", { fill: "currentColor", "fill-opacity": 0.08 + (0.24 * (p.ranges.length - 1 - r)) / Math.max(1, p.ranges.length) });
    rect(p.item.value, band / 3, "axylo-bar", { fill: p.item.color ?? color(0), "data-index": i });
    if (p.item.target !== undefined) {
      const t = along(p.item.target);
      svgChild(svg, "line", s.vertical
        ? { x1: x + 2, x2: x + w - 2, y1: y + h - t, y2: y + h - t, class: "axylo-target", stroke: "currentColor", "stroke-width": 3 }
        : { x1: x + t, x2: x + t, y1: y + 2, y2: y + h - 2, class: "axylo-target", stroke: "currentColor", "stroke-width": 3 });
    }
    svgChild(svg, "text", s.vertical
      ? { x: x + w / 2, y: height - 8, "text-anchor": "middle", class: "axylo-axis-label" }
      : { x: 92, y: y + h / 2, "text-anchor": "end", "dominant-baseline": "middle", class: "axylo-axis-label" }).textContent = p.label;
    // Scale ticks and numeric labels along the track (0%, 25%, 50%, 75%, 100% of max).
    for (let t = 0; t <= 4; t++) {
      const val = (p.max * t) / 4;
      const pos = along(val);
      if (s.vertical) {
        const ty = y + h - pos;
        svgChild(svg, "line", { x1: x - 4, x2: x, y1: ty, y2: ty, class: "axylo-axis", stroke: "currentColor", "stroke-opacity": 0.4 });
        if (i === 0 && x >= 24)
          svgChild(svg, "text", { x: x - 6, y: ty, "text-anchor": "end", "dominant-baseline": "middle", class: "axylo-tick" }).textContent = s.values.format(val);
      } else {
        const tx = x + pos;
        svgChild(svg, "line", { x1: tx, x2: tx, y1: y + h, y2: y + h + 4, class: "axylo-axis", stroke: "currentColor", "stroke-opacity": 0.4 });
        if (y + h + 14 <= height)
          svgChild(svg, "text", { x: tx, y: y + h + 14, "text-anchor": t === 0 ? "start" : t === 4 ? "end" : "middle", class: "axylo-tick" }).textContent = s.values.format(val);
      }
    }
  }
  s.geometry = geometry;
}

export function bulletSummary(s: BulletState): string {
  const label = s.options.label ?? "Bullet chart";
  return `${label}: ${s.items.length} ${s.items.length === 1 ? "measure" : "measures"}.${s.items.length ? " " + s.items.map((_, i) => text(s, pointOf(s, i))).join(". ") + "." : ""}`;
}
export function bulletRead(s: BulletState, index: number): KeyboardReading<BulletPoint> | null {
  if (!Number.isInteger(index) || index < 0 || index >= s.items.length) return null;
  const point = pointOf(s, index);
  return { index, point, text: text(s, point) };
}
export function bulletNavigate(s: BulletState, index: number, key: NavigationKey): number {
  return navigateIndex(s.items.length, index, key);
}
export function bulletTable(s: BulletState, page: number, size: number, format?: NumberText): TablePage {
  return pageOf(["Metric", "Value", "Target", "Max"], s.items.length, page, size, (i) => {
    const p = s.items[i]!;
    const f = format ?? ((v: number) => show(s, v, p.item.unit));
    return [p.label, f(p.item.value), p.item.target === undefined ? "" : f(p.item.target), f(p.max)];
  });
}
/** Hit inside an item's drawn track rectangle (the bands, bar and target all live inside it). */
export function bulletLookup(s: BulletState): LookupIndex {
  const g = s.geometry;
  if (!g) return { hit: noHit };
  return {
    hit(x, y) {
      for (let i = 0; i < s.items.length; i++) {
        const [gx, gy, w, h] = [g[i * 4]!, g[i * 4 + 1]!, g[i * 4 + 2]!, g[i * 4 + 3]!];
        if (!(w > 0 && h > 0) || x < gx - 3 || x > gx + w + 3 || y < gy - 3 || y > gy + h + 3) continue;
        const p = s.items[i]!,
          size = s.vertical ? h : w;
        const along = (v: number): number => (Number.isFinite(v) ? (Math.max(0, Math.min(v, p.max)) / p.max) * size : 0);
        // Distance from the scale origin, matching exact painted target tick, range bands, and middle-third measure bar.
        const pos = s.vertical ? gy + h - y : x - gx;
        const cross = s.vertical ? x - gx : y - gy;
        const crossSize = s.vertical ? w : h;
        const inset = crossSize / 3;
        if (
          p.item.target !== undefined &&
          cross >= 2 &&
          cross <= crossSize - 2 &&
          Math.abs(pos - along(p.item.target)) <= 3
        )
          return { index: i, distance: Math.abs(pos - along(p.item.target)) };
        let rangeExtent = 0;
        for (const r of p.ranges) rangeExtent = Math.max(rangeExtent, along(r));
        if (cross >= 0 && cross <= crossSize && pos >= 0 && pos <= rangeExtent && rangeExtent > 0)
          return { index: i, distance: 0 };
        const barExtent = along(p.item.value);
        if (cross >= inset && cross <= crossSize - inset && pos >= 0 && pos <= barExtent && barExtent > 0)
          return { index: i, distance: 0 };
      }
      return null;
    },
  };
}

export const bulletDriver: TableDriver<BulletOptions, BulletState, BulletPoint> = {
  cssTheme: true,
  kind: "bullet",
  prepare(options, sink) {
    const state = prepareBullet(options, sink);
    return state ? { ok: true, dirty: 31, state } : { ok: false };
  },
  measureAndRender: bulletRender,
  summary: bulletSummary,
  readPoint: bulletRead,
  navigate: bulletNavigate,
  table: bulletTable,
  createLookup: bulletLookup,
};

export type BulletHost = ShellHost<BulletOptions, BulletPoint>;
type BulletFeature = AnyFeature<BulletHost>;

export function bullet<const Features extends readonly BulletFeature[]>(
  element: HTMLElement,
  options: BulletOptions,
  extra: Omit<MountOptions<BulletOptions, Features & FeatureIdCheck<Features>>, "options"> & {
    readonly features: Features & FeatureIdCheck<Features>;
  },
): ShellChart<BulletOptions, BulletPoint, CapabilitiesOf<Features>>;
export function bullet<const Features extends readonly BulletFeature[] | undefined = undefined>(
  element: HTMLElement,
  options: BulletOptions,
  extra?: Omit<MountOptions<BulletOptions, Features & FeatureIdCheck<NonNullable<Features>>>, "options">,
): ShellChart<BulletOptions, BulletPoint>;
export function bullet(
  element: HTMLElement,
  options: BulletOptions,
  extra?: Omit<MountOptions<BulletOptions, readonly BulletFeature[] | undefined>, "options">,
): ShellChart<BulletOptions, BulletPoint> {
  return mount(element, bulletDriver, { ...extra, options });
}
