import { labelRows } from "./labels.js";
import type { SsrSeeds } from "../shell/adopt.js";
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
import { mountCssChart as mount } from "./basic-core.js";
import type { DiagnosticSink } from "../shell/contracts.js";
import {
  DIRTY_DATA,
  DIRTY_SIZE,
  retainSvg,
  setAttr,
  type NumberText,
  type TableDriver,
} from "../shell/runtime.js";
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
  readonly ends: Float64Array;
  readonly values: { format(value: number): string };
  readonly percents: { format(value: number): string };
  readonly ratio: number;
  geometry: Geometry | null;
}

const sliceCount = (s: PolarState<PolarOptions>): number => s.slices.length + (s.other ? 1 : 0);

function sliceOf(s: PolarState<PolarOptions>, i: number): DonutSlice {
  if (i === s.slices.length) return s.other!;
  const { label, value } = s.slices[i]!;
  // The one place a slice's name is read for text: a year given as a number is its digits, and a missing name
  // (a SQL NULL group is JSON null) is blank, as textContent = null is. Neither has a .length or a .slice.
  return { index: i, label: "" + (label ?? ""), value: finite(value) ? value : null, share: s.shares[i]! };
}
function row(
  s: PolarState<PolarOptions>,
  p: DonutSlice,
  format?: NumberText,
): [string, string, string] {
  const { label, value, share } = p;
  if (value === null) return [label, format ? "" : "No data", format ? "" : "—"];
  return [
    label,
    format ? format(value) : s.values.format(value),
    format ? format(share) : s.percents.format(share),
  ];
}
const sliceText = (s: PolarState<PolarOptions>, p: DonutSlice): string => {
  const [label, value, share] = row(s, p);
  return `${label}: ${value}${p.value === null ? "" : ` (${share})`}`;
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
    report(
      sink,
      { code: "AX150", severity: "warning", field: "innerRadiusRatio" },
      __DEV__
        ? "The inner radius ratio must be at least zero and below one. The default ratio is used."
        : "",
    );
    if (options.strict) return null;
    ratio = 0.58;
  }
  const slices = options.data,
    seen = new Set<string>();
  // Columns or a keyed object where slice rows belong have no length: the loop below accepts them untouched
  // and the first summary then fails on them with "slices.map is not a function". Development builds refuse
  // them by name; the check is left out of production, where the `axylo` bundle has no bytes to spare for it.
  if (__DEV__ && !Array.isArray(slices))
    return (
      report(
        sink,
        { code: "AX199", severity: "error", field: "data" },
        "Polar data is an array of { label, value } slices.",
      ),
      null
    );
  // The shares buffer holds raw positives until the total is known.
  const shares = new Float64Array(slices.length),
    candidates: number[] = [];
  let positive = 0,
    bad = 0,
    first = -1;
  for (let i = 0; i < slices.length; i++) {
    const { label, value } = slices[i]!;
    // At row i, a repeated label leaves the set at its previous size.
    if (seen.add(label).size === i)
      return (
        report(
          sink,
          { code: "AX108", severity: "error", field: "label", index: i },
          __DEV__ ? "Polar slice labels must be unique." : "",
        ),
        null
      );
    if (value === null) continue;
    if (!finite(value)) {
      if (!bad++) first = i;
      continue;
    }
    if (value < 0)
      return (
        report(
          sink,
          { code: "AX120", severity: "error", field: "value", index: i },
          __DEV__ ? "Polar slices cannot have negative values." : "",
        ),
        null
      );
    if (value > 0) {
      shares[i] = value;
      // Only eight candidates can matter. A later tie stays behind the earlier slice.
      let slot = Math.min(7, positive++);
      if (value > (shares[candidates[slot]!] ?? 0)) {
        while (slot && value > shares[candidates[slot - 1]!]!) {
          candidates[slot] = candidates[slot - 1]!;
          slot--;
        }
        candidates[slot] = i;
      }
    }
  }
  if (bad)
    report(
      sink,
      { code: "AX103", severity: "warning", field: "value", index: first, count: bad },
      __DEV__ ? "Non-finite slices are listed as No data." : "",
    );
  const grouped = positive > 8;
  if (grouped)
    report(
      sink,
      { code: "AX121", severity: "warning", count: positive },
      __DEV__
        ? "Seven largest slices are retained. The remaining positive slices are grouped as Other."
        : "",
    );
  if (
    options.strict &&
    (bad || grouped || (slices.length && !positive && slices.some((s) => s.value === 0)))
  )
    return null;
  const max = shares[candidates[0]!] ?? 0;
  if (grouped) candidates[7] = slices.length;
  const shown = Uint32Array.from(candidates).sort();
  let total = 0,
    correction = 0;
  // Keep the compensated sum in input order, including for slices that fall into Other.
  for (let i = 0; i < shares.length; i++) {
    const value = shares[i]!;
    if (!value) continue;
    const part = value / max - correction,
      sum = total + part;
    correction = sum - total - part;
    total = sum;
  }
  const rawTotal = total * max,
    overflow = !finite(rawTotal);
  const ends = new Float64Array(shown.length);
  let share = 0,
    scaled = 0,
    angle = 0,
    next = 0;
  for (let i = 0; i < shares.length; i++) {
    const value = shares[i]!;
    if (!value) continue;
    const weight = value / max,
      part = (shares[i] = overflow ? weight / total : value / rawTotal);
    if (shown[next] === i) ends[next++] = angle = Math.min(TURN, angle + part * TURN);
    else {
      scaled += weight;
      share += part;
    }
  }
  const value = scaled * max;
  const other = grouped
    ? {
        index: slices.length,
        label: `Other (${positive - 7})`,
        value,
        share: overflow ? share : value / rawTotal,
      }
    : undefined;
  // The last arc closes the ring exactly even when it represents Other.
  if (ends.length) ends[ends.length - 1] = TURN;
  return {
    options,
    kind,
    sink,
    ratio,
    slices,
    shares,
    other,
    shown,
    ends,
    geometry: null,
    values: numberFormat(options.locale),
    percents: percentFormat(options.locale),
  };
}

function sectors(
  s: PolarState<PolarOptions>,
  visit: (index: number, from: number, to: number) => void,
): void {
  for (let rank = 0, from = 0; rank < s.shown.length; rank++) {
    const to = s.ends[rank]!;
    if (to > from) visit(s.shown[rank]!, from, to);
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

function paintLabel(
  paint: Paint,
  key: number,
  index: number,
  x: number,
  y: number,
  text: string,
  anchor: string | null,
  fill: string | null = null,
  halo = false,
): void {
  paint(
    key + 1,
    "text",
    {
      x,
      y,
      "text-anchor": anchor,
      fill,
      "dominant-baseline": anchor === "middle" ? anchor : "central",
      "font-size": 12,
      class: "axylo-slice-label" + (halo ? " axylo-text-halo" : ""),
      "data-series": index,
    },
    text,
  );
}

export function adoptPolar(
  svg: SVGSVGElement,
  state: PolarState<PolarOptions>,
  seeds: SsrSeeds,
): void {
  retainSvg(svg, 0, seeds.polar(svg, state.slices.length));
}

export function polarRender(
  s: PolarState<PolarOptions>,
  env: RenderEnv,
  svg: SVGSVGElement,
  dirty: number,
): void {
  if (!(dirty & (DIRTY_DATA | DIRTY_SIZE)) && s.geometry) return;
  s.geometry = null;
  const { width, height } = env;
  const marks = retainSvg(svg);
  if (!(width > 0 && height > 0 && Number.isFinite(width + height))) {
    marks.finish();
    return;
  }
  const paint = marks.child;
  setAttr(svg, "viewBox", `0 0 ${width} ${height}`);
  const n = sliceCount(s),
    y = height / 2;
  const mode = s.options.labels ?? "auto";
  // The shell mounts the legend beside the stage before the first render.
  const legend =
    mode === "auto"
      ? svg.parentNode?.parentNode?.querySelector?.<HTMLElement>(":scope > .axylo-legend")
      : null;
  const legendHidden = legend?.hidden;
  const wide = width >= 320;
  const calloutRadius = Math.min(width * 0.28, height * 0.42);
  const sides: CalloutRow[][] | null = wide && mode === "callout" ? [[], []] : null;
  if (sides) sectors(s, (i, from, to) => {
    const angle = (from + to) / 2;
    sides[angle > Math.PI ? 0 : 1]!.push([i, angle, y - (calloutRadius + 14) * Math.cos(angle)]);
  });
  const side = wide && mode === "side" && n * 18 <= height;
  const callout = sides && sides.every((rows) => rows.length * 15 <= height - 16);
  const list = Math.min(width * 0.4, 200);
  // Circle and side list are centred together as one group, with a 16 px gutter between them.
  const cx = (side ? width - list - 16 : width) / 2;
  const radius = callout ? calloutRadius : Math.max(12, Math.min(cx, y) - 12);
  const g = { x: cx, y, outer: radius, inner: radius * s.ratio };
  const visible = s.shown.length;
  if (visible) {
    s.geometry = g;
    // An interior boundary means at least two slices occupy visible angles.
    const seam = s.ends.some((end) => end > 0 && end < TURN);
    // Both paths touching a seam use the same serialized endpoints.
    const edge: string[] = [];
    sectors(s, (i, from, to) => {
      // data-series lets legend() toggle and emphasise a slice like any other series mark.
      paint(sliceKey(s, i), "path", {
        d: sectorPath(g, g.inner, g.outer, from, to, edge),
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
  } else
    paint(
      -5,
      "text",
      { x: width / 2, y, "text-anchor": "middle" },
      n ? "No positive values" : "No data",
    );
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
      paintLabel(
        paint,
        key,
        i,
        left + 16,
        ry,
        fitRow(sliceText(s, sliceOf(s, i)), width - left - 22),
        null,
      );
    }
  } else if (callout && visible) calloutLabels(s, g, width, height, paint, sides);
  else if (mode !== "none" && legendHidden !== false && visible && g.outer - g.inner >= 16) {
    // Mid-ring leaves the most room for a horizontal label in a ring; a pie has more width further out.
    const at = g.inner + (g.outer - g.inner) * (g.inner ? 0.5 : 0.65);
    sectors(s, (i, from, to) => {
      const [lx, ly] = polarPoint(g, at, (from + to) / 2);
      const chord = 2 * at * Math.sin(Math.min(to - from, Math.PI) / 2);
      // Seven estimated pixels per code point and at most two code units per point make
      // the chord a conservative prefix limit, even if it cuts a surrogate pair.
      const label = sliceOf(s, i).label.slice(0, chord);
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
      paintLabel(
        paint,
        sliceKey(s, i),
        i,
        lx,
        ly,
        text,
        "middle",
        ink ?? "var(--axylo-text, currentColor)",
        !ink,
      );
    });
  }
  // Not an axylo-slice-label, so the entrance animation keeps its slice-label timing to the slice names.
  const centre = (s.options as DonutOptions).centerLabel;
  if (centre && visible && g.inner >= 32) {
    const value = typeof centre === "string" ? centre : centre.value;
    const subtitle = typeof centre !== "string" && centre.subtitle;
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
  marks.finish(g);
  // Legend items are refreshed by the shell's render event, after the driver has drawn. Auto labels
  // must follow a visibility change from that refresh without waiting for a later resize.
  if (legend && visible && dirty & DIRTY_DATA) {
    queueMicrotask(() => {
      if (
        marks.revision === g &&
        legend.hidden !== legendHidden &&
        svg.parentNode?.parentNode === legend.parentNode
      )
        polarRender(s, env, svg, DIRTY_SIZE);
    });
  }
}

type CalloutRow = [index: number, angle: number, desiredY: number];

/**
 * Elbow leaders to `name · share` text beside the circle, relaxed per side so rows sit at least 15 px apart.
 * A row pushed level with the circle moves its elbow out to the circle's edge at that height, so neither the
 * text nor its shelf lies over the slices.
 */
function calloutLabels(
  s: PolarState<PolarOptions>,
  g: Geometry,
  width: number,
  height: number,
  paint: Paint,
  sides: CalloutRow[][],
): void {
  const reach = g.outer + 14;
  for (const [k, rows] of sides.entries()) {
    const side = k ? 1 : -1;
    const place = labelRows(rows.length, 15, 8, height - 8);
    for (const [i, angle, desired] of rows.sort((a, b) => a[2] - b[2])) {
      const y = place(desired);
      const [x0, y0] = polarPoint(g, g.outer + 3, angle),
        // The farther of the slice's own point and the circle's edge at this height (NaN || 0 above or below it).
        x1 =
          g.x +
          side *
            reach *
            Math.max(side * Math.sin(angle), (1 - ((y - g.y) / reach) ** 2) ** 0.5 || 0);
      const tx = x1 + side * 13,
        p = sliceOf(s, i),
        // A slice with no name reads as its share alone, never as a separator with nothing before it.
        share = (p.label ? " · " : "") + s.percents.format(p.share);
      const key = sliceKey(s, i);
      paint(key + 3, "path", {
        d: `M${x0},${y0}L${x1},${y}L${x1 + side * 10},${y}`,
        fill: "none",
        stroke: MUTED_INK,
        class: "axylo-leader",
        "data-series": i,
      });
      // The name gives way first, so the share always stays readable at the end of the row.
      const room = Math.max(7, (side > 0 ? width - tx : tx) - 4 - share.length * 7);
      paintLabel(paint, key, i, tx, y, fitRow(p.label, room) + share, side > 0 ? "start" : "end");
    }
  }
}

// 12 px text at about 7 px per character; a middle ellipsis keeps the value and share at the row's end.
// 12 px text at about 7 px per character; a middle ellipsis keeps the value and share at the row's end.
const fitRow = (text: string, pixels: number): string => {
  const n = Math.floor(pixels / 7),
    head = n >> 1;
  return text.length <= n
    ? text
    : n > 1
      ? text.slice(0, head) + "\u2026" + text.slice(text.length - n + head + 1)
      : "\u2026";
};
const paintOf = (s: PolarState<PolarOptions>, i: number): string => s.slices[i]?.color ?? color(i);
// Slice labels are 12 px text: about 7 px per character, 4 px of padding each side, 7 px above and below centre.

/** Whether a label box centred on (x, y) stays inside the slice's ring sector, so it never spills onto the page. */
function inRing(g: Geometry, from: number, to: number, x: number, y: number, w: number): boolean {
  for (let dx = -1; dx <= 1; dx++)
    for (let dy = -1; dy <= 1; dy++) {
      const [r, a] = toPolar(g, x + (dx * w) / 2, y + dy * 7, 0);
      if (r < g.inner + 1 || r > g.outer - 1 || !angleWithin(a, from, to)) return false;
    }
  return true;
}

/** The label, or its longest ellipsized prefix that fits and is at least 28 px wide; null leaves the slice bare. */
function fitSlice(label: string, fits: (width: number) => boolean): string | null {
  const chars = Array.from(label);
  if (fits(chars.length * 7 + 8)) return label;
  // Once trailing whitespace is popped, test that prefix only once and join only the winner.
  while (chars.length > 2) {
    chars.pop();
    if (chars[chars.length - 1]!.trimEnd() && fits(chars.length * 7 + 15))
      return chars.join("") + "\u2026";
  }
  return null;
}
export function polarSummary(s: PolarState<PolarOptions>): string {
  const label = s.options.label ?? (s.kind === "pie" ? "Pie chart" : "Donut chart");
  const entries: string[] = [];
  for (let i = 0, n = sliceCount(s); i < n; i++) entries.push(sliceText(s, sliceOf(s, i)));
  const count = s.shown.length
    ? `${s.shown.length} drawn slices`
    : entries.length
      ? "No positive values"
      : "No data";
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
  const { geometry: g, ends } = s;
  if (!g || !ends.length) return { hit: noHit };
  return {
    hit(x, y) {
      const [radius, angle] = toPolar(g, x, y, 0);
      if (radius < g.inner || radius > g.outer) return null;
      let rank = 0;
      while (rank < ends.length - 1 && ends[rank]! <= angle) rank++;
      return { index: s.shown[rank]!, distance: 0 };
    },
  };
}

function sliceGeometry<T>(
  s: PolarState<PolarOptions>,
  index: number,
  draw: (g: Geometry, from: number, to: number) => T,
): T | null {
  const g = s.geometry;
  if (!g) return null;
  const rank = s.shown.indexOf(index);
  const from = s.ends[rank - 1] ?? 0,
    to = s.ends[rank]!;
  return to > from ? draw(g, from, to) : null;
}
export function polarFocusCoords(s: PolarState<PolarOptions>, index: number): FocusCoords | null {
  return sliceGeometry(s, index, (g, from, to) =>
    polarFocus(g, (g.inner + g.outer) / 2, (from + to) / 2),
  );
}
export function polarHoverPath(s: PolarState<PolarOptions>, index: number): string | null {
  return sliceGeometry(s, index, (g, from, to) => sectorPath(g, g.inner, g.outer, from, to));
}
export const polarKeyOf = (s: PolarState<PolarOptions>, index: number): SyncKey | null =>
  inRange(index, sliceCount(s))
    ? index === s.slices.length
      ? "Other"
      : s.slices[index]!.label
    : null;
export const polarResolveKey = (s: PolarState<PolarOptions>, key: SyncKey): number => {
  if (typeof key !== "string") return -1;
  const i = s.slices.findIndex((x) => x.label === key);
  return i >= 0 ? i : s.other && (key === "Other" || key === s.other.label) ? s.slices.length : -1;
};

export const donutDriver: TableDriver<DonutOptions, PolarState<DonutOptions>, DonutSlice> = {
  cssTheme: true,
  adoptSvg: adoptPolar,
  preservesOverlay: true,
  kind: "donut",
  defaultLookupMode: "nearest",
  prepare: (options, sink) =>
    wrapPrepared(preparePolar(options, sink, options.innerRadiusRatio ?? 0.58, "donut")),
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
