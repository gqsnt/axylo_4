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
import { fitTick } from "./cartesian-core.js";
import { color, inRange, navigateIndex, noHit, pageOf, report, svgChild, type BasicOptions } from "./basic-core.js";
import { BG_INK, TURN, angleWithin, beginSvg, circleGeom, dotFocus, edgeKeyOf, edgeResolveKey, finite, indexNodes, numberFormat, percentFormat, polarFocus, polarPoint, polarXY, readOf, sectorPath, toPolar, wrapPrepared, type Centre } from "./polar-core.js";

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
  readonly ids: readonly string[];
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
  /** Centre and radii once rendered. */
  geometry: (Centre & { readonly inner: number; readonly outer: number }) | null;
}

const bad = (sink: DiagnosticSink, code: "AX100" | "AX103" | "AX120" | "AX199", field: string, index: number, message: string): null => {
  report(sink, { code, severity: "error", field, index }, message);
  return null;
};

export function prepareChord(options: ChordOptions, sink: DiagnosticSink): ChordState | null {
  let ids: string[], labels: string[], colors: (string | undefined)[], flow: Float64Array;
  const check = (v: number, field: string, i: number): boolean =>
    finite(v)
      ? v < 0
        ? (bad(sink, "AX120", field, i, __DEV__ ? "Chord flows cannot be negative." : ""), false)
        : true
      : (bad(sink, "AX103", field, i, __DEV__ ? "Chord flows must be finite numbers." : ""), false);
  if (!!options.matrix === !!options.links || (options.matrix && !Array.isArray(options.matrix)) || (options.links && !Array.isArray(options.links)))
    return bad(sink, "AX100", "matrix", -1, __DEV__ ? "A chord diagram takes either a matrix or a link list, not both." : "");
  if (options.matrix) {
    const rows = options.matrix, n = rows.length;
    if (options.labels && options.labels.length !== n)
      return bad(sink, "AX100", "labels", -1, __DEV__ ? "The chord matrix needs one label per row." : "");
    labels = Array.from({ length: n }, (_, i) => options.labels?.[i] ?? `Group ${i + 1}`);
    ids = labels;
    colors = Array.from({ length: n }, (_, i) => options.colors?.[i]);
    flow = new Float64Array(n * n);
    for (let i = 0; i < n; i++) {
      const row = rows[i]!;
      if (row.length !== n) return bad(sink, "AX100", "matrix", i, __DEV__ ? "The chord matrix must be square." : "");
      for (let j = 0; j < n; j++) {
        if (!check(row[j]!, "matrix", i * n + j)) return null;
        flow[i * n + j] = row[j]!;
      }
    }
  } else {
    const links = options.links ?? [], idx = indexNodes(options.nodes, links);
    ({ ids, labels, colors } = idx);
    const n = labels.length;
    flow = new Float64Array(n * n);
    for (let i = 0; i < links.length; i++) {
      const l = links[i]!;
      if (!check(l.value, "links", i)) return null;
      const s = idx.resolve(l.source), t = idx.resolve(l.target);
      if (s < 0 || t < 0) return bad(sink, "AX199", "links", i, __DEV__ ? "A chord link names a group that does not exist." : "");
      flow[s * n + t]! += l.value;
    }
  }
  const n = labels.length, outTotal = new Float64Array(n), inTotal = new Float64Array(n), size = new Float64Array(n);
  let total = 0, peak = 0, arcTotal = 0;
  for (let i = 0; i < n * n; i++) peak = Math.max(peak, flow[i]!);
  for (let i = 0; i < n; i++)
    for (let j = 0; j < n; j++) {
      const v = flow[i * n + j]!, w = peak > 0 ? v / peak : 0;
      outTotal[i]! += v;
      inTotal[j]! += v;
      size[i]! += w;
      size[j]! += w;
      total += v;
    }
  if (!finite(total)) return bad(sink, "AX103", "matrix", -1, __DEV__ ? "The total chord flow overflows." : "");
  if (!(total > 0)) return bad(sink, "AX120", "matrix", -1, __DEV__ ? "A chord diagram needs a positive total flow." : "");
  for (let i = 0; i < n; i++) arcTotal += size[i]!;
  const pairIndex = new Int32Array(n * n).fill(-1), pairList: number[] = [];
  for (let i = 0; i < n; i++)
    for (let j = i; j < n; j++)
      if (flow[i * n + j]! + flow[j * n + i]! > 0) ((pairIndex[i * n + j] = pairList.length >> 1), pairList.push(i, j));
  const pairs = Int32Array.from(pairList), count = pairs.length >> 1;
  const padInput = options.padAngle ?? 0.04;
  const pad = Math.min(finite(padInput) && padInput >= 0 ? padInput : 0.04, TURN / (2 * n)), span = TURN - n * pad;
  const groupAngle = new Float64Array(n * 2), chordAngle = new Float64Array(count * 4);
  let at = 0, last = -1;
  for (let i = 0; i < n; i++) {
    groupAngle[i * 2] = at;
    let sub = at;
    for (let j = 0; j < n; j++) {
      const c = pairIndex[i <= j ? i * n + j : j * n + i]!;
      if (c < 0) continue;
      const w = (i === j ? 2 * flow[i * n + i]! : flow[i * n + j]! + flow[j * n + i]!) / peak;
      const end = sub + (w / arcTotal) * span, b = c * 4;
      if (i === j) {
        const mid = sub + (w / 2 / arcTotal) * span;
        chordAngle[b] = sub;
        chordAngle[b + 1] = chordAngle[b + 2] = mid;
        chordAngle[b + 3] = end;
        last = b + 3;
      } else {
        const slot = b + (i < j ? 0 : 2);
        chordAngle[slot] = sub;
        chordAngle[slot + 1] = end;
        last = slot + 1;
      }
      sub = end;
    }
    if (i === n - 1) {
      const close = TURN - pad;
      if (last >= 0 && chordAngle[last] === sub) chordAngle[last] = close;
      sub = close;
    }
    groupAngle[i * 2 + 1] = sub;
    at = sub + pad;
  }
  return {
    options, ids, labels, colors, n, flow, outTotal, inTotal, pairs, total,
    values: numberFormat(options.locale), percents: percentFormat(options.locale),
    groupAngle, chordAngle, geometry: null,
  };
}

export function chordRibbonPath(cx: number, cy: number, r: number, s0: number, s1: number, t0: number, t1: number): string {
  const c = { x: cx, y: cy }, start = polarXY(c, r, s0), centre = `${cx},${cy}`, radius = `${r},${r}`;
  return `M${start}A${radius} 0 ${+(s1 - s0 > Math.PI)} 1 ${polarXY(c, r, s1)}Q${centre} ${polarXY(c, r, t0)}A${radius} 0 ${+(t1 - t0 > Math.PI)} 1 ${polarXY(c, r, t1)}Q${centre} ${start}Z`;
}

export function chordRender(s: ChordState, { width, height }: RenderEnv, svg: SVGSVGElement, dirty: number): void {
  if (!(dirty & 3) && s.geometry) return;
  s.geometry = null;
  if (!beginSvg(svg, width, height) || !s.n) return;
  // Side labels need horizontal room from the longest label, capped so the ring keeps most of the space.
  let longest = 0;
  for (const label of s.labels) longest = Math.max(longest, label.length);
  const outer = Math.min(Math.min(width, height) / 2 - 40, width / 2 - Math.min(Math.max(40, longest * 6.5 + 16), width * 0.2));
  if (!(outer > 0)) return;
  const ratio = s.options.innerRadiusRatio, inner = outer * (finite(ratio) && ratio > 0 && ratio < 1 ? ratio : 0.9);
  const cx = width / 2, cy = height / 2, c = { x: cx, y: cy };
  s.geometry = { x: cx, y: cy, inner, outer };
  const g = s.groupAngle, a = s.chordAngle;
  for (let k = 0; k < s.pairs.length >> 1; k++) {
    const i = s.pairs[k * 2]!, paint = s.colors[i] ?? color(i), o = k * 4;
    svgChild(svg, "path", {
      d: chordRibbonPath(cx, cy, inner, a[o]!, a[o + 1]!, a[o + 2]!, a[o + 3]!),
      class: "axylo-ribbon axylo-area", "data-index": s.n + k, "data-source": i, "data-target": s.pairs[k * 2 + 1]!, fill: paint, "fill-opacity": 0.55, stroke: paint, "stroke-width": 0.5,
    });
  }
  for (let i = 0; i < s.n; i++) {
    const from = g[i * 2]!, to = g[i * 2 + 1]!;
    if (to > from)
      svgChild(svg, "path", {
        d: sectorPath(c, inner, outer, from, to), class: "axylo-arc axylo-slice", "fill-rule": "evenodd",
        "data-index": i, fill: s.colors[i] ?? color(i), stroke: BG_INK,
      });
    const mid = (from + to) / 2, [x, y] = polarPoint(c, outer + 8, mid);
    const right = mid < Math.PI;
    svgChild(svg, "text", { x, y: Math.min(height - 8, Math.max(8, y)), "dominant-baseline": "middle", "text-anchor": right ? "start" : "end", class: "axylo-slice-label axylo-text-halo" }, fitTick(s.labels[i]!, right ? width - x - 4 : x - 4));
  }
}

function pointOf(s: ChordState, index: number): ChordPoint {
  if (index < s.n)
    return { index, kind: "group", label: s.labels[index]!, value: s.outTotal[index]!, reverse: s.inTotal[index]!, share: s.outTotal[index]! / s.total };
  const k = index - s.n, i = s.pairs[k * 2]!, j = s.pairs[k * 2 + 1]!, value = s.flow[i * s.n + j]!, reverse = i === j ? 0 : s.flow[j * s.n + i]!;
  return { index, kind: "chord", label: `${s.labels[i]} ↔ ${s.labels[j]}`, value, reverse, source: s.labels[i]!, target: s.labels[j]!, share: (value + reverse) / s.total };
}
const text = (s: ChordState, p: ChordPoint): string =>
  p.kind === "group"
    ? `${p.label}: outgoing ${s.values.format(p.value)}, incoming ${s.values.format(p.reverse)}`
    : p.source === p.target
      ? `${p.source} → ${p.target}: ${s.values.format(p.value)}`
      : `${p.source} → ${p.target}: ${s.values.format(p.value)}, ${p.target} → ${p.source}: ${s.values.format(p.reverse)}`;

export function chordSummary(s: ChordState): string {
  return `${s.options.label ?? "Chord diagram"}: ${s.n} groups, ${s.pairs.length >> 1} chords, total flow ${s.values.format(s.total)}.`;
}
export const chordRead = (s: ChordState, index: number): KeyboardReading<ChordPoint> | null =>
  readOf(s.n + (s.pairs.length >> 1), index, s, pointOf, text);
export const chordNavigate = (s: ChordState, index: number, key: NavigationKey): number =>
  navigateIndex(s.n + (s.pairs.length >> 1), index, key);
export function chordTable(s: ChordState, page: number, size: number, format?: NumberText): TablePage {
  return pageOf(["Source", "Target", "Value", "Reverse"], s.pairs.length >> 1, page, size, (k) => {
    const p = pointOf(s, s.n + k), f = format ?? ((v: number) => s.values.format(v));
    return [p.source!, p.target!, f(p.value), f(p.reverse)];
  });
}
export function chordLookup(s: ChordState): LookupIndex {
  const f = s.geometry;
  if (!f) return { hit: noHit };
  const { inner, outer } = f;
  return {
    hit(x, y) {
      const [r, angle] = toPolar(f, x, y, 0);
      if (r > outer) return null;
      if (r >= inner) {
        for (let i = 0; i < s.n; i++) {
          const a = s.groupAngle[i * 2]!, b = s.groupAngle[i * 2 + 1]!;
          if (b > a && angleWithin(angle, a, b)) return { index: i, distance: 0 };
        }
        return null;
      }
      const a = s.chordAngle;
      for (let k = 0; k < s.pairs.length >> 1; k++) {
        const o = k * 4;
        if ((a[o + 1]! > a[o]! && angleWithin(angle, a[o]!, a[o + 1]!)) || (a[o + 3]! > a[o + 2]! && angleWithin(angle, a[o + 2]!, a[o + 3]!)))
          return { index: s.n + k, distance: inner - r };
      }
      return null;
    },
  };
}

export const chordDriver: TableDriver<ChordOptions, ChordState, ChordPoint> = {
  cssTheme: true,
  kind: "chord",
  defaultLookupMode: "nearest",
  prepare: (options, sink) => wrapPrepared(prepareChord(options, sink)),
  measureAndRender: chordRender,
  summary: chordSummary,
  readPoint: chordRead,
  navigate: chordNavigate,
  table: chordTable,
  createLookup: chordLookup,
  geometry: circleGeom,
  focusCoords(s, index) {
    const f = s.geometry;
    if (!f || !inRange(index, s.n + (s.pairs.length >> 1))) return null;
    if (index < s.n) {
      const from = s.groupAngle[index * 2]!, to = s.groupAngle[index * 2 + 1]!;
      return to > from ? polarFocus(f, (f.inner + f.outer) / 2, (from + to) / 2, 6) : null;
    }
    const k = (index - s.n) * 4, a = s.chordAngle;
    if (!(a[k + 1]! > a[k]! || a[k + 3]! > a[k + 2]!)) return null;
    const [x1, y1] = polarPoint(f, f.inner, (a[k]! + a[k + 1]!) / 2), [x2, y2] = polarPoint(f, f.inner, (a[k + 2]! + a[k + 3]!) / 2);
    return dotFocus((x1 + x2) / 4 + f.x / 2, (y1 + y2) / 4 + f.y / 2);
  },
  keyOf: edgeKeyOf,
  resolveKey: edgeResolveKey,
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
