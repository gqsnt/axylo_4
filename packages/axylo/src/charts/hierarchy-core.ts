// Shared vNext hierarchy driver helpers on axylo/shell. Pure at import: DOM is only touched inside render.
import type {
  Diagnostic,
  DiagnosticSink,
  KeyboardReading,
  LookupIndex,
  NavigationKey,
  NavigationResult,
  Prepared,
  TablePage,
} from "../shell/contracts.js";
import type { NumberText } from "../shell/runtime.js";
import type { DiagnosticInput, DiagnosticSink as LegacySink } from "../hierarchy/types.js";
import {
  buildHierarchy,
  isPositive,
  pathOf,
  ratio,
  restoreIndex,
  subtreeEnd,
} from "../hierarchy/tree.js";
import { navigate as navigateTree, type HierarchyKey } from "../hierarchy/nav.js";
import { createHierarchyReader, DEFAULT_HIERARCHY_MESSAGES, type HierarchyReader } from "../hierarchy/reader.js";
import { shareText } from "../format/number.js";

export interface HierarchyOptions {
  readonly data: unknown;
  readonly label?: string;
  readonly strict?: boolean;
  readonly locale?: string;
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
}

const DIRTY_DATA = 1;
/** Bitmask for changes that require a full SVG repaint (DATA | SIZE | THEME); focus-only paints are skipped. */
export const DIRTY_PAINT = 7;
/** Subtrees larger than this batch marks into compound paths grouped by depth and palette slot. */
export const COMPOUND_THRESHOLD = 200;

export const PALETTE = [
  "var(--axylo-series-1, var(--axylo-default-series-1, #1f77b4))",
  "var(--axylo-series-2, var(--axylo-default-series-2, #d62728))",
  "var(--axylo-series-3, var(--axylo-default-series-3, #2ca02c))",
  "var(--axylo-series-4, var(--axylo-default-series-4, #9467bd))",
  "var(--axylo-series-5, var(--axylo-default-series-5, #ff7f0e))",
  "var(--axylo-series-6, var(--axylo-default-series-6, #17becf))",
] as const;
export const ROOT_FILL = "var(--axylo-surface-muted, #f3f4f6)";
export const SEPARATOR = "var(--axylo-surface, #ffffff)";
const EMPTY_INK = "var(--axylo-ink-muted, #555555)";

// Kept in a WeakMap so HierarchyReader never leaks into the shipped .d.ts declarations.
const readers = new WeakMap<HierarchyState, HierarchyReader>();

/** Bridges buildHierarchy's legacy `add` to the shell's `report`, keeping code-first fields only. */
function bridge(sink: DiagnosticSink, seen: { errors: number }): LegacySink {
  return {
    add(d: DiagnosticInput) {
      const out: { -readonly [K in keyof Diagnostic]: Diagnostic[K] } = { code: d.code as Diagnostic["code"], severity: d.level };
      if (d.field !== undefined) out.field = d.field;
      if (d.rows && d.rows.length) out.index = d.rows[0];
      if (d.count !== undefined) out.count = d.count;
      if (__DEV__) out.message = d.message;
      seen.errors++;
      sink.report(out);
    },
  };
}

export function prepareHierarchy<O extends HierarchyOptions>(options: O, sink: DiagnosticSink, previous?: HierarchyState<O>): Prepared<HierarchyState<O>> {
  const seen = { errors: 0 };
  // Strict charts buffer diagnostics so a rejection reports them without ever adopting a partial model.
  const model = buildHierarchy(options.data, options.label ?? "", bridge(sink, seen));
  if (options.strict && seen.errors > 0) return { ok: false };
  const restored = previous ? restoreIndex(previous.model, previous.rootIndex, model) : 0;
  const keep = restored >= 0 && restored < model.count ? restored : 0;
  const state: HierarchyState<O> = { options, model, rootIndex: keep, pick: null };
  readers.set(state, createHierarchyReader(model, DEFAULT_HIERARCHY_MESSAGES, options.locale ?? "en", undefined, "", "", () => {}));
  return { ok: true, state, dirty: 31 };
}

const valueText = (state: HierarchyState, i: number): string => readers.get(state)!.node(i).value;
const shareOf = (state: HierarchyState, i: number): string => {
  const r = ratio(state.model, i, state.rootIndex);
  return r === null ? "—" : shareText(r, state.options.locale ?? "en");
};

export function hierarchySummary(kind: string, state: HierarchyState): string {
  const m = state.model, root = state.rootIndex;
  if (m.count === 0) return `${kind}: 0 nodes, 0 leaves, total 0.`;
  const end = subtreeEnd(m, root);
  let leaves = 0;
  for (let i = root; i < end; i++) if (m.childStart[i + 1] === m.childStart[i]) leaves++;
  return `${kind}: ${end - root} nodes, ${leaves} leaves, total ${valueText(state, root)}, root ${pathOf(m, root).join(" / ") || m.labels[root]}.`;
}

export function hierarchyPoint(state: HierarchyState, i: number): KeyboardReading<HierarchyPoint> | null {
  const m = state.model, root = state.rootIndex;
  if (m.count === 0 || !Number.isInteger(i) || i < root || i >= subtreeEnd(m, root)) return null;
  const path = pathOf(m, i).join(" / ");
  const point: HierarchyPoint = { index: i, id: m.ids[i]!, label: m.labels[i]!, path, depth: m.depth[i]!, value: m.value[i]! };
  return { index: i, point, text: `${path}: ${valueText(state, i)}, ${shareOf(state, i)}.` };
}

export function hierarchyNavigate(state: HierarchyState, current: number, key: NavigationKey, mode: "treemap" | "sunburst"): NavigationResult {
  const m = state.model, root = state.rootIndex;
  if (m.count === 0) return { focus: -1, select: false };
  if (key === "PageUp" || key === "PageDown") return current;
  const end = subtreeEnd(m, root);
  const focus = Number.isInteger(current) && current >= root && current < end ? current : root;
  if (key === "Escape") {
    // The pilot's Escape always leaves the drilled view, from any descendant, to the root's parent.
    const p = m.parent[root]!;
    if (p < 0) return focus === root ? root : { focus: root, select: false };
    state.rootIndex = p;
    state.pick = null;
    return { focus: root, select: false, rootChanged: true, dirtyMask: DIRTY_DATA };
  }
  const next = navigateTree(m, { root, focus }, key as HierarchyKey, mode);
  if (next.root !== root) {
    state.rootIndex = next.root;
    state.pick = null;
    // Pilot requires selection on downward branch activation (drill-down) only, never on upward drill-out.
    const drillDown = (key === "Enter" || key === " ") && m.depth[next.root]! > m.depth[root]!;
    return { focus: next.focus, select: drillDown, rootChanged: true, dirtyMask: DIRTY_DATA };
  }
  if (key === "Enter" || key === " ") return { focus: next.focus, select: next.select };
  return next.select ? { focus: next.focus, select: true } : next.focus;
}

export function hierarchyTable(state: HierarchyState, page: number, pageSize: number, format?: NumberText): TablePage {
  const m = state.model, root = state.rootIndex;
  if (m.count === 0) return { columns: ["Path", "Label", "Value", "Share"], rows: [], page: 0, pageSize: Math.max(1, Math.floor(pageSize) || 1), total: 0 };
  const end = subtreeEnd(m, root), total = end - root;
  const size = Math.max(1, Math.floor(pageSize) || 1);
  const p = Math.max(0, Math.floor(page) || 0);
  const rows: string[][] = [];
  for (let i = root + p * size; i < end && rows.length < size; i++) {
    rows.push(format
      ? [pathOf(m, i).join(" / "), m.labels[i]!, format(m.value[i]!), format(ratio(m, i, root) ?? NaN)]
      : [pathOf(m, i).join(" / "), m.labels[i]!, valueText(state, i), shareOf(state, i)]);
  }
  return { columns: ["Path", "Label", "Value", "Share"], rows, page: p, pageSize: size, total };
}

export function hierarchyLookup(state: HierarchyState): LookupIndex {
  return {
    hit(x, y) {
      const i = state.pick ? state.pick(x, y) : -1;
      return i < 0 ? null : { index: i, distance: 0 };
    },
  };
}

/** Preorder color slots indexed relative to `root`: 0 for root, 1..PALETTE.length for each top-level family. */
export function colorSlots(m: HierarchyModel, root: number, end: number): Uint8Array {
  const slots = new Uint8Array(end - root);
  for (let i = root + 1; i < end; i++) {
    const p = m.parent[i]!;
    slots[i - root] = p === root ? 1 + (m.sibling[i]! % PALETTE.length) : slots[p - root]!;
  }
  return slots;
}

export const fillForSlot = (slot: number): string => (slot === 0 ? ROOT_FILL : PALETTE[slot - 1]!);

/** Sets the SVG viewport to match render dimensions, clears it, and returns an element factory. */
export function prepareSvg(svg: SVGSVGElement, width: number, height: number): (tag: string, attrs: Record<string, string | number>) => SVGElement {
  svg.setAttribute("width", String(width));
  svg.setAttribute("height", String(height));
  svg.setAttribute("viewBox", `0 0 ${width} ${height}`);
  while (svg.lastElementChild) svg.lastElementChild.remove();
  const doc = svg.ownerDocument;
  return (tag, attrs) => {
    const el = doc.createElementNS("http://www.w3.org/2000/svg", tag);
    for (const k in attrs) el.setAttribute(k, String(attrs[k]));
    return el;
  };
}

/** Renders the AX192 empty-state message with zero hittable marks when the active root has no positive value. */
export function isEmptyView(m: HierarchyModel, root: number): boolean {
  return m.count === 0 || !isPositive(m, root);
}

export function renderEmpty(
  svg: SVGSVGElement,
  width: number,
  height: number,
  el: (tag: string, attrs: Record<string, string | number>) => SVGElement,
): void {
  const t = el("text", {
    x: width / 2,
    y: height / 2,
    "text-anchor": "middle",
    "dominant-baseline": "central",
    fill: EMPTY_INK,
    class: "axylo-empty",
  });
  t.textContent = DEFAULT_HIERARCHY_MESSAGES.empty;
  svg.insertBefore(t, null);
}
