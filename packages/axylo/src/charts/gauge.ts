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
  RenderEnv,
  ShellChart,
  ShellHost,
  TablePage,
} from "../shell/contracts.js";
import { mountCssChart as mount } from "./basic-core.js";
import { cachedNumberFormat } from "../format/fast.js";
import type { NumberText, TableDriver } from "../shell/runtime.js";
import { color, navigateIndex, noHit, pageOf, report, type BasicOptions } from "./basic-core.js";
import {
  BG_INK,
  GRID_INK,
  INK,
  MUTED_INK,
  TURN,
  angleWithin,
  arcPath,
  circleGeom,
  clamp,
  finite,
  numberFormat,
  polarFocus,
  polarPoint,
  polarXY,
  readOf,
  toPolar,
  wrapPrepared,
  type Centre,
  cursorPass,
  open,
  put,
} from "./polar-core.js";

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
  /** Value, then the target when given, then each drawn zone: the keyboard, table and key order. */
  readonly points: readonly GaugePoint[];
  readonly values: { format(value: number): string };
  geometry: (Centre & { readonly radius: number; readonly thickness: number }) | null;
}

export function prepareGauge(options: GaugeOptions, sink: DiagnosticSink): GaugeState | null {
  const err = (code: "AX103" | "AX150", field: string, msg: string): null => (
    report(sink, { code, severity: "error", field }, msg),
    null
  );
  const min = options.min ?? 0,
    max = options.max ?? 100,
    target = options.target;
  if (!(finite(min) && finite(max) && max > min))
    return err("AX150", "max", __DEV__ ? "A gauge needs a finite minimum below its maximum." : "");
  const start = options.startAngle ?? -0.75 * Math.PI,
    rawEnd = options.endAngle ?? 0.75 * Math.PI;
  if (!(finite(start) && finite(rawEnd) && rawEnd > start && rawEnd - start <= TURN + 1e-9))
    return err(
      "AX150",
      "endAngle",
      __DEV__ ? "The gauge sweep must be positive and at most one full turn." : "",
    );
  const value = options.value;
  if (!finite(value))
    return err("AX103", "value", __DEV__ ? "The gauge value must be a finite number." : "");
  const shown = clamp(value, min, max);
  if (shown !== value) {
    report(
      sink,
      { code: "AX150", severity: "warning", field: "value" },
      __DEV__ ? "The gauge value is outside the range and is drawn at the nearest end." : "",
    );
    if (options.strict) return null;
  }
  const points: GaugePoint[] = [{ index: 0, kind: "value", label: "Value", value }];
  if (target !== undefined) {
    if (!finite(target))
      return err("AX103", "target", __DEV__ ? "The gauge target must be a finite number." : "");
    points.push({ index: 1, kind: "target", label: "Target", value: target });
  }
  const zones = (options.zones ?? []).filter((z, i) => {
    const ok = finite(z.from) && finite(z.to) && z.to > z.from && z.from >= min && z.to <= max;
    if (!ok)
      report(
        sink,
        { code: "AX150", severity: "warning", field: "zones", index: i },
        __DEV__
          ? "A gauge zone must lie inside the range with from below to; it is not drawn."
          : "",
      );
    else
      points.push({
        index: points.length,
        kind: "zone",
        label: z.label ?? `Zone ${i + 1}`,
        value: z.from,
        to: z.to,
      });
    return ok;
  });
  return {
    options,
    min,
    max,
    value,
    shown,
    start,
    end: Math.min(rawEnd, start + TURN),
    zones,
    points,
    values: numberFormat(options.locale),
    geometry: null,
  };
}

/** Value to angle relative to the start; out-of-range input is clamped onto the track. */
export const gaugeAngle = (s: GaugeState, v: number): number =>
  ((clamp(v, s.min, s.max) - s.min) / (s.max - s.min)) * (s.end - s.start);

const plain = (s: GaugeState, v: number): string =>
  s.options.format ? s.options.format(v) : s.values.format(v);
const show = (s: GaugeState, v: number): string =>
  plain(s, v) + (s.options.unit ? ` ${s.options.unit}` : "");
const span = (p: GaugePoint, f: (v: number) => string): string =>
  f(p.value) + (p.to === undefined ? "" : ` to ${f(p.to)}`);

function text(s: GaugeState, p: GaugePoint): string {
  const f = (v: number): string => show(s, v),
    delta = s.value - p.value,
    n = s.zones.length;
  const zi = s.zones.findIndex(
    (z, i) => s.value >= z.from && (s.value < z.to || (s.value === z.to && i + 1 === n)),
  );
  return (
    `${p.label}: ${span(p, f)}` +
    (p.index
      ? p.to === undefined
        ? ` (value ${delta >= 0 ? "+" : "−"}${f(Math.abs(delta))})`
        : ""
      : ` (${cachedNumberFormat(s.options.locale, "p1", { style: "percent", maximumFractionDigits: 1 }).format((s.shown - s.min) / (s.max - s.min))} of range)${zi < 0 ? "" : `, ${s.points.at(zi - n)!.label}`}`)
  );
}

export function gaugeRender(
  s: GaugeState,
  env: RenderEnv,
  svg: SVGSVGElement,
  dirty: number,
): void {
  cursorPass(gaugeDraw, s, env, svg, dirty);
}

function gaugeDraw(
  s: GaugeState,
  { width, height }: RenderEnv,
  svg: SVGSVGElement,
  dirty: number,
): void {
  if (!(dirty & 3) && s.geometry) return;
  s.geometry = null;
  const c = { x: width / 2, y: height / 2 },
    half = Math.min(c.x, c.y);
  // Below this the old 0.18R track would have swallowed the dial; nothing readable fits.
  if (!(open(svg, width, height) && half > 16)) return;
  const o = s.options,
    sweep = s.end - s.start;
  // Fit the depth the dial actually inks below its hub, not the whole circle: a 270° sweep leaves
  // the bottom 29% of the circle empty and a semicircle half, so centring the circle shrank them and
  // left them riding high. −cos grows with an angle's distance from 12 o'clock, so the sweep's
  // lowest point is at x = max(end, −start), capped at 6 o'clock (a sweep whose middle lies past ±π
  // reads as reaching it, which falls back to the full-circle fit). The readout needs 0.46R + fs/2,
  // plus 0.85fs + 5.5 with its unit line: within 0.75R + 7.1 at every size, hence x ≥ 2.42
  // (−cos 2.42 ≈ 0.7508). Ink then spans (1 − cos x)R = 2(1 − q)R, q = cos²(x/2), and centring it
  // drops the hub qR. Width and top keep the full-circle fit, so a full turn (q = 0) lays out
  // exactly as before and no dial gets smaller.
  const q = Math.cos(clamp(Math.max(s.end, -s.start), 2.42, Math.PI) / 2) ** 2,
    radius = Math.max(16, Math.min(c.x - 14, (c.y - 14) / (1 - q))),
    thickness = clamp(radius * 0.14, 5, 18),
    innerR = radius - thickness,
    mid = radius - thickness / 2;
  const full = sweep >= TURN - 1e-9,
    at = gaugeAngle(s, s.shown),
    a = s.start + at;
  c.y += q * radius;
  s.geometry = { ...c, radius, thickness };
  const stroke = (d: string, cls: string, paint: string, w: number, extra?: object): void => {
    put("path", {
      d,
      class: cls,
      fill: "none",
      stroke: paint,
      "stroke-width": w,
      "stroke-linecap": full ? "butt" : "round",
      ...extra,
    });
  };
  const text = (
    x: number,
    y: number,
    cls: string,
    size: number,
    paint: string,
    t: string,
    weight = 400,
  ): void => {
    put(
      "text",
      {
        x,
        y,
        class: cls,
        "font-size": size,
        "font-weight": weight,
        fill: paint,
        "text-anchor": "middle",
        "dominant-baseline": "central",
      },
      t,
    );
  };
  stroke(arcPath(c, mid, s.start, s.end), "axylo-track", GRID_INK, thickness, {
    "stroke-opacity": 0.55,
  });
  s.zones.forEach((z, i) =>
    stroke(
      arcPath(c, radius + 4, s.start + gaugeAngle(s, z.from), s.start + gaugeAngle(s, z.to)),
      "axylo-zone",
      z.color ?? color(i + 1),
      4,
      { "stroke-linecap": "butt", "data-index": s.points.length - s.zones.length + i },
    ),
  );
  if (at > 0)
    stroke(arcPath(c, mid, s.start, a), "axylo-arc", color(0), thickness, { "data-index": 0 });
  const fs = clamp(Math.round(radius * 0.22), 14, 28),
    y = c.y + radius * 0.46,
    sub = radius >= 75 && (o.unit ?? o.label),
    value = sub ? plain(s, s.value) : show(s, s.value);
  // Ticks are batched into two paths so a dashboard of gauges does not grow the DOM per tick.
  if (innerR >= 38) {
    const n = radius >= 110 ? 25 : radius >= 70 ? 20 : 10,
      step = sweep / n,
      minor = (innerR - 3) * step >= 5; // arc length stands in for the chord: under 0.07% apart at a fifth of a major step
    const tickSize = clamp(Math.round(radius * 0.095), 9, 11);
    // The last placed label starts off-canvas, so the first one is never thinned.
    let major = "",
      minors = "",
      lx = 1e9,
      ly = 0;
    // A full turn puts the maximum on top of the minimum, so that end is drawn once.
    for (let k = 0; k <= n - +full; k++) {
      const short = k % 5;
      if (short && !minor) continue;
      const t = s.start + k * step,
        d = `M${polarXY(c, innerR - 3, t)}L${polarXY(c, innerR - (short ? 6 : 9), t)}`;
      if (short) {
        minors += d;
        continue;
      }
      major += d;
      let [x, y] = polarPoint(c, innerR - 18, t);
      if (Math.hypot(x - lx, y - ly) < 22) continue;
      // The band below the hub is the readout's. Inner labels there are dropped; the range ends are
      // kept, and below R ≈ 80 they sit on the readout's row, so they rise above it, clear of the hub.
      // The band is as wide as the readout's text at 0.6em a character plus this label's half, never
      // narrower than 0.45R: a seven-digit readout reaches past 0.45R, and the ends printed across it.
      const tick = plain(s, s.min + ((s.max - s.min) * k) / n);
      if (
        y > c.y + radius * 0.25 &&
        Math.abs(x - c.x) <
          Math.max(radius * 0.45, (value.length * fs + tick.length * tickSize) * 0.3)
      ) {
        if (k % n) continue;
        y = c.y + radius * 0.22;
      }
      text(x, y, "axylo-tick", tickSize, MUTED_INK, tick);
      lx = x;
      ly = y;
    }
    stroke(minors, "axylo-gauge-ticks-minor", GRID_INK, 1);
    stroke(major, "axylo-gauge-ticks-major", MUTED_INK, 1.5);
  }
  const bw = Math.max(2.5, radius * 0.032);
  put("polygon", {
    points: [
      polarXY(c, innerR - 6, a),
      polarXY(c, bw, a + TURN / 4),
      polarXY(c, -radius * 0.12, a),
      polarXY(c, bw, a - TURN / 4),
    ].join(" "),
    class: "axylo-needle",
    "data-index": 0,
    fill: INK,
  });
  put("circle", {
    cx: c.x,
    cy: c.y,
    r: Math.max(5, radius * 0.055),
    class: "axylo-gauge-hub",
    fill: INK,
  });
  put("circle", { cx: c.x, cy: c.y, r: Math.max(2.5, radius * 0.025), fill: BG_INK });
  if (o.target !== undefined) {
    const t = s.start + gaugeAngle(s, o.target);
    stroke(`M${polarXY(c, innerR - 4, t)}L${polarXY(c, radius + 6, t)}`, "axylo-target", INK, 3, {
      "data-index": 1,
    });
  }
  text(c.x, y, "axylo-value", fs, INK, value, 700);
  if (sub) text(c.x, y + fs * 0.85, "", 11, MUTED_INK, sub);
}

export const gaugeSummary = (s: GaugeState): string =>
  `${s.options.label ?? "Gauge"}: ${text(s, s.points[0]!)}, range ${show(s, s.min)} to ${show(s, s.max)}${s.options.target === undefined ? "" : `. ${text(s, s.points[1]!)}`}.`;
export const gaugeRead = (s: GaugeState, index: number): KeyboardReading<GaugePoint> | null =>
  readOf(s.points.length, index, s, (s, i) => s.points[i]!, text);
export const gaugeNavigate = (s: GaugeState, index: number, key: NavigationKey): number =>
  navigateIndex(s.points.length, index, key);
export function gaugeTable(
  s: GaugeState,
  page: number,
  size: number,
  format?: NumberText,
): TablePage {
  const f = format ?? ((v: number) => show(s, v));
  const rows = [
    ["Value", f(s.value)],
    ["Minimum", f(s.min)],
    ["Maximum", f(s.max)],
    ...s.points.slice(1).map((p) => [p.label, span(p, f)]),
  ];
  return pageOf(["Metric", "Value"], rows.length, page, size, (i) => rows[i]!);
}

export function gaugeLookup(s: GaugeState): LookupIndex {
  const g = s.geometry;
  if (!g) return { hit: noHit };
  const at = gaugeAngle(s, s.shown),
    inner = g.radius - g.thickness,
    t = s.options.target,
    n = s.zones.length;
  return {
    // Non-finite input, and a missing target (NaN angle), fall through every comparison. Zones and the arc lie inside the sweep by construction.
    hit(x, y) {
      const [r, a] = toPolar(g, x, y, s.start);
      // Needle and target are radial segments, so the distance splits into across and beyond-the-end parts.
      const spoke = (angle: number, from: number, to: number): number => {
        const along = r * Math.cos(a - angle);
        return Math.hypot(r * Math.sin(a - angle), along - clamp(along, from, to));
      };
      const dt = spoke(gaugeAngle(s, t!), inner - 4, g.radius + 6),
        dn = spoke(at, -g.radius * 0.12, inner - 6);
      const zi =
        r >= g.radius + 2 && r <= g.radius + 6
          ? s.zones.findIndex((z) => angleWithin(a, gaugeAngle(s, z.from), gaugeAngle(s, z.to)))
          : -1;
      return dt <= 4
        ? { index: 1, distance: dt }
        : dn <= 4
          ? { index: 0, distance: dn }
          : r >= inner && r <= g.radius && angleWithin(a, 0, at)
            ? { index: 0, distance: 0 }
            : zi < 0
              ? null
              : { index: s.points.length - n + zi, distance: 0 };
    },
  };
}

const keys = (s: GaugeState): string[] =>
  s.points.map((p, i) => (i ? p.label : s.options.label || "Value"));

export const gaugeDriver: TableDriver<GaugeOptions, GaugeState, GaugePoint> = {
  cssTheme: true,
  adoptSvg: adoptRootCursor,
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
    const g = s.geometry,
      p = s.points[index];
    return g && p
      ? polarFocus(
          g,
          p.to === undefined ? g.radius - g.thickness / 2 : g.radius + 4,
          s.start + (gaugeAngle(s, p.value) + gaugeAngle(s, p.to ?? p.value)) / 2,
          5,
        )
      : null;
  },
  keyOf: (s, index) => keys(s)[index] ?? null,
  resolveKey(s, key) {
    const i = keys(s).indexOf(key as string);
    return i < 0 && key === "Value" ? 0 : i;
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
  extra?: Omit<
    MountOptions<GaugeOptions, Features & FeatureIdCheck<NonNullable<Features>>>,
    "options"
  >,
): ShellChart<GaugeOptions, GaugePoint>;
export function gauge(
  element: HTMLElement,
  options: GaugeOptions,
  extra?: Omit<MountOptions<GaugeOptions, readonly GaugeFeature[] | undefined>, "options">,
): ShellChart<GaugeOptions, GaugePoint> {
  return mount(element, gaugeDriver, { ...extra, options });
}
