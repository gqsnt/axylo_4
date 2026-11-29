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
import { TURN, angleWithin, finite, numberFormat, percentFormat, polarPoint, sectorPath, toPolar } from "./polar-core.js";

export interface ChordLink {
  /** A string is a node id; a number is a node index. With `nodes` omitted, every reference is an id (numbers as `String(n)`). */
  readonly source: string | number;
  readonly target: string | number;
  readonly value: number;
}
interface ChordBaseOptions extends BasicOptions {
  /** Gap after each group, radians; default 0.04. */
  readonly padAngle?: number;
  readonly innerRadiusRatio?: number;
  readonly locale?: string;
}
export interface ChordMatrixOptions extends ChordBaseOptions {
  readonly labels: readonly string[];
  /** Row i, column j is the directed flow from group i to group j; the diagonal is self-flow. */
  readonly matrix: readonly (readonly number[])[];
  readonly colors?: readonly string[];
  readonly nodes?: never;
  readonly links?: never;
}
export interface ChordLinksOptions extends ChordBaseOptions {
  readonly nodes?: readonly (string | { readonly id: string; readonly label?: string; readonly color?: string })[];
  readonly links: readonly ChordLink[];
  readonly labels?: never;
  readonly matrix?: never;
  readonly colors?: never;
}
export type ChordOptions = ChordMatrixOptions | ChordLinksOptions;
export interface ChordPoint {
  readonly index: number;
  readonly kind: "group" | "chord";
  readonly label: string;
  /** Groups: outgoing total; chords: flow from source to target. */
  readonly value: number;
  /** Groups: incoming total; chords: flow from target back to source (0 for self-flow, which is counted once). */
  readonly reverse: number;
  readonly source?: string;
  readonly target?: string;
  readonly share: number;
}
interface ChordState {
  readonly options: ChordOptions;
  readonly labels: readonly string[];
  readonly colors: readonly (string | undefined)[];
  readonly n: number;
  /** Row-major directed flows. */
  readonly flow: Float64Array;
  readonly outTotal: Float64Array;
  readonly inTotal: Float64Array;
  /** Chord endpoints: group i, group j with i ≤ j. */
  readonly pairs: Int32Array;
  readonly total: number;
  readonly values: { format(value: number): string };
  readonly percents: { format(value: number): string };
  /** Group [from, to] per group, then chord [s0, s1, t0, t1] per chord, in radians from 12 o'clock. */
  readonly groupAngle: Float64Array;
  readonly chordAngle: Float64Array;
  /** cx, cy, inner, outer once rendered. */
  frame: Float64Array | null;
}

const bad = (sink: DiagnosticSink, code: "AX100" | "AX103" | "AX120" | "AX199", field: string, index: number, message: string): null => {
  report(sink, { code, severity: "error", field, index }, message);
  return null;
};

export function prepareChord(options: ChordOptions, sink: DiagnosticSink): ChordState | null {
  const labels: string[] = [];
  const colors: (string | undefined)[] = [];
  let flow: Float64Array;
  const check = (v: number, field: string, i: number): boolean =>
    finite(v)
      ? v < 0
        ? (bad(sink, "AX120", field, i, __DEV__ ? "Chord flows cannot be negative." : "") ?? false)
        : true
      : (bad(sink, "AX103", field, i, __DEV__ ? "Chord flows must be finite numbers." : "") ??
        false);
  // Matrix and link-list input are exclusive: mixing them or giving neither is ambiguous, so reject rather than guess.
  if (
    !!options.matrix === !!options.links ||
    (options.matrix && !Array.isArray(options.matrix)) ||
    (options.links && !Array.isArray(options.links))
  )
    return bad(
      sink,
      "AX100",
      "matrix",
      -1,
      __DEV__ ? "A chord diagram takes either a matrix or a link list, not both." : "",
    );
  if (options.matrix) {
    const rows = options.matrix,
      n = rows.length;
    for (let i = 0; i < n; i++)
      (labels.push(options.labels?.[i] ?? `Group ${i + 1}`), colors.push(options.colors?.[i]));
    if (options.labels && options.labels.length !== n)
      return bad(
        sink,
        "AX100",
        "labels",
        -1,
        __DEV__ ? "The chord matrix needs one label per row." : "",
      );
    flow = new Float64Array(n * n);
    for (let i = 0; i < n; i++) {
      const row = rows[i]!;
      if (row.length !== n)
        return bad(sink, "AX100", "matrix", i, __DEV__ ? "The chord matrix must be square." : "");
      for (let j = 0; j < n; j++) {
        if (!check(row[j]!, "matrix", i * n + j)) return null;
        flow[i * n + j] = row[j]!;
      }
    }
  } else {
    const links = options.links ?? [],
      given = options.nodes,
      ids = new Map<string, number>();
    const add = (id: string, label?: string, paint?: string): void => {
      if (ids.has(id)) return;
      ids.set(id, labels.length);
      labels.push(label ?? id);
      colors.push(paint);
    };
    if (given) for (const g of given) typeof g === "string" ? add(g) : add(g.id, g.label, g.color);
    else for (const l of links) (add(String(l.source)), add(String(l.target)));
    const n = labels.length;
    const resolve = (ref: string | number): number =>
      given && typeof ref === "number"
        ? Number.isInteger(ref) && ref >= 0 && ref < n
          ? ref
          : -1
        : (ids.get(String(ref)) ?? -1);
    flow = new Float64Array(n * n);
    for (let i = 0; i < links.length; i++) {
      const l = links[i]!;
      if (!check(l.value, "links", i)) return null;
      const s = resolve(l.source),
        t = resolve(l.target);
      if (s < 0 || t < 0)
        return bad(
          sink,
          "AX199",
          "links",
          i,
          __DEV__ ? "A chord link names a group that does not exist." : "",
        );
      flow[s * n + t] = flow[s * n + t]! + l.value;
    }
  }
  const n = labels.length;
  const outTotal = new Float64Array(n),
    inTotal = new Float64Array(n),
    size = new Float64Array(n);
  let total = 0,
    peak = 0;
  for (let i = 0; i < n * n; i++) peak = Math.max(peak, flow[i]!);
  for (let i = 0; i < n; i++)
    for (let j = 0; j < n; j++) {
      const v = flow[i * n + j]!;
      outTotal[i] = outTotal[i]! + v;
      inTotal[j] = inTotal[j]! + v;
      // Perimeter weight is normalized by the largest entry so 1e308 cannot overflow; self-flow needs two end spans.
      const w = peak > 0 ? v / peak : 0;
      size[i] = size[i]! + w;
      size[j] = size[j]! + w;
      total += v;
    }
  if (!Number.isFinite(total))
    return bad(sink, "AX103", "matrix", -1, __DEV__ ? "The total chord flow overflows." : "");
  if (!(total > 0))
    return bad(
      sink,
      "AX120",
      "matrix",
      -1,
      __DEV__ ? "A chord diagram needs a positive total flow." : "",
    );
  let arcTotal = 0;
  for (let i = 0; i < n; i++) arcTotal += size[i]!;
  // Each unordered pair is indexed once so allocation stays O(n²) on dense matrices.
  const pairIndex = new Int32Array(n * n).fill(-1);
  const pairList: number[] = [];
  for (let i = 0; i < n; i++)
    for (let j = i; j < n; j++)
      if (flow[i * n + j]! + flow[j * n + i]! > 0)
        ((pairIndex[i * n + j] = pairList.length / 2), pairList.push(i, j));
  const pairs = Int32Array.from(pairList),
    count = pairs.length / 2;
  const padInput = options.padAngle ?? 0.04;
  const pad = Math.min(finite(padInput) && padInput >= 0 ? padInput : 0.04, TURN / (2 * n));
  const span = TURN - n * pad;
  const groupAngle = new Float64Array(n * 2),
    chordAngle = new Float64Array(count * 4);
  let at = 0,
    last = -1;
  for (let i = 0; i < n; i++) {
    groupAngle[i * 2] = at;
    let sub = at;
    // Sub-arcs run in order of the other group, so the partition is contiguous and conserves the group's flow.
    for (let j = 0; j < n; j++) {
      const c = pairIndex[i <= j ? i * n + j : j * n + i]!;
      // A tiny pair may normalize to zero yet still owns a (zero-width) span.
      if (c < 0) continue;
      const w =
        i === j ? 2 * (flow[i * n + i]! / peak) : (flow[i * n + j]! + flow[j * n + i]!) / peak;
      if (i === j) {
        // Self-flow gets distinct contiguous source and target spans.
        const mid = sub + (w / 2 / arcTotal) * span,
          end = sub + (w / arcTotal) * span;
        ((chordAngle[c * 4] = sub),
          (chordAngle[c * 4 + 1] = mid),
          (chordAngle[c * 4 + 2] = mid),
          (chordAngle[c * 4 + 3] = end));
        ((sub = end), (last = c * 4 + 3));
        continue;
      }
      const end = sub + (w / arcTotal) * span;
      const slot = i < j ? 0 : 2;
      chordAngle[c * 4 + slot] = sub;
      chordAngle[c * 4 + slot + 1] = end;
      ((sub = end), (last = c * 4 + slot + 1));
    }
    // Close the partition explicitly: the last arc plus the final gap ends exactly at TURN.
    if (i === n - 1) {
      const close = TURN - pad;
      if (last >= 0 && chordAngle[last] === sub) chordAngle[last] = close;
      sub = close;
    }
    groupAngle[i * 2 + 1] = sub;
    at = sub + pad;
  }
  return {
    options,
    labels,
    colors,
    n,
    flow,
    outTotal,
    inTotal,
    pairs,
    total,
    values: numberFormat(options.locale),
    percents: percentFormat(options.locale),
    groupAngle,
    chordAngle,
    frame: null,
  };
}

function ribbonPoint(cx: number, cy: number, r: number, angle: number): string {
  return `${cx + Math.sin(angle) * r},${cy - Math.cos(angle) * r}`;
}

export function chordRibbonPath(
  cx: number,
  cy: number,
  r: number,
  s0: number,
  s1: number,
  t0: number,
  t1: number,
): string {
  // Match the ring's full-precision endpoints so small spans stay distinct.
  const start = ribbonPoint(cx, cy, r, s0),
    centre = `${cx},${cy}`,
    radius = `${r},${r}`;
  return `M${start}A${radius} 0 ${+(s1 - s0 > Math.PI)} 1 ${ribbonPoint(cx, cy, r, s1)}Q${centre} ${ribbonPoint(cx, cy, r, t0)}A${radius} 0 ${+(t1 - t0 > Math.PI)} 1 ${ribbonPoint(cx, cy, r, t1)}Q${centre} ${start}Z`;
}

export function chordRender(s: ChordState, { width, height }: RenderEnv, svg: SVGSVGElement, dirty: number): void {
  if (!(dirty & 3) && s.frame) return;
  clearSvg(svg);
  s.frame = null;
  if (!(width > 0 && height > 0 && Number.isFinite(width + height)) || !s.n) return;
  svg.setAttribute("viewBox", `0 0 ${width} ${height}`);
  const outer = Math.min(width, height) / 2 - 40;
  if (!(outer > 0)) return;
  const ratio = s.options.innerRadiusRatio,
    inner = outer * (finite(ratio) && ratio > 0 && ratio < 1 ? ratio : 0.9),
    cx = width / 2,
    cy = height / 2,
    c = { x: cx, y: cy };
  s.frame = Float64Array.of(cx, cy, inner, outer);
  const g = s.groupAngle,
    a = s.chordAngle;
  for (let k = 0; k < s.pairs.length / 2; k++) {
    const i = s.pairs[k * 2]!,
      paint = s.colors[i] ?? color(i);
    svgChild(svg, "path", {
      d: chordRibbonPath(cx, cy, inner, a[k * 4]!, a[k * 4 + 1]!, a[k * 4 + 2]!, a[k * 4 + 3]!),
      class: "axylo-ribbon axylo-area",
      "data-index": s.n + k,
      fill: paint,
      "fill-opacity": 0.55,
      stroke: paint,
      "stroke-width": 0.5,
    });
  }
  for (let i = 0; i < s.n; i++) {
    const from = g[i * 2]!,
      to = g[i * 2 + 1]!;
    if (to > from)
      svgChild(svg, "path", {
        d: sectorPath(c, inner, outer, from, to),
        class: "axylo-arc axylo-slice",
        "fill-rule": "evenodd",
        "data-index": i,
        fill: s.colors[i] ?? color(i),
        stroke: "var(--axylo-background, var(--axylo-default-background, #fff))",
      });
    const mid = (from + to) / 2,
      [x, y] = polarPoint(c, outer + 8, mid);
    svgChild(svg, "text", {
      x,
      y,
      "dominant-baseline": "middle",
      "text-anchor": mid < Math.PI ? "start" : "end",
      class: "axylo-slice-label",
    }).textContent = s.labels[i]!;
  }
}

function pointOf(s: ChordState, index: number): ChordPoint {
  if (index < s.n)
    return { index, kind: "group", label: s.labels[index]!, value: s.outTotal[index]!, reverse: s.inTotal[index]!, share: s.outTotal[index]! / s.total };
  const k = index - s.n,
    i = s.pairs[k * 2]!,
    j = s.pairs[k * 2 + 1]!,
    value = s.flow[i * s.n + j]!,
    reverse = i === j ? 0 : s.flow[j * s.n + i]!;
  return { index, kind: "chord", label: `${s.labels[i]} ↔ ${s.labels[j]}`, value, reverse, source: s.labels[i]!, target: s.labels[j]!, share: (value + reverse) / s.total };
}
const text = (s: ChordState, p: ChordPoint): string =>
  p.kind === "group"
    ? `${p.label}: outgoing ${s.values.format(p.value)}, incoming ${s.values.format(p.reverse)}`
    : p.source === p.target
      ? `${p.source} → ${p.target}: ${s.values.format(p.value)}`
      : `${p.source} → ${p.target}: ${s.values.format(p.value)}, ${p.target} → ${p.source}: ${s.values.format(p.reverse)}`;

export function chordSummary(s: ChordState): string {
  const label = s.options.label ?? "Chord diagram";
  return `${label}: ${s.n} groups, ${s.pairs.length / 2} chords, total flow ${s.values.format(s.total)}.`;
}
export function chordRead(s: ChordState, index: number): KeyboardReading<ChordPoint> | null {
  if (!Number.isInteger(index) || index < 0 || index >= s.n + s.pairs.length / 2) return null;
  const point = pointOf(s, index);
  return { index, point, text: text(s, point) };
}
export function chordNavigate(s: ChordState, index: number, key: NavigationKey): number {
  return navigateIndex(s.n + s.pairs.length / 2, index, key);
}
export function chordTable(s: ChordState, page: number, size: number, format?: NumberText): TablePage {
  return pageOf(["Source", "Target", "Value", "Reverse"], s.pairs.length / 2, page, size, (k) => {
    const p = pointOf(s, s.n + k),
      f = format ?? ((v: number) => s.values.format(v));
    return [p.source!, p.target!, f(p.value), f(p.reverse)];
  });
}
/** Outer ring by (r, θ) against the group arcs; inside the ring, the chord whose sub-arc holds the angle. */
export function chordLookup(s: ChordState): LookupIndex {
  const f = s.frame;
  if (!f) return { hit: noHit };
  const c = { x: f[0]!, y: f[1]! },
    inner = f[2]!,
    outer = f[3]!;
  return {
    hit(x, y) {
      const [r, angle] = toPolar(c, x, y, 0);
      if (r > outer) return null;
      if (r >= inner) {
        for (let i = 0; i < s.n; i++) {
          const a = s.groupAngle[i * 2]!,
            b = s.groupAngle[i * 2 + 1]!;
          if (b > a && angleWithin(angle, a, b)) return { index: i, distance: 0 };
        }
        return null;
      }
      const a = s.chordAngle;
      for (let k = 0; k < s.pairs.length / 2; k++)
        if ((a[k * 4 + 1]! > a[k * 4]! && angleWithin(angle, a[k * 4]!, a[k * 4 + 1]!)) || (a[k * 4 + 3]! > a[k * 4 + 2]! && angleWithin(angle, a[k * 4 + 2]!, a[k * 4 + 3]!)))
          return { index: s.n + k, distance: inner - r };
      return null;
    },
  };
}

export const chordDriver: TableDriver<ChordOptions, ChordState, ChordPoint> = {
  cssTheme: true,
  kind: "chord",
  prepare(options, sink) {
    const state = prepareChord(options, sink);
    return state ? { ok: true, dirty: 31, state } : { ok: false };
  },
  measureAndRender: chordRender,
  summary: chordSummary,
  readPoint: chordRead,
  navigate: chordNavigate,
  table: chordTable,
  createLookup: chordLookup,
};

export type ChordHost = ShellHost<ChordOptions, ChordPoint>;
type ChordFeature = AnyFeature<ChordHost>;

export function chord<const Features extends readonly ChordFeature[]>(
  element: HTMLElement,
  options: ChordOptions,
  extra: Omit<MountOptions<ChordOptions, Features & FeatureIdCheck<Features>>, "options"> & {
    readonly features: Features & FeatureIdCheck<Features>;
  },
): ShellChart<ChordOptions, ChordPoint, CapabilitiesOf<Features>>;
export function chord<const Features extends readonly ChordFeature[] | undefined = undefined>(
  element: HTMLElement,
  options: ChordOptions,
  extra?: Omit<MountOptions<ChordOptions, Features & FeatureIdCheck<NonNullable<Features>>>, "options">,
): ShellChart<ChordOptions, ChordPoint>;
export function chord(
  element: HTMLElement,
  options: ChordOptions,
  extra?: Omit<MountOptions<ChordOptions, readonly ChordFeature[] | undefined>, "options">,
): ShellChart<ChordOptions, ChordPoint> {
  return mount(element, chordDriver, { ...extra, options });
}
