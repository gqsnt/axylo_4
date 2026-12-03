// Positional reconciler for non-keyed drivers: the n-th write of a pass reuses the n-th node the cursor wrote on
// the previous pass. It only ever moves or removes nodes it created itself, so overlays, clip paths and feature
// layers sharing the parent stay where they are.

type Attrs = Record<string, string | number | null>;

interface Slot {
  node: Element;
  // Attribute names this cursor wrote last pass, in write order. Order matters: a retained node must serialise
  // byte-identically to a fresh one, so a pass that changes the name sequence rewrites the owned attributes.
  keys: string[];
  text: boolean;
}

const SVG = "http://www.w3.org/2000/svg";
const tagOf = (node: Element): string => node.localName ?? node.tagName.toLowerCase();

function nextOf(parent: Element, node: Element): Element | null {
  if ("nextElementSibling" in node) return node.nextElementSibling;
  // Minimal DOMs (SSR, test fakes) expose only `children`; owned runs usually sit near the end.
  const list = parent.children;
  for (let i = list.length; i-- > 0;) if (list[i] === node) return list[i + 1] ?? null;
  return null;
}

export class SvgCursor {
  private slots: Slot[] = [];
  private at = 0;
  // The node that followed the owned run, so growth lands before overlays rather than on top of them.
  private tail: Element | null = null;

  constructor(private readonly parent: Element) {}

  begin(before: Element | null = null): this {
    const { parent, slots } = this;
    this.at = 0;
    let last: Element | null = null,
      lost = false;
    for (const slot of slots)
      if (slot.node.parentNode === parent) last = slot.node;
      else lost = true;
    this.tail = last ? nextOf(parent, last) : before?.parentNode === parent ? before : null;
    if (lost) {
      // Someone cleared or rearranged the run; start over rather than guess at positions.
      for (const slot of slots) if (slot.node.parentNode === parent) slot.node.remove();
      slots.length = 0;
    }
    return this;
  }

  write(tag: string, attrs: Attrs, text?: string): Element {
    const { parent, slots } = this;
    let slot = slots[this.at];
    if (!slot || tagOf(slot.node) !== tag) {
      const node = parent.ownerDocument.createElementNS(SVG, tag);
      const ref = slot?.node ?? (this.tail?.parentNode === parent ? this.tail : null);
      if (ref) parent.insertBefore(node, ref);
      else parent.appendChild(node);
      if (slot) {
        slot.node.remove();
        slot.node = node;
        slot.keys.length = 0;
        slot.text = false;
      } else slots.push((slot = { node, keys: [], text: false }));
    }
    this.at++;
    const { node, keys } = slot;
    let same = true,
      count = 0;
    for (const key in attrs) if (attrs[key] != null && keys[count++] !== key) same = false;
    if (!same || count !== keys.length) {
      for (const key of keys) node.removeAttribute(key);
      keys.length = 0;
    }
    for (const key in attrs) {
      const raw = attrs[key];
      if (raw == null) continue;
      const value = "" + raw;
      if (node.getAttribute(key) !== value) node.setAttribute(key, value);
      if (keys.length < count) keys.push(key);
    }
    if (text !== undefined || slot.text) {
      const want = text ?? "";
      const first = node.firstChild;
      // Empty text goes through textContent so no empty Text node is left behind to change the serialisation.
      if (want && first && first === node.lastChild && first.nodeType === 3) {
        if ((first as Text).data !== want) (first as Text).data = want;
      } else if (node.textContent !== want) node.textContent = want;
      slot.text = text !== undefined;
    }
    return node;
  }

  finish(): void {
    const { parent, slots } = this;
    for (let i = this.at; i < slots.length; i++)
      if (slots[i]!.node.parentNode === parent) slots[i]!.node.remove();
    slots.length = this.at;
  }
}

let cursors: WeakMap<Element, SvgCursor> | undefined;

/** The cursor that owns positional children of `parent`, rewound for a new pass. */
export function beginCursor(parent: Element, before?: Element | null): SvgCursor {
  const cache = (cursors ??= new WeakMap());
  let cursor = cache.get(parent);
  if (!cursor) cache.set(parent, (cursor = new SvgCursor(parent)));
  return cursor.begin(before);
}
