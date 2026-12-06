/**
 * The shared hierarchy model of `axylo/hierarchy`: nested or flat input turned into one tree in typed arrays,
 * with a deterministic bottom-up rollup. Pure: no DOM, no state at module level.
 *
 * Node 0 is the root. Nodes are numbered in pre-order (a parent before its children, children in the order the
 * caller gave), so the table, the keyboard and both layouts walk the same order.
 *
 * Flat rows size their columns from the reachable forest. Nested input grows columns as it is discovered.
 * Both walks are iterative, and child lists are shared by rollup, generated ids, navigation and layout.
 */
import type { DiagnosticEffect, DiagnosticInput, DiagnosticSink } from './types';

// Declared in the entry file (hierarchy.ts): the package ships that declaration file, not this module's.
export type { HierarchyData, HierarchyNode, HierarchyRow } from './types';
import type { HierarchyData, HierarchyNode, HierarchyRow } from './types';

export type HierarchyDiagnosticCode = 'AX190' | 'AX191' | 'AX192';

/** Leaf states. Only VALUE contributes to the rollup. */
export const LEAF_VALUE = 0;
export const LEAF_MISSING = 1;
export const LEAF_INVALID = 2;
export const BRANCH = 3;

// Who owns a node's id: restoring drill and focus across an update only trusts an id held by the same kind
// of identity (see `restoreIndex`).
/** A flat row: the caller's own id, unique in the data. */
export const ID_FLAT = 0;
/** A nested node with an explicit id used once in the tree: the id alone, whatever its ancestors. */
export const ID_EXPLICIT = 1;
/** A nested node whose explicit id is repeated: a path under its parent, starting from that id. */
export const ID_REPEATED = 2;
/** A nested node without an explicit id: a path under its parent, from its label or position. */
export const ID_GENERATED = 3;
/** A made-up root (''). */
export const ID_SYNTHETIC = 4;

export interface HierarchyModel {
  readonly count: number;
  /** Parent per node, -1 for the root. */
  readonly parent: Int32Array;
  readonly depth: Uint32Array;
  /** Children of node i are childList[childStart[i] .. childStart[i + 1]). */
  readonly childStart: Int32Array;
  readonly childList: Int32Array;
  /** Place of a node among its siblings. */
  readonly sibling: Int32Array;
  /** Rolled-up value as a double; Infinity where the exact sum passes the largest double (see `mant`). */
  readonly value: Float64Array;
  /**
   * The rolled-up value of each subtree as mant · 2^expo, with mant in [1, 2) (0 for a subtree with nothing to
   * show). Every subtree keeps its own magnitude, so shares between a node and any ancestor are exact even when
   * the tree mixes 1e-200 and 1e200, and even when a total overflows a double.
   */
  readonly mant: Float64Array;
  readonly expo: Int32Array;
  readonly state: Uint8Array;
  /** Source position: the row index (flat) or the pre-order index of the caller's node (nested); -1 for a synthetic root. */
  readonly row: Int32Array;
  readonly labels: readonly string[];
  /** Unique per node: the caller's id (flat); nested: an explicit id used once in the tree, else a path (see readNested). */
  readonly ids: readonly string[];
  /** Who owns each id: ID_FLAT, ID_EXPLICIT, ID_REPEATED, ID_GENERATED or ID_SYNTHETIC. */
  readonly idKind: Uint8Array;
  readonly maxDepth: number;
  /** True when the root was made up because the input had several top-level nodes. */
  readonly syntheticRoot: boolean;
}

export const childCount = (m: HierarchyModel, i: number): number => m.childStart[i + 1]! - m.childStart[i]!;
export const childAt = (m: HierarchyModel, i: number, k: number): number => m.childList[m.childStart[i]! + k]!;
export const isBranch = (m: HierarchyModel, i: number): boolean => childCount(m, i) > 0;
/** Whether the subtree of node i has something positive to draw. */
export const isPositive = (m: HierarchyModel, i: number): boolean => m.mant[i]! > 0;

const isObject = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v);

/** A key that names an id: numbers and strings compare by their text, as the caller wrote them in `parent`. */
const idText = (v: unknown): string | null =>
  typeof v === 'string' ? v : typeof v === 'number' && Number.isFinite(v) ? String(v) : null;

/** Flat rows are told apart from nested nodes by a `parent` key on any row: nested nodes never have one. */
export function isFlat(data: unknown): data is readonly unknown[] {
  if (!Array.isArray(data)) return false;
  for (const row of data) if (isObject(row) && Object.hasOwn(row, 'parent')) return true;
  return false;
}

interface HierarchyIssues {
  /** Returns true when later rows in source order cannot change the sample. */
  sampleRow(index: number): boolean;
  /** Reports the sampled rows and starts a fresh sample for the next issue. */
  report(code: HierarchyDiagnosticCode, field?: string, count?: number, change?: { readonly detail: string }): void;
}

export function createHierarchyDiagnostic(
  code: HierarchyDiagnosticCode,
  effect: DiagnosticEffect,
  details: { readonly rows?: readonly number[]; readonly count?: number; readonly detail?: string; readonly field?: string } = {},
): DiagnosticInput {
  const rows = details.rows ? [...new Set(details.rows)].slice(0, 10) : undefined;
  const count = details.count ?? rows?.length;
  const at = rows?.length ? ` (${rows.length === 1 ? 'row' : 'rows'} ${rows.join(', ')})` : '';
  const n = count ?? 1;
  const message = details.detail ?? (code === 'AX190'
    ? `The hierarchy has ${n} leaf value${n === 1 ? '' : 's'} that ${n === 1 ? 'is' : 'are'} missing, negative or not finite${at}. Give every leaf a finite value of zero or more. Those leaves are not drawn and read "No data" in the tooltip and table.`
    : code === 'AX191'
      ? `The hierarchy has ${n} node${n === 1 ? '' : 's'} with an invalid parent: a parent id that does not exist, a duplicate id, or a cycle${at}. Give every node a unique id and a parent that leads to a top-level node. Those nodes and their descendants are left out.`
      : 'The hierarchy has no node with a positive value. Give at least one leaf a value above zero. The chart shows its empty state.');
  return {
    code,
    level: 'warning',
    effect,
    origin: 'call',
    message,
    ...(details.field ? { field: details.field } : {}),
    ...(rows ? { rows } : {}),
    ...(count !== undefined ? { count } : {}),
  };
}

/** v · 2^e without passing through an overflowing or underflowing power of two. */
function ldexp(v: number, e: number): number {
  while (e > 1000) { v *= 2 ** 1000; e -= 1000; }
  while (e < -1000) { v *= 2 ** -1000; e += 1000; }
  return v * 2 ** e;
}

/** Writes positive finite v as mant · 2^expo with mant in [1, 2). */
function setScaled(mant: Float64Array, expo: Int32Array, i: number, v: number): void {
  let e = Math.floor(Math.log2(v));
  let f = ldexp(v, -e);
  // log2 can be off by one next to a power of two.
  if (f >= 2) { f /= 2; e++; } else if (f < 1) { f *= 2; e--; }
  mant[i] = f;
  expo[i] = e;
}

/** value(a) / value(b) from the scaled totals; 0 when a has nothing, null when b has nothing. */
export function ratio(m: HierarchyModel, a: number, b: number): number | null {
  const mb = m.mant[b]!;
  if (!(mb > 0)) return null;
  const ma = m.mant[a]!;
  if (!(ma > 0)) return 0;
  return ldexp(ma / mb, m.expo[a]! - m.expo[b]!);
}

/** Reads a leaf value: its state. */
function leafState(raw: unknown): number {
  if (raw === null || raw === undefined) return LEAF_MISSING;
  if (typeof raw !== 'number' || !Number.isFinite(raw) || raw < 0) return LEAF_INVALID;
  return LEAF_VALUE;
}

/** Nested input grows as it is discovered; flat input already knows its reachable node count. */
class Columns {
  count = 0;
  parent: Int32Array;
  depth: Uint32Array;
  row: Int32Array;
  state: Uint8Array;
  value: Float64Array;
  idKind: Uint8Array;
  readonly labels: string[];
  readonly ids: string[];

  constructor(count?: number) {
    this.labels = new Array<string>(count ?? 0);
    this.ids = new Array<string>(count ?? 0);
    const size = count ?? 16;
    this.parent = new Int32Array(size);
    this.depth = new Uint32Array(size);
    this.row = new Int32Array(size);
    this.state = new Uint8Array(size);
    this.value = new Float64Array(size);
    this.idKind = new Uint8Array(size);
  }

  add(parent: number, label: string, id: string, row: number, value: unknown): number {
    const i = this.count;
    if (i === this.parent.length) {
      const grow = <T extends Int32Array | Uint32Array | Uint8Array | Float64Array>(a: T): T => {
        const b = new (a.constructor as new (n: number) => T)(a.length * 2);
        b.set(a);
        return b;
      };
      this.parent = grow(this.parent); this.depth = grow(this.depth); this.row = grow(this.row);
      this.state = grow(this.state); this.value = grow(this.value);
      this.idKind = grow(this.idKind);
    }
    this.parent[i] = parent;
    this.depth[i] = parent < 0 ? 0 : this.depth[parent]! + 1;
    this.row[i] = row;
    const s = leafState(value);
    this.state[i] = s;
    this.value[i] = s === LEAF_VALUE ? value as number : NaN;
    this.labels[i] = label;
    this.ids[i] = id;
    this.count++;
    return i;
  }
}

/**
 * Builds the model. `rootLabel` names a made-up root (several top-level nodes). Diagnostics go to `sink`:
 * AX190 for leaf values that cannot be drawn, AX191 for nodes whose place in the tree cannot be known, AX192
 * when nothing positive is left to draw.
 */
export function buildHierarchy(data: unknown, rootLabel: string, sink: DiagnosticSink): HierarchyModel {
  return readHierarchy(data, rootLabel, sampledHierarchyIssues(sink));
}

/** The detailed diagnostic includes the first ten distinct source rows in source order. */
export function sampledHierarchyIssues(sink: DiagnosticSink): HierarchyIssues {
  const rows: number[] = [];
  return {
    sampleRow(index) {
      // Invalid leaves are found in reverse preorder, which need not match flat source order.
      if (rows.length === 10 && index >= rows[9]!) return true;
      let at = Math.min(rows.length, 9);
      while (at > 0 && rows[at - 1]! > index) {
        rows[at] = rows[at - 1]!;
        at--;
      }
      rows[at] = index;
      return rows.length === 10;
    },
    report(code, field, count, change) {
      // Only a capped total changes a value. AX192 describes the empty view; all other sampled rows were omitted.
      const effect = code === 'AX192' ? 'none' : change ? 'changed' : 'omitted';
      sink.add(createHierarchyDiagnostic(code, effect, {
        field, count, rows: rows.length ? rows : undefined, detail: change?.detail,
      }));
      rows.length = 0;
    },
  };
}

/** The consumer retains only the source rows its diagnostics can display. */
export function readHierarchy(data: unknown, rootLabel: string, issues: HierarchyIssues): HierarchyModel {
  return isFlat(data) ? readFlat(data, rootLabel, issues) : readNested(data, rootLabel, issues);
}

/** One path component, or an explicit id: `\`, `/` and `#` are escaped, so `/` only joins and `#` only numbers. */
const escapeId = (s: string): string => s.replace(/[\\/#]/g, c => '\\' + c);

/**
 * Nested ids in caller order:
 * - A node whose explicit `id` is non-empty and occurs once in the whole tree is named by that id alone,
 *   escaped (an id without `\`, `/` or `#` reads as written). It does not depend on its ancestors, its
 *   siblings or their order, and every generated id below it starts with it, so its subtree keeps its ids
 *   wherever it moves.
 * - Every other node (no explicit id, or one repeated in the tree) gets a path: its escaped explicit id, else
 *   label, else pre-order index, after its parent's id and `/` (the root and the top-level nodes of a forest
 *   have no prefix). A path or a component already taken, including by an explicit id above, gets `#2`,
 *   `#3`, … (an unescaped `#` no explicit id has), so no generated id ever equals an explicit one or another
 *   generated one. Among siblings the repeated explicit ids claim their paths first, in the caller's order.
 * - A made-up root is ''.
 */
function readNested(data: unknown, rootLabel: string, issues: HierarchyIssues): HierarchyModel {
  const cols = new Columns();
  const synthetic = Array.isArray(data) || !isObject(data);
  const tops: readonly unknown[] = Array.isArray(data) ? data : [];
  // A reserved id stores its next suffix (starting at 2). A repeated or empty explicit id
  // has no global claim: it will be named under its parent once all explicit ids are known.
  const used = new Map<string, number>();
  // A leave marker restores the parent after its last child; siblings do not each need a parent slot.
  const leave = Symbol();
  const pending: unknown[] = [];
  const active = new Set<object>();
  let parent = -1;
  if (synthetic) {
    parent = cols.add(-1, rootLabel, '', -1, undefined);
    cols.idKind[parent] = ID_SYNTHETIC;
    for (let k = tops.length - 1; k >= 0; k--) pending.push(tops[k]);
  } else pending.push(data);
  let source = 0, cycles = 0;
  while (pending.length) {
    const node = pending.pop();
    if (node === leave) {
      active.delete(pending.pop() as object);
      parent = cols.parent[parent]!;
      continue;
    }
    const row = source++;
    if (isObject(node) && active.has(node)) {
      cycles++;
      issues.sampleRow(row);
      continue;
    }
    const n = isObject(node) ? node : {};
    const kids = Array.isArray(n.children) ? n.children as readonly unknown[] : null;
    const own = idText(n.id);
    const label = typeof n.label === 'string' ? n.label : own ?? '';
    const id = own === null ? '' : escapeId(own);
    const index = cols.add(parent, label, id, row, kids?.length ? undefined : n.value);
    cols.idKind[index] = own === null ? ID_GENERATED : ID_EXPLICIT;
    if (own !== null) used.set(id, id && !used.has(id) ? 2 : 0);
    if (kids?.length) {
      // The final descent has no pending sibling to return to.
      if (pending.length) pending.push(n, leave);
      active.add(n);
      parent = index;
      for (let k = kids.length - 1; k >= 0; k--) pending.push(kids[k]);
    }
  }
  if (cycles) issues.report('AX191', 'children', cycles);

  const ids = cols.ids;
  const model = finish(cols, synthetic, issues);
  const { count, idKind: kind, childStart, childList, labels, row } = model;
  const first = synthetic ? 1 : 0;
  // Escaping is injective. Nothing needs a path when all real ids are unique and nonempty.
  if (used.size === count - first && !used.has('')) return model;
  for (let i = first; i < count; i++) {
    if (kind[i] === ID_EXPLICIT && !used.get(ids[i]!)) kind[i] = ID_REPEATED;
  }
  const unique = (base: string): string => {
    let k = used.get(base);
    if (!k) { used.set(base, 2); return base; }
    let id = `${base}#${k}`;
    while (used.get(id)) id = `${base}#${++k}`;
    used.set(base, k + 1);
    used.set(id, 2);
    return id;
  };
  const name = (i: number, prefix: string | null, checkSiblings: boolean): void => {
    const part = kind[i] === ID_REPEATED ? ids[i]! : escapeId(labels[i] || String(row[i]!));
    const key = checkSiblings ? unique(part) : part;
    ids[i] = prefix === null ? key : `${prefix}/${key}`;
  };
  if (synthetic) used.set('', 2);
  else if (kind[0] !== ID_EXPLICIT) name(0, null, true);
  for (let i = 0; i < count; i++) {
    const from = childStart[i]!, to = childStart[i + 1]!;
    if (from === to) continue;
    const top = synthetic && i === 0;
    const prefix = top ? null : ids[i]!;
    const checkSiblings = top || to - from > 1;
    // Below a named parent, the unescaped separator makes paths distinct from literal ids
    // and from other families. Only siblings can collide. An only child needs no reservation.
    if (!top && checkSiblings) used.clear();
    for (let k = from; k < to; k++) {
      const c = childList[k]!;
      if (kind[c] === ID_REPEATED) name(c, prefix, checkSiblings);
    }
    for (let k = from; k < to; k++) {
      const c = childList[k]!;
      if (kind[c] === ID_GENERATED) name(c, prefix, checkSiblings);
    }
  }
  return model;
}

function readFlat(rows: readonly unknown[], rootLabel: string, issues: HierarchyIssues): HierarchyModel {
  const byId = new Map<string, number>();
  let invalidId = false;
  for (let r = 0; r < rows.length; r++) {
    const row = rows[r];
    const id = isObject(row) ? idText(row.id) : null;
    if (id !== null && !byId.has(id)) byId.set(id, r);
    else {
      invalidId = true;
      issues.sampleRow(r);
    }
  }

  // Each row has at most one parent. Only the forest reachable from the top-level rows can be placed:
  // cycles, orphans and their descendants cannot be reached from a root.
  const top = rows.length;
  const lastChild = new Int32Array(top + 1).fill(-1);
  const link = new Int32Array(top);
  let roots = 0;
  for (const r of byId.values()) {
    const key = (rows[r] as Record<string, unknown>).parent;
    const p = key === null || key === undefined || key === '' ? top : byId.get(idText(key) ?? '\u0000');
    if (p === undefined || p === r) continue;
    if (p === top) roots++;
    link[r] = lastChild[p]!;
    lastChild[p] = r;
  }

  const synthetic = roots !== 1;
  // The model parent of each source row: -1 for a real root, -2 when it was never placed.
  const modelParent = new Int32Array(top).fill(-2);
  let pending = -1;
  // Siblings were linked last first. Pushing them onto the pending list restores source order.
  const pushChildren = (p: number, modelIndex: number): void => {
    for (let r = lastChild[p]!; r >= 0;) {
      const previous = link[r]!;
      modelParent[r] = modelIndex;
      link[r] = pending;
      pending = r;
      r = previous;
    }
  };
  pushChildren(top, synthetic ? 0 : -1);
  const first = pending;
  let count = synthetic ? 1 : 0;
  while (pending >= 0) {
    const r = pending;
    pending = link[r]!;
    pushChildren(r, count++);
    // The popped stack link can now record its permanent preorder successor.
    link[r] = pending;
  }
  if (invalidId) issues.report('AX191', 'id', rows.length - byId.size);
  const omitted = byId.size + Number(synthetic) - count;
  if (omitted) {
    for (const r of byId.values()) {
      if (modelParent[r] === -2 && issues.sampleRow(r)) break;
    }
    issues.report('AX191', 'parent', omitted);
  }
  const cols = new Columns(count);
  if (synthetic) { cols.add(-1, rootLabel, '', -1, undefined); cols.idKind[0] = ID_SYNTHETIC; }
  for (let r = first; r >= 0; r = link[r]!) {
    const row = rows[r] as Record<string, unknown>;
    const id = idText(row.id)!;
    cols.add(modelParent[r]!, typeof row.label === 'string' ? row.label : id, id, r, lastChild[r]! < 0 ? row.value : undefined);
  }
  return finish(cols, synthetic, issues);
}

/** Keep exact-size columns, and release unused capacity from a nested walk. */
function trim<T extends Int32Array | Uint32Array | Uint8Array | Float64Array>(column: T, count: number): T {
  return column.length === count ? column : column.slice(0, count) as T;
}

function finish(cols: Columns, syntheticRoot: boolean, issues: HierarchyIssues): HierarchyModel {
  const count = cols.count;
  const parent = trim(cols.parent, count);
  const depth = trim(cols.depth, count);
  const row = trim(cols.row, count);
  const childStart = new Int32Array(count + 1);
  const sibling = new Int32Array(count);
  const value = trim(cols.value, count);
  const mant = new Float64Array(count);
  const expo = new Int32Array(count);
  const state = trim(cols.state, count);
  let maxDepth = 0;
  for (let i = 0; i < count; i++) {
    if (depth[i]! > maxDepth) maxDepth = depth[i]!;
    if (parent[i]! >= 0) sibling[i] = childStart[parent[i]!]!++;
  }
  // Start with exclusive ends. Filling backwards turns the same offsets into starts.
  for (let i = 1; i <= count; i++) childStart[i]! += childStart[i - 1]!;
  const childList = new Int32Array(Math.max(0, count - 1));
  for (let i = count - 1; i > 0; i--) {
    const p = parent[i]!;
    if (p >= 0) childList[--childStart[p]!] = i;
  }
  let badCount = 0;
  let overflow = 0;
  // Bottom-up: in pre-order every descendant comes after its node, so a reverse pass sees children first.
  for (let i = count - 1; i >= 0; i--) {
    const from = childStart[i]!, to = childStart[i + 1]!;
    // A made-up root is a branch even with nothing under it: it has no value of its own to be invalid.
    if (to > from || (i === 0 && syntheticRoot)) {
      state[i] = BRANCH;
      value[i] = 0;
      // Sum the children at the scale of the largest: every term is below 2, the largest at least 1.
      let top = -Infinity, sum = 0;
      for (let k = from; k < to; k++) { const c = childList[k]!; if (mant[c]! > 0 && expo[c]! > top) top = expo[c]!; }
      for (let k = from; k < to; k++) {
        const c = childList[k]!;
        if (mant[c]! > 0) sum += ldexp(mant[c]!, expo[c]! - top);
        if (state[c] === BRANCH || state[c] === LEAF_VALUE) value[i]! += value[c]!;
      }
      if (sum > 0) { setScaled(mant, expo, i, sum); expo[i]! += top; }
      if (value[i] === Infinity) overflow++;
      continue;
    }
    if (state[i] === LEAF_VALUE) {
      const v = value[i]!;
      if (v > 0) setScaled(mant, expo, i, v);
    } else {
      badCount++;
      if (row[i]! >= 0) issues.sampleRow(row[i]!);
    }
  }
  if (badCount) issues.report('AX190', 'value', badCount);
  if (overflow) {
    issues.report('AX190', 'value', overflow, {
      detail: `The hierarchy has ${overflow} branch total${overflow === 1 ? '' : 's'} above the largest double (about 1.8e308). Proportions are drawn exactly from scaled values; those totals read "more than" the largest double.`,
    });
  }
  if (count === 0 || !(mant[0]! > 0)) issues.report('AX192');
  return {
    count, parent, depth, childStart, childList, sibling, value, mant, expo, state, row,
    labels: cols.labels, ids: cols.ids, idKind: trim(cols.idKind, count), maxDepth, syntheticRoot,
  };
}

/** Share of the parent (0–1), or null for the root and for a node whose parent has nothing to share. */
export function shareOfParent(m: HierarchyModel, i: number): number | null {
  const p = m.parent[i]!;
  return p < 0 ? null : ratio(m, i, p);
}

/** Share of the whole tree (0–1), always of the original root whatever is drilled, or null when the tree has nothing to share. */
export function shareOfRoot(m: HierarchyModel, i: number): number | null {
  return m.count ? ratio(m, i, 0) : null;
}

/** Labels from the root (included) down to node i. */
export function pathOf(m: HierarchyModel, i: number): string[] {
  const out: string[] = [];
  for (let k = i; k >= 0; k = m.parent[k]!) out.push(m.labels[k]!);
  return out.reverse();
}

/** Whether `node` lies in the subtree of `root` (itself included). */
export function within(m: HierarchyModel, root: number, node: number): boolean {
  for (let k = node; k >= 0; k = m.parent[k]!) if (k === root) return true;
  return false;
}

export function indexOfId(m: HierarchyModel, id: string): number {
  for (let i = 0; i < m.count; i++) if (m.ids[i] === id) return i;
  return -1;
}

/**
 * The node of `next` that is node `i` of `prev`, or -1 when that identity is gone or cannot be told apart.
 * Node 0 is always node 0: the top-level view stays the top-level view whatever id it now has. Otherwise the
 * id must be held by the same kind of identity. A flat id and an explicit id used once name the node alone.
 * A path (repeated explicit or generated) is only the same node when every ancestor up to an explicit id used
 * once (or the root) is also held by the same kind with the same id: a path string can be reused when an
 * explicit id takes over, or gives up, a name a generated ancestor had. Walks the two ancestor chains in
 * place; allocates nothing.
 */
export function restoreIndex(prev: HierarchyModel, i: number, next: HierarchyModel): number {
  if (i <= 0 || next.count === 0) return 0;
  const n = indexOfId(next, prev.ids[i]!);
  if (n < 0) return -1;
  let a = i, b = n;
  for (;;) {
    const k = prev.idKind[a]!;
    if (k !== next.idKind[b]! || prev.ids[a] !== next.ids[b]) return -1;
    if (k === ID_FLAT || k === ID_EXPLICIT) return n;
    a = prev.parent[a]!;
    b = next.parent[b]!;
    if (a < 0 || b < 0) return a === b ? n : -1;
  }
}

/** End (exclusive) of the pre-order range that holds the subtree of `root`: a subtree is contiguous in pre-order. */
export function subtreeEnd(m: HierarchyModel, root: number): number {
  const d = m.depth[root]!;
  let i = root + 1;
  while (i < m.count && m.depth[i]! > d) i++;
  return i;
}
