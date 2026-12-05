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
import { setAttrs, type NumberText } from "../shell/runtime.js";
import type { DiagnosticInput } from "../hierarchy/types.js";
import {
  BRANCH,
  LEAF_INVALID,
  LEAF_MISSING,
  buildHierarchy,
  isPositive,
  ratio,
  restoreIndex,
  subtreeEnd,
} from "../hierarchy/tree.js";
import { navigate as navigateTree, type HierarchyKey } from "../hierarchy/nav.js";
import { fastNumberFormatter, formatExact, formatPercent1 } from "../format/fast.js";
import { SERIES_PAINT, clearSvg, inRange, pageOf, plotOf } from "./basic-core.js";
import { beginCursor, type SvgCursor } from "./cursor.js";
import { inkOn } from "./polar-core.js";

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

export const PALETTE = { length: 6 } as const;
export const ROOT_FILL = "var(--axylo-surface-muted, var(--axylo-default-grid, #f3f4f6))";
// The documented fallback chain (apps/docs/data/tokens.mjs); the stylesheet these drivers install defines the default.
export const SEPARATOR =
  "var(--axylo-background, var(--axylo-backdrop, var(--axylo-default-background)))";
const EMPTY_INK = "var(--axylo-muted, var(--axylo-default-muted, #555555))";
const EMPTY_TEXT = "No data to show.";

export function prepareHierarchy<O extends HierarchyOptions>(
  options: O,
  sink: DiagnosticSink,
  previous?: HierarchyState<O>,
): Prepared<HierarchyState<O>> {
  let errors = 0;
  // Strict charts buffer diagnostics so a rejection reports them without ever adopting a partial model.
  const model = buildHierarchy(options.data, options.label ?? "", {
    add(d: DiagnosticInput) {
      const out: { -readonly [K in keyof Diagnostic]: Diagnostic[K] } = {
        code: d.code as Diagnostic["code"],
        severity: d.level,
      };
      if (d.field !== undefined) out.field = d.field;
      if (d.rows?.length) out.index = d.rows[0];
      if (d.count !== undefined) out.count = d.count;
      if (__DEV__) out.message = d.message;
      errors++;
      sink.report(out);
    },
  });
  if (options.strict && errors) return { ok: false };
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
  if (!m.count) return `${kind}: 0 nodes, 0 leaves, total 0.`;
  const end = viewEnd(state);
  let leaves = 0;
  for (let i = root; i < end; i++) if (m.childStart[i + 1] === m.childStart[i]) leaves++;
  return `${kind}: ${end - root} nodes, ${leaves} leaves, total ${valueText(state, root)}, root ${pathText(m, root)}.`;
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
  const next = navigateTree(m, { root, focus }, key as HierarchyKey, mode);
  if (next.root !== root)
    return drill(
      next.root,
      next.focus,
      (key === "Enter" || key === " ") && m.depth[next.root]! > m.depth[root]!,
    );
  return key === "Enter" || key === " " || next.select
    ? { focus: next.focus, select: next.select }
    : next.focus;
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
    const i = state.pick ? state.pick(x, y) : -1;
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

/** Preorder color slots indexed relative to `root`: 0 for root, 1..PALETTE.length for each top-level family. */
export function colorSlots(m: HierarchyModel, root: number, end: number): Uint8Array {
  const slots = new Uint8Array(end - root);
  for (let i = root + 1; i < end; i++) {
    const p = m.parent[i]!;
    slots[i - root] = p === root ? 1 + (m.sibling[i]! % PALETTE.length) : slots[p - root]!;
  }
  return slots;
}

export const fillForSlot = (slot: number): string => (slot ? SERIES_PAINT[slot - 1]! : ROOT_FILL);

export function prepareSvg(svg: SVGSVGElement, width: number, height: number): SvgCursor {
  // SVG rejects a NaN, infinite or negative length, and no caller draws for one, so the frame is published as 0.
  // Here rather than in each renderer: treemap, sunburst, tree, dendrogram, icicle and graph all publish through it.
  if (!(width >= 0 && height >= 0 && width + height < Infinity)) width = height = 0;
  setAttrs(svg, { width, height, viewBox: `0 0 ${width} ${height}` });
  // Minimal SVG hosts without parent links cannot reconcile retained nodes.
  if (!("parentNode" in svg)) clearSvg(svg);
  return beginCursor(svg);
}

/** Renders the AX192 empty-state message with zero hittable marks when the active root has no positive value. */
export const isEmptyView = (m: HierarchyModel, root: number): boolean =>
  !m.count || !isPositive(m, root);

let liveInks: string[] | undefined;
let fallbackInks: string[] | undefined;

/**
 * Label ink per color slot. Where CSS can resolve `contrast-color()` the ink follows the live palette token, so
 * a theme, scheme or forced-colors change re-inks without a redraw; otherwise WCAG 4.5:1 against the paint's
 * literal fallback hex (inkOn; for this palette the same pick as trying white first). Slot 0 sits on the root surface and takes the theme ink.
 */
export function labelInks(): readonly string[] {
  const live = globalThis.CSS?.supports(
    "color",
    liveInks?.[1] ?? `contrast-color(${fillForSlot(1)})`,
  );
  let inks = live ? liveInks : fallbackInks;
  if (!inks) {
    inks = ["var(--axylo-text, currentColor)"];
    for (let slot = 1; slot <= PALETTE.length; slot++) {
      const paint = fillForSlot(slot);
      inks.push(live ? `contrast-color(${paint})` : inkOn(paint)!);
    }
    if (live) liveInks = inks;
    else fallbackInks = inks;
  }
  return inks;
}

/** The label cut to `room` pixels at `perChar` px per glyph with an ellipsis; "" when fewer than 2 glyphs fit. */
export function fitLabel(text: string, room: number, perChar: number): string {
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

/** A non-interactive mark label; the slice-label class lends it the forced-colors halo from the stylesheet. */
export function addLabel(
  out: SvgCursor,
  cls: string,
  text: string,
  x: number,
  y: number,
  ink: string,
  attrs: Record<string, string | number> = {},
): void {
  if (text)
    out.write(
      "text",
      {
        x,
        y,
        "text-anchor": "middle",
        "dominant-baseline": "central",
        "font-size": 11,
        fill: ink,
        "pointer-events": "none",
        class: `axylo-${cls}-label axylo-slice-label`,
        ...attrs,
      },
      text,
    );
}

export function emitBatchedPaths(out: SvgCursor, paths: readonly string[], cls: string): void {
  for (let s = 0; s < paths.length; s++)
    if (paths[s])
      out.write("path", {
        d: paths[s]!,
        fill: fillForSlot(s),
        stroke: SEPARATOR,
        "stroke-width": 1,
        class: cls,
      });
}

function emptyAttrs(width: number, height: number) {
  return {
    x: width / 2,
    y: height / 2,
    "text-anchor": "middle",
    "dominant-baseline": "central",
    fill: EMPTY_INK,
    class: "axylo-empty",
  };
}

export function renderEmpty(out: SvgCursor, width: number, height: number): void {
  // A box without a finite size has no centre to put the empty-state message at.
  if (Number.isFinite(width + height)) out.write("text", emptyAttrs(width, height), EMPTY_TEXT);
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
    out: SvgCursor,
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
  // Publish the current viewport even when the box is too small to draw.
  const out = prepareSvg(svg, width, height);
  if (isEmptyView(m, root)) renderEmpty(out, width, height);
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
      cache.end - root > COMPOUND_THRESHOLD ? new Array<string>(PALETTE.length + 1).fill("") : null;
    const inks = !paths && state.options.labels !== "none" && labelInks();
    draw(state, env, out, m, cache, paths, inks);
    if (paths) emitBatchedPaths(out, paths, markClass);
  }
  out.finish();
}
