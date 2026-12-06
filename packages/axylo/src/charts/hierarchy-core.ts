// Shared vNext hierarchy driver helpers on axylo/shell. Pure at import: DOM is only touched inside render.
import type {
  ChartGeometry,
  Diagnostic,
  DiagnosticSink,
  FocusCoords,
  KeyboardReading,
  LookupIndex,
  NavigationKey,
  NavigationResult,
  PlotRect,
  Prepared,
  SyncKey,
  TablePage,
} from "../shell/contracts.js";
import { retainSvg, setAttrs, type NumberText } from "../shell/runtime.js";
import {
  BRANCH,
  LEAF_INVALID,
  LEAF_MISSING,
  childAt,
  childCount,
  isBranch,
  isPositive,
  ratio,
  readHierarchy,
  restoreIndex,
  sampledHierarchyIssues,
  subtreeEnd,
} from "../hierarchy/tree.js";
import { fastNumberFormatter, formatExact, formatPercent1 } from "../format/fast.js";
import { color, clearSvg, inRange, navigateIndex, pageOf, plotOf } from "./basic-core.js";
import type { KeyedMarks, SsrSeeds } from "../shell/adopt.js";
import { beginCursor, type SvgCursor } from "./cursor.js";
import { INK, MUTED_INK, slotInk } from "./polar-core.js";

export interface HierarchyOptions {
  readonly data: unknown;
  readonly label?: string;
  readonly strict?: boolean;
  readonly locale?: string;
  /** On-mark names; "auto" (default) draws those that fit. Dense views above COMPOUND_THRESHOLD never draw them. */
  readonly labels?: "auto" | "none";
}
export interface HierarchyPoint {
  readonly index: number;
  readonly id: string;
  readonly label: string;
  readonly path: string;
  readonly depth: number;
  readonly value: number;
}
/**
 * The shape of tree.ts's HierarchyModel, restated so the shipped declarations stay inside the package files.
 * Kept identical both ways: buildHierarchy's result is stored here and this is passed back to tree.ts.
 */
export interface HierarchyModel {
  readonly count: number;
  readonly parent: Int32Array;
  readonly depth: Uint32Array;
  readonly childStart: Int32Array;
  readonly childList: Int32Array;
  readonly sibling: Int32Array;
  readonly value: Float64Array;
  readonly mant: Float64Array;
  readonly expo: Int32Array;
  readonly state: Uint8Array;
  readonly row: Int32Array;
  readonly labels: readonly string[];
  readonly ids: readonly string[];
  readonly idKind: Uint8Array;
  readonly maxDepth: number;
  readonly syntheticRoot: boolean;
}
export interface HierarchyState<O extends HierarchyOptions = HierarchyOptions> {
  readonly options: O;
  readonly model: HierarchyModel;
  /** Drilled root: changed only through navigate's NavigationResult, read by the next render. */
  rootIndex: number;
  /** Laid-out geometry of the last render, read by the lazy lookup. */
  pick: ((x: number, y: number) => number) | null;
  plot: PlotRect | null;
  focusAt: ((index: number) => FocusCoords | null) | null;
  hoverAt?: (index: number) => string | null;
  /** Scratch for the active subtree only. A drill changes which families own the palette slots. */
  drawCache?: {
    readonly root: number;
    readonly end: number;
    readonly slots: Uint8Array;
    readonly drawn: Uint8Array;
  };
  /** First-match key index for the active subtree, built on the first resolveKey after a drill or new model. */
  keyMap?: { readonly root: number; readonly map: Map<string, number> };
  /** This chart's clip-path id prefix, kept across repaints so ids stay stable for the life of the chart. */
  clipPrefix?: string;
}

const DIRTY_DATA = 1;
/** Bitmask for changes that require a full SVG repaint (DATA | SIZE | THEME); focus-only paints are skipped. */
export const DIRTY_PAINT = 7;
/** Subtrees larger than this batch marks into compound paths grouped by depth and palette slot. */
export const COMPOUND_THRESHOLD = 200;

const COLOR_SLOTS = 6;
export const PALETTE = { length: COLOR_SLOTS } as const;
export const ROOT_FILL = "var(--axylo-surface-muted, var(--axylo-default-grid, #f3f4f6))";
// The documented fallback chain (apps/docs/data/tokens.mjs); the stylesheet these drivers install defines the default.
export const SEPARATOR =
  "var(--axylo-background, var(--axylo-backdrop, var(--axylo-default-background)))";
const EMPTY_TEXT = "No data to show.";

export function prepareHierarchy<O extends HierarchyOptions>(
  options: O,
  sink: DiagnosticSink,
  previous?: HierarchyState<O>,
): Prepared<HierarchyState<O>> {
  let warned = false;
  const report = (
    code: Diagnostic["code"], field?: string, count?: number, index?: number, message?: string,
  ) => {
    const out: { -readonly [K in keyof Diagnostic]: Diagnostic[K] } = { code, severity: "warning" };
    if (field !== undefined) out.field = field;
    if (index !== undefined) out.index = index;
    if (count !== undefined) out.count = count;
    if (__DEV__) out.message = message;
    warned = true;
    sink.report(out);
  };
  // Production publishes one index. Only development messages need a sorted sample of rows.
  let firstRow: number | undefined;
  const model = readHierarchy(
    options.data,
    options.label ?? "",
    __DEV__
      ? sampledHierarchyIssues({
          add: (d) => report(d.code as Diagnostic["code"], d.field, d.count, d.rows?.[0], d.message),
        })
      : {
          sampleRow(index) {
            if (firstRow === undefined || index < firstRow) firstRow = index;
            return true;
          },
          report(code, field, count) {
            report(code, field, count, firstRow);
            firstRow = undefined;
          },
        },
  );
  if (options.strict && warned) return { ok: false };
  const r = previous ? restoreIndex(previous.model, previous.rootIndex, model) : 0;
  return {
    ok: true,
    state: {
      options,
      model,
      rootIndex: r >= 0 && r < model.count ? r : 0,
      pick: null,
      plot: null,
      focusAt: null,
    },
    dirty: 31,
  };
}

const valueText = (state: HierarchyState, i: number): string => {
  const m = state.model,
    s = m.state[i]!;
  if (s === LEAF_MISSING) return "No data";
  if (s === LEAF_INVALID) return "Not shown: invalid value";
  const locale = state.options.locale ?? "en",
    v = m.value[i]!;
  return s === BRANCH && v === Infinity
    ? `more than ${formatExact(Number.MAX_VALUE, locale)}`
    : fastNumberFormatter(locale).format(v);
};
const shareOf = (state: HierarchyState, i: number): string => {
  const r = ratio(state.model, i, state.rootIndex);
  return r === null ? "—" : formatPercent1(r, state.options.locale ?? "en");
};

// A rendered subtree already owns its exclusive end. The whole tree also has a known end
// before the first paint. A just-drilled root can be read before its new draw cache exists.
function viewEnd(s: HierarchyState): number {
  return s.rootIndex === 0
    ? s.model.count
    : s.drawCache?.root === s.rootIndex
      ? s.drawCache.end
      : subtreeEnd(s.model, s.rootIndex);
}

// Readouts need a string; preorder parent links let us write it without a reversed label array.
function pathText(m: HierarchyModel, i: number): string {
  let text = m.labels[i]!;
  while ((i = m.parent[i]!) >= 0) text = m.labels[i] + " / " + text;
  return text;
}

export function hierarchySummary(kind: string, state: HierarchyState): string {
  const m = state.model,
    root = state.rootIndex;
  const end = viewEnd(state);
  let leaves = 0;
  for (let i = root; i < end; i++) if (!isBranch(m, i)) leaves++;
  const total = m.count ? `${valueText(state, root)}, root ${pathText(m, root)}` : "0";
  return `${kind}: ${end - root} nodes, ${leaves} leaves, total ${total}.`;
}

const inSubtree = (s: HierarchyState, i: number): boolean =>
  i >= s.rootIndex && inRange(i, viewEnd(s));

export function hierarchyPoint(
  state: HierarchyState,
  i: number,
): KeyboardReading<HierarchyPoint> | null {
  if (!inSubtree(state, i)) return null;
  const m = state.model,
    path = pathText(m, i);
  return {
    index: i,
    point: {
      index: i,
      id: m.ids[i]!,
      label: m.labels[i]!,
      path,
      depth: m.depth[i]!,
      value: m.value[i]!,
    },
    text: `${path}: ${valueText(state, i)}, ${shareOf(state, i)}.`,
  };
}

export function hierarchyNavigate(
  state: HierarchyState,
  current: number,
  key: NavigationKey,
  mode: "treemap" | "sunburst",
): NavigationResult {
  const m = state.model,
    root = state.rootIndex;
  if (!m.count) return { focus: -1, select: false };
  if (key === "PageUp" || key === "PageDown") return current;
  const focus = inSubtree(state, current) ? current : root;
  const drill = (nextRoot: number, nextFocus: number, select: boolean): NavigationResult => {
    state.rootIndex = nextRoot;
    state.pick = state.plot = state.focusAt = null;
    return { focus: nextFocus, select, rootChanged: true, dirtyMask: DIRTY_DATA };
  };
  if (key === "Escape") {
    const p = m.parent[root]!;
    return p < 0 ? (focus === root ? root : { focus: root, select: false }) : drill(p, root, false);
  }
  const parent = m.parent[focus]!;
  if (key === "ArrowUp")
    return parent < 0 ? focus : focus === root ? drill(parent, parent, false) : parent;

  const child = childCount(m, focus) ? childAt(m, focus, 0) : focus;
  if (key === "ArrowDown") return child;
  if (key === "Enter" || key === " ") {
    if (child === focus && mode === "treemap") return { focus, select: true };
    if (focus !== root) return drill(focus, child, true);
    // Activating a centred sunburst leaf returns to its parent, with focus on the former centre.
    if (child === focus && parent >= 0) return drill(parent, focus, false);
    return { focus: child, select: false };
  }
  if (focus === root || parent < 0) return focus;
  const place = navigateIndex(childCount(m, parent), m.sibling[focus]!, key);
  return childAt(m, parent, place);
}

export function hierarchyTable(
  state: HierarchyState,
  page: number,
  pageSize: number,
  format?: NumberText,
): TablePage {
  const m = state.model,
    root = state.rootIndex;
  return pageOf(["Path", "Label", "Value", "Share"], viewEnd(state) - root, page, pageSize, (k) => {
    const i = root + k;
    return [
      pathText(m, i),
      m.labels[i]!,
      format ? format(m.value[i]!) : valueText(state, i),
      format ? format(ratio(m, i, root) ?? NaN) : shareOf(state, i),
    ];
  });
}

export const hierarchyLookup = (state: HierarchyState): LookupIndex => ({
  hit(x, y) {
    const i = state.pick?.(x, y) ?? -1;
    return i < 0 ? null : { index: i, distance: 0 };
  },
});

export const hierarchyGeometry: (state: HierarchyState) => ChartGeometry | null = plotOf;

export const hierarchyFocusCoords = (state: HierarchyState, index: number): FocusCoords | null =>
  state.plot && state.focusAt && inSubtree(state, index) ? state.focusAt(index) : null;

export function hierarchyKeyOf(state: HierarchyState, index: number): SyncKey | null {
  if (!inSubtree(state, index)) return null;
  const m = state.model;
  return (
    (m.idKind[index]! <= 1 ? m.ids[index] : m.labels[index]) ||
    m.labels[index] ||
    m.ids[index] ||
    null
  );
}

export function hierarchyResolveKey(state: HierarchyState, key: SyncKey): number {
  const m = state.model,
    root = state.rootIndex;
  if (typeof key !== "string" || !m.count) return -1;
  let k = state.keyMap;
  // A data update builds a new state without a map, so only a drill can leave a stale one behind.
  if (k?.root !== root) {
    // Ids win over labels, each on first match in preorder: ids fill the map first, labels only fill gaps.
    const map = new Map<string, number>(),
      end = viewEnd(state);
    for (const names of [m.ids, m.labels])
      for (let i = root; i < end; i++) if (!map.has(names[i]!)) map.set(names[i]!, i);
    k = state.keyMap = { root, map };
  }
  return k.map.get(key) ?? -1;
}

let clipSeq = 0;
/** This chart's clip-path id prefix: drawn once from the module counter, then fixed for the life of the state. */
export const clipPrefixFor = (state: HierarchyState): string =>
  (state.clipPrefix ??= `axylo-ic-${++clipSeq}`);

/** Preorder color slots indexed relative to `root`: 0 for root, 1..COLOR_SLOTS for each top-level family. */
export function colorSlots(m: HierarchyModel, root: number, end: number): Uint8Array {
  const slots = new Uint8Array(end - root);
  for (let i = root + 1; i < end; i++) {
    const p = m.parent[i]!;
    slots[i - root] = p === root ? 1 + (m.sibling[i]! % COLOR_SLOTS) : slots[p - root]!;
  }
  return slots;
}

export const fillForSlot = (slot: number): string => (slot ? color(slot - 1) : ROOT_FILL);

function sizeSvg(svg: SVGSVGElement, width: number, height: number) {
  // SVG rejects a NaN, infinite or negative length, and no caller draws for one, so the frame is published as 0.
  // Here rather than in each renderer: treemap, sunburst, tree, dendrogram, icicle and graph all publish through it.
  if (!(width >= 0 && height >= 0 && width + height < Infinity)) width = height = 0;
  setAttrs(svg, { width, height, viewBox: `0 0 ${width} ${height}` });
  // Minimal SVG hosts without parent links cannot reconcile retained nodes.
  if (!("parentNode" in svg)) clearSvg(svg);
  return svg;
}

export function prepareSvg(svg: SVGSVGElement, width: number, height: number): SvgCursor {
  return beginCursor(sizeSvg(svg, width, height));
}

/** Renders the AX192 empty-state message with zero hittable marks when the active root has no positive value. */
export const isEmptyView = (m: HierarchyModel, root: number): boolean =>
  !m.count || !isPositive(m, root);

let labelCss: typeof CSS | undefined;
let inks: readonly string[] | undefined;

/**
 * Label ink per color slot. Where CSS can resolve `contrast-color()` the ink follows the live palette token, so
 * theme changes re-ink without a redraw. Otherwise use the built-in contrast choice for each color scheme.
 * Slot 0 sits on the root surface and takes the theme ink.
 */
export function labelInks(): readonly string[] {
  const css = globalThis.CSS;
  // A process can start in a DOM-free environment and install its CSS provider later.
  if (!inks || labelCss !== css) {
    labelCss = css;
    const live = css?.supports("color", `contrast-color(${color(0)})`);
    inks = [
      INK,
      ...Array.from({ length: COLOR_SLOTS }, (_, i) =>
        live ? `contrast-color(${color(i)})` : slotInk(i + 1),
      ),
    ];
  }
  return inks;
}

/** The label cut to `room` pixels at `perChar` px per glyph with an ellipsis; "" when fewer than 2 glyphs fit. */
export function fitLabel(text: string, room: number, perChar = 6.2): string {
  const n = Math.floor(room / perChar);
  if (n < 2) return "";
  if (text.length <= n) return text;
  let count = 0,
    cut = 0;
  for (const char of text) {
    // A cut keeping under 3 characters ("A…", or a bare "…" after trimming spaces) names nothing; omit it,
    // matching the funnel side labels' floor.
    if (!(++count <= n)) return (text = text.slice(0, cut).trimEnd())[2] ? text + "…" : "";
    if (count < n) cut += char.length;
  }
  return text;
}

type EmptyText = (tag: string, attrs: Record<string, string | number>, text: string) => unknown;
export function renderEmpty(write: EmptyText, width: number, height: number): void {
  // A box without a finite size has no centre to put the empty-state message at.
  if (Number.isFinite(width + height))
    write("text", {
      x: width / 2,
      y: height / 2,
      "text-anchor": "middle",
      "dominant-baseline": "central",
      fill: MUTED_INK,
      class: "axylo-empty",
    }, EMPTY_TEXT);
}

// A feature may have inserted a backdrop before the first owned mark since the previous pass.
function markOffset(parent: Element, previous: Map<number, SVGElement>): number {
  for (const node of previous.values())
    if (node.parentNode === parent) return Array.prototype.indexOf.call(parent.children, node);
  return parent.children.length;
}

/** A non-interactive mark label; the slice-label class lends it the forced-colors halo from the stylesheet. */
export function addLabel(
  out: KeyedMarks,
  index: number,
  cls: string,
  text: string,
  x: number,
  y: number,
  ink: string,
  degrees?: number,
  header = false,
): void {
  if (text)
    out.child(
      2 * index + 1,
      "text",
      {
        x,
        y,
        "text-anchor": header ? "start" : "middle",
        "dominant-baseline": "central",
        "font-size": 11,
        fill: ink,
        "pointer-events": "none",
        class: `axylo-${cls}-label axylo-slice-label`,
        "font-weight": header ? 600 : null,
        transform: degrees === undefined ? null
          : `rotate(${+degrees.toFixed(2)} ${+x.toFixed(2)} ${+y.toFixed(2)})`,
      },
      text,
    );
}

export function emitBatchedPaths(out: KeyedMarks, paths: readonly string[], cls: string): void {
  for (let s = 0; s < paths.length; s++)
    if (paths[s])
      out.child(-2 - s, "path", {
        d: paths[s]!,
        fill: fillForSlot(s),
        stroke: SEPARATOR,
        "stroke-width": 1,
        class: cls,
      });
}

export function renderHierarchy(
  state: HierarchyState,
  env: { readonly width: number; readonly height: number },
  svg: SVGSVGElement,
  dirtyMask: number,
  markClass: string,
  draw: (
    state: HierarchyState,
    env: { readonly width: number; readonly height: number },
    out: KeyedMarks,
    m: HierarchyModel,
    cache: NonNullable<HierarchyState["drawCache"]>,
    paths: string[] | null,
    inks: readonly string[] | false,
  ) => void,
): void {
  if (!(dirtyMask & 3) && state.pick) return;
  const m = state.model,
    root = state.rootIndex;
  state.plot = state.focusAt = null;
  state.hoverAt = undefined;
  // Every pass starts with nothing pickable; a successful draw installs its own pick.
  state.pick = () => -1;
  const { width, height } = env;
  // Preorder reserves an even key for each shape and the following odd key for its optional
  // label. Negative keys belong to the empty note and palette batches across mode changes.
  const out = retainSvg(sizeSvg(svg, width, height));
  if (isEmptyView(m, root)) renderEmpty(out.child.bind(out, -1), width, height);
  else if (width > 0 && height > 0 && Number.isFinite(width + height)) {
    let cache = state.drawCache;
    if (cache?.root !== root) {
      const end = viewEnd(state);
      cache = state.drawCache = {
        root,
        end,
        slots: colorSlots(m, root, end),
        drawn: new Uint8Array(end - root),
      };
    } else cache.drawn.fill(0);
    const paths =
      cache.end - root > COMPOUND_THRESHOLD ? new Array<string>(COLOR_SLOTS + 1).fill("") : null;
    const inks = !paths && state.options.labels !== "none" && labelInks();
    draw(state, env, out, m, cache, paths, inks);
    if (paths) emitBatchedPaths(out, paths, markClass);
  }
  out.finish(undefined, markOffset);
}

export function adoptHierarchy(svg: SVGSVGElement, _state: HierarchyState, seeds: SsrSeeds) {
  seeds.keyed(svg, retainSvg, svg);
}
