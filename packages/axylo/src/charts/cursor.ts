import { setAttr } from "../shell/runtime.js";

type Attrs = Record<string, string | number | null>;
type Slot = [node: Element, keys: string[], text: boolean];

const cursors = new WeakMap<Element, Slot[]>();
type Seeds = import("../shell/adopt.js").SsrSeeds;

export function adoptCursors(parent: Element, seeds: Seeds, start = 0, end = parent.children.length): void {
  seeds.cursor(parent, cursors, start, end);
}
// A cursor's owner supplies its cache; the opt-in hydrator does the tree walk.
export const adoptRootCursor = { slots: cursors };
export const adoptSeriesCursor = { slots: cursors, series: true };

export function beginCursor(parent: Element, before: Element | null = null) {
  let slots = cursors.get(parent);
  if (!slots) cursors.set(parent, (slots = []));
  let at = 0,
    tail: Element | null = null;
  let last: Element | null = null,
    lost = false;
  for (const [node] of slots) {
    if (node.parentNode === parent) last = node;
    else lost = true;
  }
  if (last) {
    if ("nextElementSibling" in last) tail = last.nextElementSibling;
    else {
      const children = parent.children;
      tail = children[Array.prototype.indexOf.call(children, last) + 1] ?? null;
    }
  } else tail = before?.parentNode === parent ? before : null;
  // Recover a partly cleared run without disturbing siblings owned by another layer.
  if (lost) {
    for (const [node] of slots) if (node.parentNode === parent) node.remove();
    slots.length = 0;
  }
  return {
    write(tag: string, attrs: Attrs, text?: string): Element {
      let slot = slots[at++];
      if (!slot || (slot[0].localName ?? slot[0].tagName.toLowerCase()) !== tag) {
        const node = parent.ownerDocument.createElementNS("http://www.w3.org/2000/svg", tag);
        parent.insertBefore(node, slot?.[0] ?? (tail?.parentNode === parent ? tail : null));
        slot?.[0].remove();
        slots[at - 1] = slot = [node, [], false];
      }
      const [node, keys] = slot;
      let count = 0,
        same = true;
      for (const key in attrs) if (attrs[key] != null && keys[count++] !== key) same = false;
      // Attribute order must match a fresh node for identical serialization.
      if (!same || count !== keys.length) {
        for (const key of keys) node.removeAttribute(key);
        keys.length = 0;
      }
      for (const key in attrs) {
        const raw = attrs[key];
        if (raw == null) continue;
        setAttr(node, key, raw);
        if (keys.length < count) keys.push(key);
      }
      if (text !== undefined || slot[2]) {
        const want = text ?? "",
          first = node.firstChild;
        if (want && first && first === node.lastChild && first.nodeType === 3) {
          if ((first as Text).data !== want) (first as Text).data = want;
        } else if (node.textContent !== want) node.textContent = want;
        slot[2] = text !== undefined;
      }
      return node;
    },

    finish(): void {
      for (let i = at; i < slots.length; i++)
        if (slots[i]![0].parentNode === parent) slots[i]![0].remove();
      slots.length = at;
    },
  };
}

export type SvgCursor = ReturnType<typeof beginCursor>;
