// W14: <axylo-chart> moved into another document (an iframe, a popout window, document.adoptNode).
// The fake DOM below is the one web-components.test.ts uses, copied because that file exports nothing.
import { describe, expect, it } from "vitest";
import type { ChartDriver, Diagnostic, TablePage } from "axylo/shell";
import { registerAxyloChart, type AxyloChartElement } from "../src/index.js";

// ---------------------------------------------------------------------------
// Minimal, spec-faithful fake DOM + Shadow DOM + CustomElementRegistry
// ---------------------------------------------------------------------------

interface FakeEvent {
  readonly type: string;
  readonly bubbles: boolean;
  readonly composed: boolean;
  readonly detail: unknown;
  preventDefault(): void;
}

class FakeCustomEvent implements FakeEvent {
  readonly type: string;
  readonly bubbles: boolean;
  readonly composed: boolean;
  readonly detail: unknown;
  constructor(type: string, init?: { bubbles?: boolean; composed?: boolean; detail?: unknown }) {
    this.type = type;
    this.bubbles = !!init?.bubbles;
    this.composed = !!init?.composed;
    this.detail = init?.detail;
  }
  preventDefault(): void {}
}

class FakeCSSStyleSheet {
  cssText = "";
  replaceSyncCount = 0;
  replaceSync(text: string): void {
    this.cssText = text;
    this.replaceSyncCount++;
  }
}

class FakeShadowRoot {
  readonly mode: "open" | "closed";
  readonly host: FakeHTMLElement;
  readonly children: FakeHTMLElement[] = [];
  adoptedStyleSheets: FakeCSSStyleSheet[] = [];

  constructor(host: FakeHTMLElement, mode: "open" | "closed") {
    this.host = host;
    this.mode = mode;
  }

  get isConnected(): boolean {
    return this.host.isConnected;
  }

  getRootNode(): FakeShadowRoot {
    return this;
  }

  append(...nodes: FakeHTMLElement[]): void {
    for (const node of nodes) {
      if (node.parentNode) node.remove();
      node.parentNode = this;
      this.children.push(node);
      node._syncConnected(this.isConnected);
    }
  }
}

class FakeHTMLElement {
  localName = "div";
  tagName = "DIV";
  ownerDocument!: FakeDocument;
  parentNode: FakeHTMLElement | FakeShadowRoot | null = null;
  children: FakeHTMLElement[] = [];
  attrs = new Map<string, string>();
  textContent: string | null = "";
  hidden = false;
  style: Record<string, string> = {};
  shadowRoot: FakeShadowRoot | null = null;
  clientWidth = 640;
  clientHeight = 360;
  listeners = new Map<string, Set<(e: unknown) => void>>();
  private _connected = false;

  get isConnected(): boolean {
    return this._connected;
  }

  get className(): string {
    return this.attrs.get("class") ?? "";
  }
  set className(v: string) {
    this.setAttribute("class", v);
  }

  get id(): string {
    return this.attrs.get("id") ?? "";
  }
  set id(v: string) {
    this.setAttribute("id", v);
  }

  get parentElement(): FakeHTMLElement | null {
    return this.parentNode instanceof FakeHTMLElement ? this.parentNode : null;
  }

  get lastElementChild(): FakeHTMLElement | null {
    return this.children[this.children.length - 1] ?? null;
  }

  getRootNode(): FakeHTMLElement | FakeShadowRoot | FakeDocument {
    let cur: FakeHTMLElement | FakeShadowRoot = this;
    while (cur instanceof FakeHTMLElement && cur.parentNode) {
      cur = cur.parentNode;
    }
    return cur;
  }

  attachShadow(init: { mode: "open" | "closed" }): FakeShadowRoot {
    if (this.shadowRoot) throw new Error("Shadow root already attached");
    this.shadowRoot = new FakeShadowRoot(this, init.mode);
    return this.shadowRoot;
  }

  setAttribute(name: string, value: string): void {
    const prev = this.attrs.has(name) ? this.attrs.get(name)! : null;
    const next = String(value);
    this.attrs.set(name, next);
    this._notifyAttr(name, prev, next);
  }

  getAttribute(name: string): string | null {
    return this.attrs.has(name) ? this.attrs.get(name)! : null;
  }

  hasAttribute(name: string): boolean {
    return this.attrs.has(name);
  }

  removeAttribute(name: string): void {
    if (!this.attrs.has(name)) return;
    const prev = this.attrs.get(name)!;
    this.attrs.delete(name);
    this._notifyAttr(name, prev, null);
  }

  private _notifyAttr(name: string, prev: string | null, next: string | null): void {
    const ctor = this.constructor as { observedAttributes?: readonly string[] };
    const cb = (
      this as unknown as {
        attributeChangedCallback?: (n: string, o: string | null, v: string | null) => void;
      }
    ).attributeChangedCallback;
    if (cb && ctor.observedAttributes?.includes(name)) {
      cb.call(this, name, prev, next);
    }
  }

  _syncConnected(next: boolean): void {
    if (this._connected === next) return;
    this._connected = next;
    const hook = this as unknown as {
      connectedCallback?: () => void;
      disconnectedCallback?: () => void;
    };
    if (next) hook.connectedCallback?.();
    else hook.disconnectedCallback?.();
    for (const c of this.children) c._syncConnected(next);
    if (this.shadowRoot) {
      for (const c of this.shadowRoot.children) c._syncConnected(next);
    }
  }

  append(...nodes: FakeHTMLElement[]): void {
    for (const n of nodes) this.appendChild(n);
  }

  replaceChildren(...nodes: FakeHTMLElement[]): void {
    for (const c of [...this.children]) c.remove();
    this.append(...nodes);
  }

  appendChild(node: FakeHTMLElement): FakeHTMLElement {
    if (node.parentNode) node.remove();
    node.parentNode = this;
    this.children.push(node);
    node._syncConnected(this._connected);
    return node;
  }

  insertBefore(node: FakeHTMLElement, ref: FakeHTMLElement | null): FakeHTMLElement {
    if (node.parentNode) node.remove();
    node.parentNode = this;
    const idx = ref ? this.children.indexOf(ref) : -1;
    if (idx >= 0) this.children.splice(idx, 0, node);
    else this.children.push(node);
    node._syncConnected(this._connected);
    return node;
  }

  remove(): void {
    if (!this.parentNode) return;
    const list = this.parentNode.children;
    const idx = list.indexOf(this);
    if (idx >= 0) list.splice(idx, 1);
    this.parentNode = null;
    this._syncConnected(false);
  }

  addEventListener(type: string, listener: (e: unknown) => void): void {
    let set = this.listeners.get(type);
    if (!set) this.listeners.set(type, (set = new Set()));
    set.add(listener);
  }

  removeEventListener(type: string, listener: (e: unknown) => void): void {
    const set = this.listeners.get(type);
    if (!set) return;
    set.delete(listener);
    if (!set.size) this.listeners.delete(type);
  }

  dispatchEvent(event: FakeEvent): boolean {
    let target: FakeHTMLElement | FakeShadowRoot | null = this;
    while (target) {
      if (target instanceof FakeHTMLElement) {
        const list = target.listeners.get(event.type);
        if (list) {
          for (const fn of [...list]) {
            if (typeof fn === "function") fn(event);
            else if (
              typeof (fn as { handleEvent?: (e: unknown) => void }).handleEvent === "function"
            ) {
              (fn as { handleEvent: (e: unknown) => void }).handleEvent(event);
            }
          }
        }
        if (!event.bubbles) break;
        target = target.parentNode;
      } else {
        // ShadowRoot boundary: only cross if composed === true
        if (!event.composed) break;
        target = target.host;
      }
    }
    return true;
  }

  focus(): void {}
}

class FakeCustomElementRegistry {
  private map = new Map<string, new () => FakeHTMLElement>();

  define(name: string, ctor: CustomElementConstructor): void {
    if (this.map.has(name)) {
      throw new Error(`Custom element "${name}" is already defined`);
    }
    this.map.set(name, ctor as unknown as new () => FakeHTMLElement);
  }

  get(name: string): CustomElementConstructor | undefined {
    return this.map.get(name) as unknown as CustomElementConstructor | undefined;
  }
}

class FakeDocument {
  documentElement: FakeHTMLElement;
  body: FakeHTMLElement;
  customElements = new FakeCustomElementRegistry();
  activeResizeTargets = new Set<unknown>();
  activeMutationObservers = new Set<unknown>();
  createdSheets: FakeCSSStyleSheet[] = [];
  defaultView: Record<string, unknown>;

  constructor(opts?: { withCSSStyleSheet?: boolean }) {
    this.documentElement = new FakeHTMLElement();
    this.documentElement.ownerDocument = this;
    this.documentElement.localName = "html";
    this.documentElement.tagName = "HTML";
    this.documentElement.attrs.set("lang", "en");
    this.documentElement._syncConnected(true);

    this.body = new FakeHTMLElement();
    this.body.ownerDocument = this;
    this.body.localName = "body";
    this.body.tagName = "BODY";
    this.documentElement.append(this.body);

    const doc = this;
    class TrackedResizeObserver {
      private observed = new Set<unknown>();
      observe(target: unknown): void {
        this.observed.add(target);
        doc.activeResizeTargets.add(target);
      }
      unobserve(target: unknown): void {
        this.observed.delete(target);
        doc.activeResizeTargets.delete(target);
      }
      disconnect(): void {
        for (const t of this.observed) doc.activeResizeTargets.delete(t);
        this.observed.clear();
      }
    }
    class TrackedMutationObserver {
      observe(): void {
        doc.activeMutationObservers.add(this);
      }
      disconnect(): void {
        doc.activeMutationObservers.delete(this);
      }
    }
    class RealmCSSStyleSheet extends FakeCSSStyleSheet {
      constructor() {
        super();
        doc.createdSheets.push(this);
      }
    }

    this.defaultView = {
      devicePixelRatio: 1,
      HTMLElement: FakeHTMLElement,
      CustomEvent: FakeCustomEvent,
      customElements: this.customElements,
      getComputedStyle: () => ({ getPropertyValue: () => "1" }),
      ResizeObserver: TrackedResizeObserver,
      MutationObserver: TrackedMutationObserver,
      requestAnimationFrame: (cb: () => void) => setTimeout(cb, 0) as unknown as number,
      cancelAnimationFrame: (id: number) => clearTimeout(id),
      ...(opts?.withCSSStyleSheet === false ? {} : { CSSStyleSheet: RealmCSSStyleSheet }),
    };
  }

  createElement(tag: string): FakeHTMLElement {
    const lower = tag.toLowerCase();
    const Ctor = this.customElements.get(lower) as unknown as
      | (new () => FakeHTMLElement)
      | undefined;
    const el = Ctor ? new Ctor() : new FakeHTMLElement();
    el.ownerDocument = this;
    el.localName = lower;
    el.tagName = lower.toUpperCase();
    return el;
  }

  createElementNS(_ns: string, tag: string): FakeHTMLElement {
    const el = new FakeHTMLElement();
    el.ownerDocument = this;
    el.localName = tag;
    el.tagName = tag.toUpperCase();
    return el;
  }
}

function collectElements(root: FakeHTMLElement | FakeShadowRoot, tag?: string): FakeHTMLElement[] {
  const out: FakeHTMLElement[] = [];
  const walk = (node: FakeHTMLElement | FakeShadowRoot): void => {
    if (node instanceof FakeHTMLElement && (!tag || node.localName === tag)) {
      out.push(node);
    }
    for (const c of node.children) walk(c);
  };
  walk(root);
  return out;
}

function countAllListeners(root: FakeHTMLElement | FakeShadowRoot): number {
  let total = 0;
  const walk = (node: FakeHTMLElement | FakeShadowRoot): void => {
    if (node instanceof FakeHTMLElement) {
      for (const s of node.listeners.values()) total += s.size;
      if (node.shadowRoot) walk(node.shadowRoot);
    }
    for (const c of node.children) walk(c);
  };
  walk(root);
  return total;
}

const flushMicrotasks = async (turns = 4): Promise<void> => {
  for (let i = 0; i < turns; i++) await Promise.resolve();
};

const flushMacrotask = async (): Promise<void> => {
  await new Promise((r) => setTimeout(r, 25));
  await flushMicrotasks();
};

// ---------------------------------------------------------------------------
// Lightweight spy ChartDriver backed by the real axylo/shell runtime
// ---------------------------------------------------------------------------

interface SpyOptions {
  readonly label?: string;
  readonly values: readonly number[];
  readonly emitDiagnostic?: Diagnostic;
}

interface SpyState {
  readonly values: readonly number[];
  readonly label: string;
}

interface SpyMetrics {
  prepareCalls: number;
  renderCalls: number;
  lastEnv: { width: number; height: number } | null;
  lastValues: readonly number[];
  lastDirtyMask: number;
}

function makeSpyDriver(kind = "spy"): {
  driver: ChartDriver<SpyOptions, SpyState, { i: number; v: number }>;
  metrics: SpyMetrics;
} {
  const metrics: SpyMetrics = {
    prepareCalls: 0,
    renderCalls: 0,
    lastEnv: null,
    lastValues: [],
    lastDirtyMask: 0,
  };
  const driver: ChartDriver<SpyOptions, SpyState, { i: number; v: number }> = {
    kind,
    prepare(options, sink) {
      metrics.prepareCalls++;
      if (options.emitDiagnostic) sink.report(options.emitDiagnostic);
      return {
        ok: true,
        state: { values: options.values, label: options.label ?? kind },
        dirty: 1,
      };
    },
    measureAndRender(state, env, _svg, dirtyMask) {
      metrics.renderCalls++;
      metrics.lastEnv = { width: env.width, height: env.height };
      metrics.lastValues = state.values;
      metrics.lastDirtyMask = dirtyMask;
    },
    summary(state) {
      return `${state.label}: ${state.values.length} points`;
    },
    readPoint(state, index) {
      const v = state.values[index];
      if (v === undefined) return null;
      return { index, point: { i: index, v }, text: `Point ${index}: ${v}` };
    },
    navigate(state, current, key) {
      if (!state.values.length) return -1;
      if (key === "ArrowRight") return Math.min(state.values.length - 1, current + 1);
      if (key === "ArrowLeft") return Math.max(0, current - 1);
      return current < 0 ? 0 : current;
    },
    table(state, page, pageSize): TablePage {
      return {
        columns: ["Index", "Value"],
        rows: state.values.map((v, i) => [String(i), String(v)]),
        page,
        pageSize,
        total: state.values.length,
      };
    },
  };
  return { driver, metrics };
}

function createRegisteredElement(
  doc: FakeDocument,
  tagName = "axylo-chart",
): AxyloChartElement & FakeHTMLElement {
  registerAxyloChart(
    tagName,
    doc.customElements as unknown as CustomElementRegistry,
    FakeHTMLElement as unknown as typeof HTMLElement,
  );
  return doc.createElement(tagName) as unknown as AxyloChartElement & FakeHTMLElement;
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

// DOM "adopt a node": the node leaves its tree (disconnectedCallback), it and its inclusive descendants,
// shadow trees included, take the new node document, and adoptedCallback(old, new) runs. CSSOM: a shadow root
// whose node document changes has its adoptedStyleSheets cleared, since a constructed sheet belongs to the
// document it was constructed in. connectedCallback follows when the node is inserted.
function adoptInto(
  el: AxyloChartElement & FakeHTMLElement,
  from: FakeDocument,
  to: FakeDocument,
): void {
  el.remove();
  const rehome = (node: FakeHTMLElement): void => {
    node.ownerDocument = to;
    for (const child of node.children) rehome(child);
    if (node.shadowRoot) {
      node.shadowRoot.adoptedStyleSheets = [];
      for (const child of node.shadowRoot.children) rehome(child);
    }
  };
  rehome(el);
  (el as unknown as { adoptedCallback?: (a: unknown, b: unknown) => void }).adoptedCallback?.(
    from,
    to,
  );
  to.body.append(el);
}

describe("@axylo/web-components: an element adopted into another document", () => {
  const mounted = async (shadow: boolean) => {
    const from = new FakeDocument();
    const to = new FakeDocument();
    const el = createRegisteredElement(from);
    const { driver, metrics } = makeSpyDriver("line");
    el.driver = driver;
    el.options = { values: [1, 2, 3] };
    if (shadow) el.shadow = true;
    from.body.append(el);
    await el.ready;
    await flushMacrotask();
    return { from, to, el, metrics };
  };

  it("light DOM: the chart follows its box in the new document and the old document keeps no handle", async () => {
    const { from, to, el, metrics } = await mounted(false);
    // A chart with no fixed size follows its box, so the document it is in observes it.
    expect(from.activeResizeTargets.size).toBeGreaterThan(0);
    expect(to.activeResizeTargets.size).toBe(0);
    const paints = metrics.renderCalls;

    adoptInto(el, from, to);
    await el.ready;
    await flushMacrotask();

    expect(el.chart).not.toBeNull();
    expect(collectElements(el, "figure")).toHaveLength(1);
    expect(from.activeResizeTargets.size).toBe(0);
    expect(from.activeMutationObservers.size).toBe(0);
    expect(to.activeResizeTargets.size).toBeGreaterThan(0);
    expect(metrics.renderCalls).toBeGreaterThan(paints);

    el.remove();
    await flushMicrotasks();
    expect(el.chart).toBeNull();
    expect(to.activeResizeTargets.size).toBe(0);
    expect(to.activeMutationObservers.size).toBe(0);
  });

  it("shadow mode: the stylesheets the adoption cleared are adopted again, built in the new document", async () => {
    const { from, to, el } = await mounted(true);
    const root = (el as unknown as FakeHTMLElement).shadowRoot!;
    expect(root.adoptedStyleSheets.length).toBeGreaterThan(0);
    expect(root.adoptedStyleSheets.every((sheet) => from.createdSheets.includes(sheet))).toBe(true);

    adoptInto(el, from, to);
    await el.ready;
    await flushMacrotask();

    expect(el.chart).not.toBeNull();
    expect(collectElements(root, "figure")).toHaveLength(1);
    expect(root.adoptedStyleSheets.length).toBeGreaterThan(0);
    expect(root.adoptedStyleSheets.every((sheet) => to.createdSheets.includes(sheet))).toBe(true);
    expect(from.activeResizeTargets.size).toBe(0);
  });

  it("adopted without being inserted: the chart is torn down, and inserting it later mounts in the new document", async () => {
    const { from, to, el } = await mounted(false);
    el.remove();
    (el as unknown as FakeHTMLElement).ownerDocument = to;
    (el as unknown as { adoptedCallback?: (a: unknown, b: unknown) => void }).adoptedCallback?.(
      from,
      to,
    );
    await flushMicrotasks();
    expect(el.chart).toBeNull();
    expect(from.activeResizeTargets.size).toBe(0);

    to.body.append(el);
    await el.ready;
    await flushMacrotask();
    expect(el.chart).not.toBeNull();
    expect(to.activeResizeTargets.size).toBeGreaterThan(0);
  });
});
