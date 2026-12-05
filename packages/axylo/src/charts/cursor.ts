import { clearSvg, svgChild } from "./basic-core.js";
import { SVG_NS, setAttr, setText } from "../shell/dom.js";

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

export { cursors as cursorSlots };

/** Only unclaimed matching markup needs clearing. The cursor already owns every live mark. */
export function gridLayer(svg: SVGSVGElement, cls: string) {
  for (let i = svg.children.length; i-- > 0;) {
    const group = svg.children[i]!;
    if (group.getAttribute("class") === cls) {
      if (!cursors.has(group)) clearSvg(group);
      return group;
    }
  }
  return svgChild(svg, "g", { class: cls });
}

function trimAttrs(node: Element, keys: string[], keep: number) {
  while (keys.length > keep) node.removeAttribute(keys.pop()!);
}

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
        const node = parent.ownerDocument.createElementNS(SVG_NS, tag);
        parent.insertBefore(node, slot?.[0] ?? (tail?.parentNode === parent ? tail : null));
        slot?.[0].remove();
        slots[at - 1] = slot = [node, [], false];
      }
      const [node, keys] = slot;
      let count = 0;
      for (const key in attrs) {
        const raw = attrs[key];
        if (raw == null) continue;
        if (keys[count] !== key) {
          // Keep the ordered prefix. Only the remaining owned attributes need reinsertion.
          trimAttrs(node, keys, count);
          keys.push(key);
        }
        setAttr(node, key, raw);
        count++;
      }
      trimAttrs(node, keys, count);
      if (text !== undefined || slot[2]) {
        if (text) setText(node, text);
        else if (node.textContent) node.textContent = "";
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
