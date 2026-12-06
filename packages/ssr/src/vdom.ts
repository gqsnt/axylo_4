// Lean zero-DOM virtual node tree for server-side rendering of axylo drivers.
// Strict-CSP compliant: inline style mutations are no-ops and `style` attributes are never serialized.

export const SVG_NS = 'http://www.w3.org/2000/svg';

const VALID_TAG = /^[A-Za-z][A-Za-z0-9:-]*$/;
const VALID_ATTR = /^[A-Za-z_:][A-Za-z0-9_.:-]*$/;
const VOID_HTML = /^(?:area|base|br|col|embed|hr|img|input|link|meta|param|source|track|wbr)$/;

// A label is the page's data, often pasted from somewhere else, and XML 1.0 has no spelling for a C0 control
// (other than tab and the line ends), U+FFFE or U+FFFF: not raw and not as a character reference. One such
// character makes the whole standalone SVG ill-formed, which an image decoder or rasterizer rejects outright.
// Vertical tab and form feed are how office suites store a soft line break, so they keep the words apart.
const SWAP: Readonly<Record<string, string>> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;', '\v': ' ', '\f': ' ' };

// A table cell is the driver's data: a series named 2024 arrives as a number, which the DOM would print.
// A null cell (a category that is a SQL NULL) is no text, as the mounted table's textContent = null is:
// the server must not print the word "null" where the browser leaves the cell empty.
// Declarations, not calls, at module scope: a bundler that ignores pure annotations must still be able to drop
// this module from a bare import.
export const escapeText = (value: string): string => ('' + (value ?? '')).replace(/[&<>\0-\x08\v\f\x0E-\x1F￾￿]/g, (c) => SWAP[c] ?? '');

export const escapeAttr = (value: string): string => ('' + (value ?? '')).replace(/[&<>"'\0-\x08\v\f\x0E-\x1F￾￿]/g, (c) => SWAP[c] ?? '');

export interface VirtualStyle {
  [property: string]: unknown;
  setProperty(property: string, value: string): void;
  removeProperty(property: string): string;
  getPropertyValue(property: string): string;
}

class NoopStyle implements VirtualStyle {
  [property: string]: unknown;
  setProperty(): void {}
  removeProperty(): string {
    return '';
  }
  getPropertyValue(): string {
    return '';
  }
}

export interface VirtualClassList {
  add(...tokens: string[]): void;
  remove(...tokens: string[]): void;
  toggle(token: string, force?: boolean): boolean;
  contains(token: string): boolean;
}

class ClassListImpl implements VirtualClassList {
  constructor(private readonly _el: VirtualElement) {}

  private _read(): string[] {
    const raw = this._el.getAttribute('class');
    return raw ? raw.trim().split(/\s+/).filter(Boolean) : [];
  }

  private _write(list: string[]): void {
    if (list.length) this._el.setAttribute('class', list.join(' '));
    else this._el.removeAttribute('class');
  }

  add(...tokens: string[]): void {
    const list = this._read();
    for (const t of tokens) if (t && !list.includes(t)) list.push(t);
    this._write(list);
  }

  remove(...tokens: string[]): void {
    this._write(this._read().filter((c) => !tokens.includes(c)));
  }

  toggle(token: string, force?: boolean): boolean {
    const has = this.contains(token);
    const want = force === undefined ? !has : force;
    // add() and remove() rewrite the attribute, so a toggle that changes nothing must not reach them.
    if (token && !!want !== has) want ? this.add(token) : this.remove(token);
    return want;
  }

  contains(token: string): boolean {
    return this._read().includes(token);
  }
}

export interface VirtualRect {
  readonly left: number;
  readonly top: number;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly right: number;
  readonly bottom: number;
}

export interface VirtualBBox {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export class VirtualElement {
  readonly tagName: string;
  readonly localName: string;
  readonly namespaceURI: string | null;
  readonly ownerDocument: VirtualDocument;
  readonly children: VirtualElement[] = [];
  parentNode: VirtualElement | null = null;
  clientWidth = 0;
  clientHeight = 0;

  private readonly _attrs = new Map<string, string>();
  private _text = '';
  private _style?: VirtualStyle;
  private _classList?: VirtualClassList;

  constructor(ownerDocument: VirtualDocument, tag: string, namespaceURI: string | null) {
    if (!VALID_TAG.test(tag)) throw new Error(`@axylo/ssr: invalid tag name "${tag}"`);
    this.ownerDocument = ownerDocument;
    this.namespaceURI = namespaceURI;
    const isSvg = namespaceURI === SVG_NS;
    this.localName = isSvg ? tag : tag.toLowerCase();
    this.tagName = isSvg ? tag : tag.toUpperCase();
  }

  get style(): VirtualStyle {
    return (this._style ??= new NoopStyle());
  }

  get classList(): VirtualClassList {
    return (this._classList ??= new ClassListImpl(this));
  }

  get parentElement(): VirtualElement | null {
    return this.parentNode;
  }

  get firstElementChild(): VirtualElement | null {
    return this.children[0] ?? null;
  }

  get lastElementChild(): VirtualElement | null {
    return this.children[this.children.length - 1] ?? null;
  }

  get firstChild(): VirtualElement | null {
    return this.children[0] ?? null;
  }

  get lastChild(): VirtualElement | null {
    return this.children[this.children.length - 1] ?? null;
  }

  get id(): string {
    return this._attrs.get('id') ?? '';
  }

  set id(value: string) {
    this.setAttribute('id', value);
  }

  get className(): string {
    return this._attrs.get('class') ?? '';
  }

  set className(value: string) {
    this.setAttribute('class', value);
  }

  get lang(): string {
    return this._attrs.get('lang') ?? '';
  }

  set lang(value: string) {
    this.setAttribute('lang', value);
  }

  get textContent(): string {
    if (this.children.length === 0) return this._text;
    let out = this._text;
    for (const c of this.children) out += c.textContent;
    return out;
  }

  set textContent(value: string | null) {
    for (const c of this.children) c.parentNode = null;
    this.children.length = 0;
    this._text = '' + (value ?? '');
  }

  setAttribute(name: string, value: string): void {
    if (!VALID_ATTR.test(name)) throw new Error(`@axylo/ssr: invalid attribute name "${name}"`);
    if (name.toLowerCase() === 'style') return;
    this._attrs.set(name, '' + value);
  }

  getAttribute(name: string): string | null {
    return this._attrs.get(name) ?? null;
  }

  hasAttribute(name: string): boolean {
    return this._attrs.has(name);
  }

  removeAttribute(name: string): void {
    this._attrs.delete(name);
  }

  getAttributeNames(): string[] {
    return [...this._attrs.keys()];
  }

  attrEntries(): IterableIterator<[string, string]> {
    return this._attrs.entries();
  }

  appendChild<T extends VirtualElement>(child: T): T {
    if (child.parentNode) child.remove();
    child.parentNode = this;
    this.children.push(child);
    return child;
  }

  insertBefore<T extends VirtualElement>(child: T, ref: VirtualElement | null): T {
    if (child === ref) return child;
    if (child.parentNode) child.remove();
    const idx = ref ? this.children.indexOf(ref) : -1;
    if (idx >= 0) this.children.splice(idx, 0, child);
    else this.children.push(child);
    child.parentNode = this;
    return child;
  }

  append(...nodes: readonly (VirtualElement | string)[]): void {
    for (const node of nodes) {
      if (typeof node === 'string') this._text += node;
      else this.appendChild(node);
    }
  }

  replaceChildren(...nodes: readonly (VirtualElement | string)[]): void {
    for (const c of this.children) c.parentNode = null;
    this.children.length = 0;
    this._text = '';
    this.append(...nodes);
  }

  removeChild<T extends VirtualElement>(child: T): T {
    const idx = this.children.indexOf(child);
    if (idx >= 0) {
      this.children.splice(idx, 1);
      child.parentNode = null;
    }
    return child;
  }

  remove(): void {
    const parent = this.parentNode;
    if (!parent) return;
    const idx = parent.children.indexOf(this);
    if (idx >= 0) parent.children.splice(idx, 1);
    this.parentNode = null;
  }

  getBoundingClientRect(): VirtualRect {
    const box = (this._attrs.get('viewBox') ?? '').trim().split(/[\s,]+/);
    const size = (name: string, at: number, fallback: number): number => {
      let n = Number(this._attrs.get(name));
      if (!(n > 0)) n = Number(box[at]);
      return n > 0 && n < Infinity ? n : fallback;
    };
    const w = size('width', 2, this.clientWidth);
    const h = size('height', 3, this.clientHeight);
    return { left: 0, top: 0, x: 0, y: 0, width: w, height: h, right: w, bottom: h };
  }

  getBBox(): VirtualBBox {
    let x = Number(this._attrs.get('x')) || 0;
    let y = Number(this._attrs.get('y')) || 0;
    let width = Number(this._attrs.get('width')) || this.clientWidth;
    let height = Number(this._attrs.get('height')) || this.clientHeight;
    if (this.localName === 'text' || this._text.length > 0) {
      // The size is an estimate, the place is not: a driver that asks whether two labels collide compares these
      // boxes, and with every one at the origin each label after the first collided and was dropped (graph).
      width = this.textContent.length * 7;
      height = 12;
      // Start and end are the anchors the drivers write; a middle anchor is still read as start.
      if (this._attrs.get('text-anchor') === 'end') x -= width;
      // Glyphs rise from the baseline at y; text that was never placed keeps its box at the origin.
      if (y) y -= 10;
    }
    return { x, y, width, height };
  }

  toHTML(): string {
    const tag = this.localName;
    let out = `<${tag}`;
    for (const [key, value] of this._attrs) {
      out += ` ${key}="${escapeAttr(value)}"`;
    }
    const isSvg = this.namespaceURI === SVG_NS;
    if (!isSvg && VOID_HTML.test(tag)) return `${out}>`;
    if (isSvg && this.children.length === 0 && this._text.length === 0 && tag !== 'svg') return `${out}/>`;
    out += '>';
    if (this._text.length > 0) out += escapeText(this._text);
    for (const c of this.children) out += c.toHTML();
    return `${out}</${tag}>`;
  }
}

export interface VirtualDocumentOptions {
  readonly locale?: string;
  readonly dpr?: number;
}

export class VirtualDocument {
  readonly documentElement: VirtualElement;
  readonly defaultView: { readonly devicePixelRatio: number };

  constructor(options?: VirtualDocumentOptions) {
    const dpr = options?.dpr;
    // A ratio that is not a finite positive number (NaN, 0, negative, infinite) is read as 1, as a browser would.
    this.defaultView = { devicePixelRatio: dpr! > 0 && dpr! < Infinity ? dpr! : 1 };
    this.documentElement = this.createElement('html');
    this.documentElement.lang = options?.locale ?? 'en';
  }

  createElement(tag: string): VirtualElement {
    return new VirtualElement(this, tag, null);
  }

  createElementNS(ns: string | null, tag: string): VirtualElement {
    return new VirtualElement(this, tag, ns);
  }
}
