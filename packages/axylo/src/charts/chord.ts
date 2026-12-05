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
import type { NumberText, TableDriver } from "../shell/runtime.js";
import { fitTick } from "./cartesian-core.js";
import { color, inRange, navigateIndex, noHit, pageOf, report, type BasicOptions } from "./basic-core.js";
import { BG_INK, TURN, circleGeom, dotFocus, edgeKeyOf, edgeResolveKey, finite, indexNodes, isFullTurn, numberFormat, percentFormat, polarFocus, polarPoint, polarXY, readOf, sectorPath, toPolar, wrapPrepared, cursorPass, open, put, type Centre } from "./polar-core.js";
import { selectRank } from "./select.js";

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
  /** Forward and reverse flow per pair; a self-flow has zero reverse. */
  readonly flow: Float64Array;
  readonly outTotal: Float64Array;
  readonly inTotal: Float64Array;
  /** Chord endpoints: group i, group j with i ≤ j. */
  readonly pairs: Int32Array;
  /** Endpoint slots grouped by node, in ascending neighbour order. Self-links appear once. */
  readonly offsets: Int32Array;
  readonly endpoints: Int32Array;
  readonly visible: Int32Array | null;
  readonly sink: DiagnosticSink;
  readonly total: number;
  readonly values: { format(value: number): string };
  readonly percents: { format(value: number): string };
  /** Group [from, to] per group, then chord [s0, s1, t0, t1] per chord, in radians from 12 o'clock. */
  readonly groupAngle: Float64Array;
  readonly fullRingGroup: number;
  readonly chordAngle: Float64Array;
  /** Centre and radii once rendered. */
  geometry: (Centre & { readonly inner: number; readonly outer: number }) | null;
}

const bad = (sink: DiagnosticSink, code: "AX100" | "AX103" | "AX120" | "AX199", field: string, index: number, message: string): null => {
  report(sink, { code, severity: "error", field, index }, message);
  return null;
};

const RIBBON_CAP = 2000;

export function prepareChord(options: ChordOptions, sink: DiagnosticSink): ChordState | null {
  let ids: string[], labels: string[], colors: (string | undefined)[];
  const pairKeys: number[] = [];
  let valueAt: (i: number, j: number) => number;
  const check = (v: number, field: string, i: number): boolean =>
    finite(v)
      ? v < 0
        ? (bad(sink, "AX120", field, i, __DEV__ ? "Chord flows cannot be negative." : ""), false)
        : true
      : (bad(sink, "AX103", field, i, __DEV__ ? "Chord flows must be finite numbers." : ""), false);
  if (!!options.matrix === !!options.links || !Array.isArray(options.matrix || options.links))
    return bad(
      sink,
      "AX100",
      "matrix",
      -1,
      __DEV__ ? "A chord diagram takes either a matrix or a link list, not both." : "",
    );
  if (options.matrix) {
    const rows = options.matrix, n = rows.length;
    if (options.labels && options.labels.length !== n)
      return bad(sink, "AX100", "labels", -1, __DEV__ ? "The chord matrix needs one label per row." : "");
    labels = Array.from({ length: n }, (_, i) => options.labels?.[i] ?? `Group ${i + 1}`);
    ids = labels;
    colors = Array.from({ length: n }, (_, i) => options.colors?.[i]);
    valueAt = (i, j) => rows[i]![j]!;
    for (let i = 0; i < n; i++) {
      const row = rows[i]!;
      if (row?.length !== n) return bad(sink, "AX100", "matrix", i, __DEV__ ? "The chord matrix must be square." : "");
      for (let j = 0; j < n; j++) if (!check(row[j]!, "matrix", i * n + j)) return null;
    }
    for (let i = 0; i < n; i++)
      for (let j = i; j < n; j++)
        if (rows[i]![j]! > 0 || rows[j]![i]! > 0) pairKeys.push(i * n + j);
  } else {
    const links = options.links ?? [], idx = indexNodes(options.nodes, links);
    ({ ids, labels, colors } = idx);
    const n = labels.length;
    const directed = new Map<number, number>();
    valueAt = (i, j) => directed.get(i * n + j) ?? 0;
    for (let i = 0; i < links.length; i++) {
      const l = links[i]!;
      if (!check(l.value, "links", i)) return null;
      const s = idx.resolve(l.source), t = idx.resolve(l.target);
      if (s < 0 || t < 0) return bad(sink, "AX199", "links", i, __DEV__ ? "A chord link names a group that does not exist." : "");
      if (l.value === 0) continue;
      const key = s * n + t, reverse = t * n + s;
      const previous = directed.get(key);
      if (previous === undefined && !directed.has(reverse)) pairKeys.push(Math.min(key, reverse));
      directed.set(key, (previous ?? 0) + l.value);
    }
    pairKeys.sort((a, b) => a - b);
  }

  const n = labels.length, count = pairKeys.length;
  const pairs = new Int32Array(count * 2), flow = new Float64Array(count * 2);
  const offsets = new Int32Array(n + 1);
  let peak = 0;
  for (let k = 0; k < count; k++) {
    const key = pairKeys[k]!, i = Math.floor(key / n), j = key % n, slot = 2 * k;
    pairs[slot] = i;
    pairs[slot + 1] = j;
    flow[slot] = valueAt(i, j);
    flow[slot + 1] = i === j ? 0 : valueAt(j, i);
    peak = Math.max(peak, flow[slot]!, flow[slot + 1]!);
    offsets[i + 1]!++;
    if (i !== j) offsets[j + 1]!++;
  }
  for (let i = 0; i < n; i++) offsets[i + 1]! += offsets[i]!;
  const next = offsets.slice(0, n), endpoints = new Int32Array(offsets[n]!);
  for (let slot = 0; slot < pairs.length; slot += 2) {
    const i = pairs[slot]!, j = pairs[slot + 1]!;
    endpoints[next[i]!++] = slot;
    if (i !== j) endpoints[next[j]!++] = slot + 1;
  }
  const outTotal = new Float64Array(n), inTotal = new Float64Array(n), size = new Float64Array(n);
  let total = 0, arcTotal = 0;
  // Row-major accumulation keeps even floating-point sums identical across input forms.
  for (let i = 0; i < n; i++)
    for (let p = offsets[i]!; p < offsets[i + 1]!; p++) {
      const slot = endpoints[p]!, j = pairs[slot ^ 1]!, v = flow[slot]!, w = v / peak;
      outTotal[i]! += v;
      inTotal[j]! += v;
      size[i]! += w;
      size[j]! += w;
      total += v;
    }
  if (!finite(total)) return bad(sink, "AX103", "matrix", -1, __DEV__ ? "The total chord flow overflows." : "");
  if (!(total > 0)) return bad(sink, "AX120", "matrix", -1, __DEV__ ? "A chord diagram needs a positive total flow." : "");
  for (let i = 0; i < n; i++) arcTotal += size[i]!;
  const padInput = options.padAngle ?? 0.04;
  const pad = Math.min(finite(padInput) && padInput >= 0 ? padInput : 0.04, TURN / (2 * n)),
    span = TURN - n * pad;
  const groupAngle = new Float64Array(n * 2),
    chordAngle = new Float64Array(count * 4);
  let visible: Int32Array | null = null;
  if (count > RIBBON_CAP) {
    // All angle slots are written below, so their buffer can hold the pair indices first.
    const order = new Int32Array(chordAngle.buffer, 0, count);
    for (let k = 0; k < count; k++) order[k] = k;
    const weight = (k: number) => flow[k * 2]! + flow[k * 2 + 1]!;
    selectRank(order, RIBBON_CAP - 1, 0, count - 1, (a, b) => (weight(b) - weight(a) || a - b) < 0);
    // Selection resolves ties by original index. Sort only the retained indices for painting.
    visible = order.slice(0, RIBBON_CAP).sort();
  }
  let at = 0,
    lastGroup = n - 1,
    fullRingGroup = -1;
  while (offsets[lastGroup] === offsets[n]) lastGroup--;
  for (let i = 0; i < n; i++) {
    // Anchor trailing empty groups at the seam so rounding cannot give them a phantom span.
    if (i > lastGroup) at = TURN - (n - i) * pad;
    groupAngle[i * 2] = at;
    let sub = at;
    for (let p = offsets[i]!; p < offsets[i + 1]!; p++) {
      const slot = endpoints[p]!, self = pairs[slot ^ 1] === i, b = 2 * slot;
      const w = self ? 2 * (flow[slot]! / peak) : (flow[slot]! + flow[slot ^ 1]!) / peak;
      const end = i === lastGroup && p + 1 === offsets[i + 1] ? TURN - (n - i) * pad : sub + (w / arcTotal) * span;
      chordAngle[b] = sub;
      if (self) {
        const mid = sub + (w / 2 / arcTotal) * span;
        chordAngle[b + 1] = chordAngle[b + 2] = mid;
        chordAngle[b + 3] = end;
      } else chordAngle[b + 1] = end;
      sub = end;
    }
    groupAngle[i * 2 + 1] = sub;
    if (isFullTurn(at, sub)) fullRingGroup = i;
    at = sub + pad;
  }

  if (visible) {
    report(sink, { code: "AX132", severity: "hint", count: count - RIBBON_CAP }, __DEV__ ? "Only the largest chord ribbons are drawn. The table lists every flow." : "");
  }
  return {
    options, ids, labels, colors, n, flow, outTotal, inTotal, pairs, offsets, endpoints, visible, sink, total,
    values: numberFormat(options.locale), percents: percentFormat(options.locale),
    groupAngle, chordAngle, fullRingGroup, geometry: null,
  };
}

export function chordRibbonPath(cx: number, cy: number, r: number, s0: number, s1: number, t0: number, t1: number): string {
  const c = { x: cx, y: cy }, start = polarXY(c, r, s0), centre = `${cx},${cy}`, radius = `${r},${r}`;
  return `M${start}A${radius} 0 ${+(s1 - s0 > Math.PI)} 1 ${polarXY(c, r, s1)}Q${centre} ${polarXY(c, r, t0)}A${radius} 0 ${+(t1 - t0 > Math.PI)} 1 ${polarXY(c, r, t1)}Q${centre} ${start}Z`;
}

const ribbonOf = (f: Centre & { readonly inner: number }, a: Float64Array, o: number): string =>
  chordRibbonPath(f.x, f.y, f.inner, a[o]!, a[o + 1]!, a[o + 2]!, a[o + 3]!);

export function chordRender(s: ChordState, env: RenderEnv, svg: SVGSVGElement, dirty: number): void {
  cursorPass(chordDraw, s, env, svg, dirty);
}

function chordDraw(s: ChordState, { width, height }: RenderEnv, svg: SVGSVGElement, dirty: number): void {
  if (!(dirty & 3) && s.geometry) return;
  s.geometry = null;
  if (!open(svg, width, height) || !s.n) return;
  // Side labels need horizontal room from the longest label, capped so the ring keeps most of the space.
  let longest = 0;
  for (const label of s.labels) longest = Math.max(longest, label.length);
  const outer = Math.min(Math.min(width, height) / 2 - 40, width / 2 - Math.min(Math.max(40, longest * 6.5 + 16), width * 0.2));
  if (!(outer > 0)) return;
  const ratio = s.options.innerRadiusRatio,
    inner = outer * (finite(ratio) && ratio > 0 && ratio < 1 ? ratio : 0.9);
  const c = (s.geometry = { x: width / 2, y: height / 2, inner, outer });
  const g = s.groupAngle, a = s.chordAngle;
  for (let rank = 0, count = s.visible?.length ?? s.pairs.length / 2; rank < count; rank++) {
    const k = s.visible?.[rank] ?? rank;
    const i = s.pairs[k * 2]!, paint = s.colors[i] ?? color(i), o = k * 4;
    put("path", {
      d: ribbonOf(c, a, o),
      class: "axylo-ribbon axylo-area", "data-index": s.n + k, "data-source": i, "data-target": s.pairs[k * 2 + 1]!, fill: paint, "fill-opacity": 0.55, stroke: paint, "stroke-width": 0.5,
    });
  }
  // Midpoints move monotonically in y on each side of the ring.
  let leftY = Infinity, rightY = -Infinity, hidden = 0;
  const labelGap = Math.max(12, 2 * (outer + 8) / 99);
  for (let i = 0; i < s.n; i++) {
    const from = g[i * 2]!, to = g[i * 2 + 1]!;
    if (to > from)
      put("path", {
        d: sectorPath(c, inner, outer, from, to), class: "axylo-arc axylo-slice", "fill-rule": "evenodd",
        "data-index": i, fill: s.colors[i] ?? color(i), stroke: BG_INK,
      });
    const mid = (from + to) / 2, [x, y] = polarPoint(c, outer + 8, mid);
    const right = mid < Math.PI;
    if (s.n > Math.min(200, height / 6) && Math.abs(y - (right ? rightY : leftY)) < labelGap) {
      hidden++;
      continue;
    }
    if (right) rightY = y;
    else leftY = y;
    put("text", { x, y: Math.min(height - 8, Math.max(8, y)), "dominant-baseline": "middle", "text-anchor": right ? "start" : "end", class: "axylo-slice-label axylo-text-halo" }, fitTick(s.labels[i]!, right ? width - x - 4 : x - 4));
  }
  if (hidden) report(s.sink, { code: "AX143", severity: "hint", count: hidden }, __DEV__ ? "Some chord group labels were hidden to fit the ring." : "");
}

function pointOf(s: ChordState, index: number): ChordPoint {
  if (index < s.n)
    return { index, kind: "group", label: s.labels[index]!, value: s.outTotal[index]!, reverse: s.inTotal[index]!, share: s.outTotal[index]! / s.total };
  const k = index - s.n, i = s.pairs[k * 2]!, j = s.pairs[k * 2 + 1]!, value = s.flow[k * 2]!, reverse = s.flow[k * 2 + 1]!;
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
  const f = format ?? ((v: number) => s.values.format(v));
  return pageOf(["Source", "Target", "Value", "Reverse"], s.pairs.length >> 1, page, size, (k) => {
    const i = 2 * k;
    return [s.labels[s.pairs[i]!]!, s.labels[s.pairs[i + 1]!]!, f(s.flow[i]!), f(s.flow[i + 1]!)];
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
      let lo = 0, hi = s.n;
      while (lo < hi) {
        const mid = (lo + hi) >>> 1;
        if (s.groupAngle[mid * 2 + 1]! <= angle) lo = mid + 1;
        else hi = mid;
      }
      const group = lo < s.n && s.groupAngle[lo * 2]! <= angle ? lo : -1;
      if (r >= inner) {
        // sectorPath paints a near-full turn as a closed ring. Preserve the first matching group.
        const full = s.fullRingGroup;
        const index = full >= 0 && (group < 0 || full < group) ? full : group;
        return index < 0 ? null : { index, distance: 0 };
      }
      if (group < 0) return null;
      for (let p = s.offsets[lo]!; p < s.offsets[lo + 1]!; p++) {
        const slot = s.endpoints[p]!, end = slot * 2 + (s.pairs[slot ^ 1] === lo ? 3 : 1);
        if (angle < s.chordAngle[end]!) return { index: s.n + (slot >> 1), distance: inner - r };
      }
      return null;
    },
  };
}

export const chordDriver: TableDriver<ChordOptions, ChordState, ChordPoint> = {
  cssTheme: true,
  adoptSvg: adoptRootCursor,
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
  // A hovered chord outlines its whole ribbon; groups keep their arc focus.
  hoverPath(s, index) {
    const f = s.geometry, o = (index - s.n) * 4, a = s.chordAngle;
    // A group or out-of-range index reads an undefined angle and fails the test.
    return f && a[o]! >= 0 ? ribbonOf(f, a, o) : null;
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
