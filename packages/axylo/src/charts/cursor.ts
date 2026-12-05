import { clearSvg, svgChild } from "./basic-core.js";
import { SVG_NS, setAttr, setText } from "../shell/dom.js";
import type { CursorSlots, SsrSeeds } from "../shell/adopt.js";

type Attrs = Record<string, string | number | null>;
const cursors = new WeakMap<Element, CursorSlots>();

export function adoptCursors(
  parent: Element,
  seeds: SsrSeeds,
  start = 0,
  end = parent.children.length,
): void {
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

function matches(attrs: Attrs, keys: readonly string[]): boolean {
  let at = 0;
  for (const key in attrs) if (attrs[key] != null && keys[at++] !== key) return false;
  return at === keys.length;
}

export function beginCursor(parent: Element, before: Element | null = null) {
  let cursor = cursors.get(parent);
  if (!cursor) cursors.set(parent, (cursor = [[], [], []]));
  const [nodes, keys, textFlags] = cursor;
  let at = 0;
  let previous: readonly string[] | undefined;
  let last: Element | null = null,
    lost = false;
  for (const node of nodes) {
    if (node.parentNode === parent) last = node;
    else lost = true;
  }
  let tail: Element | null | undefined = last
    ? last.nextElementSibling
    : before?.parentNode === parent
      ? before
      : null;
  if (tail === undefined)
    tail = parent.children[Array.prototype.indexOf.call(parent.children, last) + 1];
  const finish = (): void => {
    for (let i = at; i < nodes.length; i++) {
      const node = nodes[i]!;
      if (node.parentNode === parent) node.remove();
    }
    nodes.length = keys.length = textFlags.length = at;
  };
  // Recover a partly cleared run without disturbing siblings owned by another layer.
  if (lost) finish();
  return {
    write(tag: string, attrs: Attrs, text?: string): Element {
      const i = at++;
      let node = nodes[i],
        old: readonly string[] | undefined;
      if (node && (node.localName ?? node.tagName.toLowerCase()) === tag) old = keys[i]!;
      else {
        const next = parent.ownerDocument.createElementNS(SVG_NS, tag);
        parent.insertBefore(next, node ?? (tail?.parentNode === parent ? tail : null));
        node?.remove();
        nodes[i] = node = next;
      }
      let names: string[] | undefined;
      if (!old || !matches(attrs, old)) {
        // Reinstall in write order when the shape changes so retained SVG serializes like fresh SVG.
        if (old) for (const key of old) node.removeAttribute(key);
        // Like marks can share names without letting a changed mark mutate a sibling's list.
        keys[i] = old = previous && matches(attrs, previous) ? previous : (names = []);
      }
      previous = old;
      for (const key in attrs) {
        const raw = attrs[key];
        if (raw != null) {
          setAttr(node, key, raw);
          names?.push(key);
        }
      }
      if (text) setText(node, text);
      else if ((text !== undefined || textFlags[i]) && node.textContent) node.textContent = "";
      textFlags[i] = text !== undefined;
      return node;
    },

    finish,
  };
}

export type SvgCursor = ReturnType<typeof beginCursor>;
