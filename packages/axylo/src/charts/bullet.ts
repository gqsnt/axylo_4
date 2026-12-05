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
import { fitTick } from "./cartesian-core.js";
import { color, inRange, navigateIndex, noHit, pageOf, report, type BasicOptions } from "./basic-core.js";
import { clamp, dotFocus, finite, numberFormat, plotOf, readOf, wrapPrepared, cursorPass, open, put } from "./polar-core.js";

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
  plot: PlotRect | null;
}

export function prepareBullet(options: BulletOptions, sink: DiagnosticSink): BulletState | null {
  const list: readonly (Omit<BulletItem, "label"> & { readonly label?: string })[] = "items" in options ? options.items : [options];
  const items: Prepared[] = [];
  const diag = (code: "AX103" | "AX120" | "AX150", severity: "error" | "warning", field: string, index: number, msg: string): boolean => {
    report(sink, { code, severity, field, index }, msg);
    return severity === "error" || !!options.strict;
  };
  for (let i = 0; i < list.length; i++) {
    const item = list[i]!;
    if (!finite(item.value) || !finite(item.target ?? 0)) {
      diag("AX103", "error", "value", i, __DEV__ ? "Bullet values and targets must be finite numbers." : "");
      return null;
    }
    const givenRanges = item.ranges ?? [], raw = givenRanges.filter(finite);
    if (raw.length !== givenRanges.length && diag("AX103", "warning", "ranges", i, __DEV__ ? "Non-finite bullet ranges are skipped." : "")) return null;
    if (Math.min(item.value, item.target ?? 0, ...raw) < 0) {
      diag("AX120", "error", "value", i, __DEV__ ? "Bullet measures, targets and ranges start at zero and cannot be negative." : "");
      return null;
    }
    const ranges = Float64Array.from(raw).sort();
    if (raw.some((r, k) => r !== ranges[k]) && diag("AX150", "warning", "ranges", i, __DEV__ ? "Bullet ranges are listed in ascending order." : "")) return null;
    const max = item.max ?? Math.max(item.value, item.target ?? 0, ranges.at(-1) ?? 0);
    if (!(finite(max) && max > 0)) {
      diag("AX150", "error", "max", i, __DEV__ ? "A bullet needs a positive maximum." : "");
      return null;
    }
    if (Math.max(item.value, item.target ?? 0) > max && diag("AX150", "warning", "value", i, __DEV__ ? "Bullet value or target exceeds max and is clipped to the scale end." : "")) return null;
    items.push({ item, label: item.label ?? `Item ${i + 1}`, ranges, max });
  }
  return { options, items, vertical: options.orientation === "vertical", values: numberFormat(options.locale), geometry: null, plot: null };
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

export function bulletRender(s: BulletState, env: RenderEnv, svg: SVGSVGElement, dirty: number): void {
  cursorPass(bulletDraw, s, env, svg, dirty);
}

function bulletDraw(s: BulletState, { width, height }: RenderEnv, svg: SVGSVGElement, dirty: number): void {
  if (!(dirty & 3) && s.geometry) return;
  s.geometry = s.plot = null;
  if (!open(svg, width, height) || !s.items.length) return;
  const n = s.items.length,
    vert = s.vertical,
    geometry = new Float64Array(n * 4);
  let ticks = "";
  // Horizontal numerals hang 14 px under their band, plus a 3 px descent and a 1 px gap. That row is reserved in
  // the layout, or it lands on the next measure's ranges and reads as part of it. Measures on one scale print
  // it once, under the last (Few's stacked bullets); separate scales print a row each where an 8 px band still
  // fits beside it, and otherwise none, since one scale's numerals under another measure would mislead.
  // `from` is the first measure that prints numerals.
  const row = 18;
  let from = vert ? n : s.items.every((p) => p.max === s.items[0]!.max) ? n - 1 : 0;
  const slot = (vert ? width : height - (from ? row : 0)) / n;
  let band = Math.min(40, slot * 0.6);
  if (!from && band > slot - row) slot - row < 8 ? (from = n) : (band = slot - row);
  const gutter = vert
    ? 0
    : Math.min(
        Math.floor(width * 0.45),
        clamp(s.items.reduce((max, p) => Math.max(max, p.label.length), 0) * 7 + 16, 64, 120),
      );
  for (let i = 0; i < n; i++) {
    const p = s.items[i]!, off = i * slot + (slot - band - (from ? 0 : row)) / 2;
    const x = vert ? off : gutter, y = vert ? 8 : off, w = vert ? band : width - gutter - 12, h = vert ? height - 32 : band;
    if (!(w > 0 && h > 0)) continue;
    s.plot ??= { left: x, top: y, width: vert ? width - 2 * x : w, height: vert ? h : height - 2 * y };
    geometry.set([x, y, w, h], i * 4);
    const size = vert ? h : w, along = (v: number): number => (Math.min(v, p.max) / p.max) * size;
    const rect = (t: number, inset: number, cls: string, attrs: Record<string, string | number>): void => {
      const l = along(t);
      put("rect", {
        x: vert ? x + inset : x, y: vert ? y + h - l : y + inset,
        width: vert ? w - 2 * inset : l, height: vert ? l : h - 2 * inset, class: cls, ...attrs,
      });
    };
    for (let r = p.ranges.length, k = 0; r--; k++)
      rect(p.ranges[r]!, 0, "axylo-range", { fill: "currentColor", "fill-opacity": 0.08 + (0.24 * k) / p.ranges.length });
    rect(p.item.value, band / 3, "axylo-bar", { fill: p.item.color ?? color(0), "data-index": i });
    if (p.item.target !== undefined) {
      const t = along(p.item.target);
      put("line", {
        x1: vert ? x + 2 : x + t, x2: vert ? x + w - 2 : x + t, y1: vert ? y + h - t : y + 2, y2: vert ? y + h - t : y + h - 2,
        class: "axylo-target", stroke: "currentColor", "stroke-width": 3,
      });
    }
    put("text", vert
      ? { x: x + w / 2, y: height - 8, "text-anchor": "middle", "font-size": 12, class: "axylo-axis-label" }
      : { x: gutter - 8, y: y + h / 2, "text-anchor": "end", "dominant-baseline": "middle", "font-size": 12, class: "axylo-axis-label" }, fitTick(p.label, vert ? slot - 8 : gutter - 16));
    // The end numerals hang inward from their ticks, so the last two meet first: a centred numeral needs half the
    // widest label beside the end's whole width (7 px a character at 12 px) plus a gap; upright, a 12 px line
    // counts as 8 px of label. Numerals that cannot fit thin to every second, then to the ends; every tick stays.
    // Both sides are scaled by the four intervals, so the scale length is compared without a division.
    for (let t = 0; t <= 4; t++) {
      const val = (p.max * t) / 4, pos = along(val), ty = y + h - pos, tx = x + pos;
      ticks += vert ? `M${x - 4},${ty}H${x}` : `M${tx},${y + h}V${y + h + 4}`;
      if ((vert ? !i && x >= 24 : i >= from) && !(t % 4 && size * (2 - (t % 2)) < (vert ? 8 : s.values.format(p.max).length * 7) * 6 + 16))
        put("text", vert
          ? { x: x - 6, y: ty, "text-anchor": "end", "dominant-baseline": "middle", class: "axylo-tick" }
          : { x: tx, y: y + h + 14, "text-anchor": t ? (t === 4 ? "end" : "middle") : "start", class: "axylo-tick" }, s.values.format(val));
    }
  }
  // Every measure's tick marks share one stroke style, so they are one path (5 lines per measure before).
  if (ticks) put("path", { d: ticks, class: "axylo-axis", fill: "none", stroke: "currentColor", "stroke-opacity": 0.4 });
  s.geometry = geometry;
}

export function bulletSummary(s: BulletState): string {
  const n = s.items.length;
  return `${s.options.label ?? "Bullet chart"}: ${n} ${n === 1 ? "measure" : "measures"}.${n ? " " + s.items.map((_, i) => text(s, pointOf(s, i))).join(". ") + "." : ""}`;
}
export const bulletRead = (s: BulletState, index: number): KeyboardReading<BulletPoint> | null =>
  readOf(s.items.length, index, s, pointOf, text);
export const bulletNavigate = (s: BulletState, index: number, key: NavigationKey): number =>
  navigateIndex(s.items.length, index, key);
export function bulletTable(s: BulletState, page: number, size: number, format?: NumberText): TablePage {
  return pageOf(["Metric", "Value", "Target", "Max"], s.items.length, page, size, (i) => {
    const p = s.items[i]!, f = format ?? ((v: number) => show(s, v, p.item.unit));
    return [p.label, f(p.item.value), p.item.target === undefined ? "" : f(p.item.target), f(p.max)];
  });
}
export function bulletLookup(s: BulletState): LookupIndex {
  const g = s.geometry;
  if (!g) return { hit: noHit };
  const vert = s.vertical;
  return {
    hit(x, y) {
      for (let i = 0; i < s.items.length; i++) {
        const b = i * 4, gx = g[b]!, gy = g[b + 1]!, w = g[b + 2]!, h = g[b + 3]!;
        if (!(w > 0 && h > 0) || x < gx - 3 || x > gx + w + 3 || y < gy - 3 || y > gy + h + 3) continue;
        const p = s.items[i]!;
        // prepare admits only finite, non-negative values, so the scale end is the one clamp left.
        const along = (v: number): number => (Math.min(v, p.max) / p.max) * (vert ? h : w);
        const pos = vert ? gy + h - y : x - gx, cross = vert ? x - gx : y - gy, crossSize = vert ? w : h, inset = crossSize / 3;
        if (p.item.target !== undefined && cross >= 2 && cross <= crossSize - 2) {
          const td = Math.abs(pos - along(p.item.target));
          if (td <= 3) return { index: i, distance: td };
        }
        const rangeExtent = along(p.ranges.at(-1) ?? 0);
        if (cross >= 0 && cross <= crossSize && pos >= 0 && pos <= rangeExtent && rangeExtent > 0) return { index: i, distance: 0 };
        const barExtent = along(p.item.value);
        if (cross >= inset && cross <= crossSize - inset && pos >= 0 && pos <= barExtent && barExtent > 0) return { index: i, distance: 0 };
      }
      return null;
    },
  };
}

export const bulletDriver: TableDriver<BulletOptions, BulletState, BulletPoint> = {
  cssTheme: true,
  adoptSvg: adoptRootCursor,
  kind: "bullet",
  defaultLookupMode: "nearest",
  prepare: (options, sink) => wrapPrepared(prepareBullet(options, sink)),
  measureAndRender: bulletRender,
  summary: bulletSummary,
  readPoint: bulletRead,
  navigate: bulletNavigate,
  table: bulletTable,
  createLookup: bulletLookup,
  geometry: plotOf,
  focusCoords(s, index) {
    const g = s.geometry;
    if (!g || !inRange(index, s.items.length)) return null;
    const b = index * 4, gx = g[b]!, gy = g[b + 1]!, w = g[b + 2]!, h = g[b + 3]!;
    if (!(w > 0 && h > 0)) return null;
    const p = s.items[index]!, frac = Math.min(p.item.value, p.max) / p.max;
    return s.vertical ? dotFocus(gx + w / 2, gy + h - frac * h) : dotFocus(gx + frac * w, gy + h / 2);
  },
  keyOf: (s, index) => (inRange(index, s.items.length) ? s.items[index]!.label : null),
  resolveKey: (s, key) => (typeof key === "string" ? s.items.findIndex((p) => p.label === key) : -1),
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
