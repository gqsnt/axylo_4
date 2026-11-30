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
import { color, inRange, navigateIndex, noHit, pageOf, report, svgChild, type BasicOptions } from "./basic-core.js";
import { GRID_INK, TURN, angleWithin, arcPath, beginSvg, circleGeom, clamp, finite, numberFormat, percentFormat, polarFocus, polarPoint, readOf, toPolar, wrapPrepared, type Centre } from "./polar-core.js";

export interface GaugeZone {
  readonly from: number;
  readonly to: number;
  readonly label?: string;
  readonly color?: string;
}
export interface GaugeOptions extends BasicOptions {
  readonly value: number;
  readonly min?: number;
  readonly max?: number;
  readonly target?: number;
  readonly zones?: readonly GaugeZone[];
  /** Radians clockwise from 12 o'clock. */
  readonly startAngle?: number;
  readonly endAngle?: number;
  readonly unit?: string;
  readonly format?: (v: number) => string;
  readonly locale?: string;
}
export interface GaugePoint {
  readonly index: number;
  readonly kind: "value" | "target" | "zone";
  readonly label: string;
  readonly value: number;
  readonly to?: number;
}
export interface GaugeState {
  readonly options: GaugeOptions;
  readonly min: number;
  readonly max: number;
  readonly value: number;
  readonly shown: number;
  readonly start: number;
  readonly end: number;
  readonly zones: readonly GaugeZone[];
  readonly values: { format(value: number): string };
  readonly percents: { format(value: number): string };
  geometry: (Centre & { readonly radius: number; readonly thickness: number }) | null;
}

export function prepareGauge(options: GaugeOptions, sink: DiagnosticSink): GaugeState | null {
  const err = (code: "AX103" | "AX150", field: string, msg: string): null => (report(sink, { code, severity: "error", field }, msg), null);
  const min = options.min ?? 0, max = options.max ?? 100;
  if (!(finite(min) && finite(max) && max > min)) return err("AX150", "max", __DEV__ ? "A gauge needs a finite minimum below its maximum." : "");
  const start = options.startAngle ?? -0.75 * Math.PI, rawEnd = options.endAngle ?? 0.75 * Math.PI;
  if (!(finite(start) && finite(rawEnd) && rawEnd > start && rawEnd - start <= TURN + 1e-9))
    return err("AX150", "endAngle", __DEV__ ? "The gauge sweep must be positive and at most one full turn." : "");
  const value = options.value;
  if (!finite(value)) return err("AX103", "value", __DEV__ ? "The gauge value must be a finite number." : "");
  const shown = clamp(value, min, max);
  if (shown !== value) {
    report(sink, { code: "AX150", severity: "warning", field: "value" }, __DEV__ ? "The gauge value is outside the range and is drawn at the nearest end." : "");
    if (options.strict) return null;
  }
  if (options.target !== undefined && !finite(options.target))
    return err("AX103", "target", __DEV__ ? "The gauge target must be a finite number." : "");
  const zones = (options.zones ?? []).filter((z, i) => {
    const ok = finite(z.from) && finite(z.to) && z.to > z.from && z.from >= min && z.to <= max;
    if (!ok) report(sink, { code: "AX150", severity: "warning", field: "zones", index: i }, __DEV__ ? "A gauge zone must lie inside the range with from below to; it is not drawn." : "");
    return ok;
  });
  return {
    options, min, max, value, shown, start, end: Math.min(rawEnd, start + TURN), zones,
    values: numberFormat(options.locale), percents: percentFormat(options.locale), geometry: null,
  };
}

/** Value to angle relative to the start; out-of-range input is clamped onto the track. */
export const gaugeAngle = (s: GaugeState, v: number): number =>
  ((clamp(v, s.min, s.max) - s.min) / (s.max - s.min)) * (s.end - s.start);

const show = (s: GaugeState, v: number): string =>
  (s.options.format ? s.options.format(v) : s.values.format(v)) + (s.options.unit ? ` ${s.options.unit}` : "");
const zoneName = (z: GaugeZone, i: number): string => z.label ?? `Zone ${i + 1}`;
const count = (s: GaugeState): number => 1 + +(s.options.target !== undefined) + s.zones.length;

function pointOf(s: GaugeState, index: number): GaugePoint {
  if (!index) return { index, kind: "value", label: "Value", value: s.value };
  const hasT = s.options.target !== undefined;
  if (hasT && index === 1) return { index, kind: "target", label: "Target", value: s.options.target! };
  const z = index - (hasT ? 2 : 1), zone = s.zones[z]!;
  return { index, kind: "zone", label: zoneName(zone, z), value: zone.from, to: zone.to };
}
function text(s: GaugeState, p: GaugePoint): string {
  if (p.kind === "zone") return `${p.label}: ${show(s, p.value)} to ${show(s, p.to!)}`;
  if (p.kind === "target") {
    const delta = s.value - p.value;
    return `Target: ${show(s, p.value)} (value ${delta >= 0 ? "+" : "−"}${show(s, Math.abs(delta))})`;
  }
  const zi = s.zones.findIndex((z, i) => s.value >= z.from && (s.value < z.to || (s.value === z.to && i === s.zones.length - 1)));
  return `Value: ${show(s, s.value)} (${s.percents.format((s.shown - s.min) / (s.max - s.min))} of range)${zi >= 0 ? `, ${zoneName(s.zones[zi]!, zi)}` : ""}`;
}

export function gaugeRender(s: GaugeState, { width, height }: RenderEnv, svg: SVGSVGElement, dirty: number): void {
  if (!(dirty & 3) && s.geometry) return;
  s.geometry = null;
  if (!beginSvg(svg, width, height)) return;
  const c = { x: width / 2, y: height / 2 }, radius = Math.min(c.x, c.y) - 12, thickness = Math.max(4, radius * 0.18);
  if (!(radius > thickness)) return;
  const g = (s.geometry = { ...c, radius, thickness }), mid = radius - thickness / 2;
  const stroke = (d: string, cls: string, paint: string, w: number, index?: number): void => {
    svgChild(svg, "path", { d, class: cls, fill: "none", stroke: paint, "stroke-width": w, ...(index === undefined ? {} : { "data-index": index }) });
  };
  stroke(arcPath(c, mid, s.start, s.end), "axylo-track", GRID_INK, thickness);
  s.zones.forEach((z, i) =>
    stroke(arcPath(c, radius + 3, s.start + gaugeAngle(s, z.from), s.start + gaugeAngle(s, z.to)), "axylo-zone", z.color ?? color(i + 1), 4, i + (s.options.target === undefined ? 1 : 2)),
  );
  const at = gaugeAngle(s, s.shown);
  if (at > 0) stroke(arcPath(c, mid, s.start, s.start + at), "axylo-arc", color(0), thickness, 0);
  const m = gaugeMarks(s, g);
  svgChild(svg, "line", { x1: c.x, y1: c.y, x2: m.needle[0], y2: m.needle[1], class: "axylo-needle", stroke: "currentColor", "stroke-width": 3, "stroke-linecap": "round" });
  if (m.target) svgChild(svg, "line", { x1: m.target[0], y1: m.target[1], x2: m.target[2], y2: m.target[3], class: "axylo-target", "data-index": 1, stroke: "currentColor", "stroke-width": 3 });
  svgChild(svg, "text", { x: c.x, y: c.y + radius * 0.4, "text-anchor": "middle", class: "axylo-value" }, show(s, s.value));
}

export function gaugeSummary(s: GaugeState): string {
  const parts = [`${text(s, pointOf(s, 0))}, range ${show(s, s.min)} to ${show(s, s.max)}`];
  if (s.options.target !== undefined) parts.push(text(s, pointOf(s, 1)));
  return `${s.options.label ?? "Gauge"}: ${parts.join(". ")}.`;
}
export const gaugeRead = (s: GaugeState, index: number): KeyboardReading<GaugePoint> | null =>
  readOf(count(s), index, s, pointOf, text);
export const gaugeNavigate = (s: GaugeState, index: number, key: NavigationKey): number =>
  navigateIndex(count(s), index, key);
export function gaugeTable(s: GaugeState, page: number, size: number, format?: NumberText): TablePage {
  const f = format ?? ((v: number) => show(s, v));
  const rows: string[][] = [["Value", f(s.value)], ["Minimum", f(s.min)], ["Maximum", f(s.max)]];
  if (s.options.target !== undefined) rows.push(["Target", f(s.options.target)]);
  s.zones.forEach((z, i) => rows.push([zoneName(z, i), `${f(z.from)} to ${f(z.to)}`]));
  return pageOf(["Metric", "Value"], rows.length, page, size, (i) => rows[i]!);
}
function gaugeMarks(s: GaugeState, g: { x: number; y: number; radius: number; thickness: number }): { needle: [number, number]; target: [number, number, number, number] | null } {
  const needle = polarPoint(g, g.radius - g.thickness - 2, s.start + gaugeAngle(s, s.shown));
  if (s.options.target === undefined) return { needle, target: null };
  const t = s.start + gaugeAngle(s, s.options.target);
  return { needle, target: [...polarPoint(g, g.radius - g.thickness - 4, t), ...polarPoint(g, g.radius + 6, t)] };
}

function segmentDistance(px: number, py: number, x1: number, y1: number, x2: number, y2: number): number {
  const dx = x2 - x1, dy = y2 - y1, len = dx * dx + dy * dy;
  const t = len > 0 ? clamp(((px - x1) * dx + (py - y1) * dy) / len, 0, 1) : 0;
  return Math.hypot(px - x1 - t * dx, py - y1 - t * dy);
}

export function gaugeLookup(s: GaugeState): LookupIndex {
  const g = s.geometry;
  if (!g) return { hit: noHit };
  const sweep = s.end - s.start, at = gaugeAngle(s, s.shown), zoneBase = s.options.target === undefined ? 1 : 2, m = gaugeMarks(s, g);
  return {
    hit(x, y) {
      if (!finite(x + y)) return null;
      if (m.target) {
        const d = segmentDistance(x, y, ...m.target);
        if (d <= 4) return { index: 1, distance: d };
      }
      const needle = segmentDistance(x, y, g.x, g.y, m.needle[0], m.needle[1]);
      if (needle <= 4) return { index: 0, distance: needle };
      const [r, a] = toPolar(g, x, y, s.start);
      if (!angleWithin(a, 0, sweep)) return null;
      if (r >= g.radius - g.thickness && r <= g.radius && at > 0 && angleWithin(a, 0, at)) return { index: 0, distance: 0 };
      if (r >= g.radius + 1 && r <= g.radius + 5)
        for (let i = 0; i < s.zones.length; i++)
          if (angleWithin(a, gaugeAngle(s, s.zones[i]!.from), gaugeAngle(s, s.zones[i]!.to))) return { index: zoneBase + i, distance: 0 };
      return null;
    },
  };
}

const gaugeKey = (s: GaugeState, i: number): string => (i ? pointOf(s, i).label : s.options.label || "Value");

export const gaugeDriver: TableDriver<GaugeOptions, GaugeState, GaugePoint> = {
  cssTheme: true,
  kind: "gauge",
  defaultLookupMode: "nearest",
  prepare: (options, sink) => wrapPrepared(prepareGauge(options, sink)),
  measureAndRender: gaugeRender,
  summary: gaugeSummary,
  readPoint: gaugeRead,
  navigate: gaugeNavigate,
  table: gaugeTable,
  createLookup: gaugeLookup,
  geometry: circleGeom,
  focusCoords(s, index) {
    const g = s.geometry;
    if (!g || !inRange(index, count(s))) return null;
    const hasT = s.options.target !== undefined;
    if (!index || (hasT && index === 1))
      return polarFocus(g, g.radius - g.thickness / 2, s.start + gaugeAngle(s, index ? s.options.target! : s.shown), 5);
    const z = s.zones[index - (hasT ? 2 : 1)]!;
    return polarFocus(g, g.radius + 3, s.start + (gaugeAngle(s, z.from) + gaugeAngle(s, z.to)) / 2, 5);
  },
  keyOf: (s, index) => (inRange(index, count(s)) ? gaugeKey(s, index) : null),
  resolveKey(s, key) {
    if (typeof key !== "string") return -1;
    for (let i = 0, n = count(s); i < n; i++) if (gaugeKey(s, i) === key) return i;
    return key === "Value" ? 0 : -1;
  },
};

export type GaugeHost = ShellHost<GaugeOptions, GaugePoint>;
type GaugeFeature = AnyFeature<GaugeHost>;

export function gauge<const Features extends readonly GaugeFeature[]>(
  element: HTMLElement,
  options: GaugeOptions,
  extra: Omit<MountOptions<GaugeOptions, Features & FeatureIdCheck<Features>>, "options"> & {
    readonly features: Features & FeatureIdCheck<Features>;
  },
): ShellChart<GaugeOptions, GaugePoint, CapabilitiesOf<Features>>;
export function gauge<const Features extends readonly GaugeFeature[] | undefined = undefined>(
  element: HTMLElement,
  options: GaugeOptions,
  extra?: Omit<MountOptions<GaugeOptions, Features & FeatureIdCheck<NonNullable<Features>>>, "options">,
): ShellChart<GaugeOptions, GaugePoint>;
export function gauge(
  element: HTMLElement,
  options: GaugeOptions,
  extra?: Omit<MountOptions<GaugeOptions, readonly GaugeFeature[] | undefined>, "options">,
): ShellChart<GaugeOptions, GaugePoint> {
  return mount(element, gaugeDriver, { ...extra, options });
}
