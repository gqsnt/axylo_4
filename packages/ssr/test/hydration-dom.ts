// The Node fixture measures element identity and synchronous DOM operations. It has no layout engine.
import { VirtualDocument, VirtualElement } from "../src/vdom.js";

class ElementFixture extends VirtualElement {
  readonly listeners = new Map<string, Set<EventListener>>();
  get isConnected(): boolean {
    return (
      this === this.ownerDocument.documentElement ||
      !!(this.parentNode as ElementFixture | null)?.isConnected
    );
  }
  contains(other: VirtualElement | null): boolean {
    for (; other; other = other.parentNode) if (other === this) return true;
    return false;
  }
  focus(): void {
    (this.ownerDocument as DocumentFixture).activeElement = this;
    for (
      let node: ElementFixture | null = this;
      node;
      node = node.parentNode as ElementFixture | null
    )
      node.dispatch("focusin");
  }
  addEventListener(type: string, fn: EventListener): void {
    let set = this.listeners.get(type);
    if (!set) this.listeners.set(type, (set = new Set()));
    set.add(fn);
  }
  removeEventListener(type: string, fn: EventListener): void {
    this.listeners.get(type)?.delete(fn);
  }
  dispatch(type: string, key?: string): void {
    for (const fn of this.listeners.get(type) ?? [])
      fn({ type, key, preventDefault() {} } as KeyboardEvent);
  }
  override remove(): void {
    const doc = this.ownerDocument as DocumentFixture;
    if (this.contains(doc.activeElement)) doc.activeElement = doc.body;
    super.remove();
  }
}

export class DocumentFixture extends VirtualDocument {
  created = 0;
  svgCreated = 0;
  readonly body = this.createElement("body");
  activeElement = this.body;
  private frames = new Map<number, () => void>();
  private sequence = 0;
  constructor() {
    super();
    this.documentElement.append(this.body);
    Object.assign(this.defaultView, {
      getComputedStyle: () => ({ getPropertyValue: () => "" }),
      requestAnimationFrame: (fn: () => void) => {
        this.frames.set(++this.sequence, fn);
        return this.sequence;
      },
      cancelAnimationFrame: (id: number) => this.frames.delete(id),
    });
  }
  flush(): void {
    const frames = [...this.frames.values()];
    this.frames.clear();
    for (const fn of frames) fn();
  }
  override createElement(tag: string): ElementFixture {
    this.created++;
    return new ElementFixture(this, tag, null);
  }
  override createElementNS(ns: string | null, tag: string): ElementFixture {
    this.created++;
    this.svgCreated++;
    return new ElementFixture(this, tag, ns);
  }
}

export interface Parsed {
  tag: string;
  attributes: Record<string, string>;
  text: string;
  children: Parsed[];
  ns: string | null;
}

export function loadFixture(tree: Parsed) {
  const doc = new DocumentFixture();
  const host = doc.createElement("div");
  doc.body.append(host);
  const load = (item: Parsed): ElementFixture => {
    const el = item.ns ? doc.createElementNS(item.ns, item.tag) : doc.createElement(item.tag);
    for (const [k, v] of Object.entries(item.attributes)) el.setAttribute(k, v);
    el.textContent = item.text;
    for (const child of item.children) el.append(load(child));
    return el;
  };
  const figure = load(tree);
  host.append(figure);
  const stage = figure.children[1] as ElementFixture;
  const svg = stage.firstElementChild as ElementFixture;
  stage.clientWidth = host.clientWidth = Number(svg.getAttribute("width"));
  stage.clientHeight = host.clientHeight = Number(svg.getAttribute("height"));
  doc.created = doc.svgCreated = 0;
  return { doc, host, figure, svg };
}
