import path from 'node:path';
import zlib from 'node:zlib';
import { build } from 'esbuild';
import { describe, expect, it, vi } from 'vitest';
import type { ChartDriver, Diagnostic, ShellHost, TablePage } from 'axylo/shell';
import { lineDriver } from 'axylo/charts/line';
import { tooltip } from 'axylo/features/tooltip';
import { toCsv } from 'axylo/export';
import {
  createAxyloChartElement,
  registerAxyloChart,
  type AxyloChartElement,
  type AxyloChartElementConstructor,
} from '../src/index.js';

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
  cssText = '';
  replaceSyncCount = 0;
  replaceSync(text: string): void {
    this.cssText = text;
    this.replaceSyncCount++;
  }
}

class FakeShadowRoot {
  readonly mode: 'open' | 'closed';
  readonly host: FakeHTMLElement;
  readonly children: FakeHTMLElement[] = [];
  adoptedStyleSheets: FakeCSSStyleSheet[] = [];

  constructor(host: FakeHTMLElement, mode: 'open' | 'closed') {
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
  localName = 'div';
  tagName = 'DIV';
  ownerDocument!: FakeDocument;
  parentNode: FakeHTMLElement | FakeShadowRoot | null = null;
  children: FakeHTMLElement[] = [];
  attrs = new Map<string, string>();
  textContent: string | null = '';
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
    return this.attrs.get('class') ?? '';
  }
  set className(v: string) {
    this.setAttribute('class', v);
  }

  get id(): string {
    return this.attrs.get('id') ?? '';
  }
  set id(v: string) {
    this.setAttribute('id', v);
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

  attachShadow(init: { mode: 'open' | 'closed' }): FakeShadowRoot {
    if (this.shadowRoot) throw new Error('Shadow root already attached');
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
    const cb = (this as unknown as { attributeChangedCallback?: (n: string, o: string | null, v: string | null) => void })
      .attributeChangedCallback;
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
            if (typeof fn === 'function') fn(event);
            else if (typeof (fn as { handleEvent?: (e: unknown) => void }).handleEvent === 'function') {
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
    this.documentElement.localName = 'html';
    this.documentElement.tagName = 'HTML';
    this.documentElement.attrs.set('lang', 'en');
    this.documentElement._syncConnected(true);

    this.body = new FakeHTMLElement();
    this.body.ownerDocument = this;
    this.body.localName = 'body';
    this.body.tagName = 'BODY';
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
      getComputedStyle: () => ({ getPropertyValue: () => '1' }),
      ResizeObserver: TrackedResizeObserver,
      MutationObserver: TrackedMutationObserver,
      requestAnimationFrame: (cb: () => void) => setTimeout(cb, 0) as unknown as number,
      cancelAnimationFrame: (id: number) => clearTimeout(id),
      ...(opts?.withCSSStyleSheet === false ? {} : { CSSStyleSheet: RealmCSSStyleSheet }),
    };
  }

  createElement(tag: string): FakeHTMLElement {
    const lower = tag.toLowerCase();
    const Ctor = this.customElements.get(lower) as unknown as (new () => FakeHTMLElement) | undefined;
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

function makeSpyDriver(kind = 'spy'): {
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
      if (key === 'ArrowRight') return Math.min(state.values.length - 1, current + 1);
      if (key === 'ArrowLeft') return Math.max(0, current - 1);
      return current < 0 ? 0 : current;
    },
    table(state, page, pageSize): TablePage {
      return {
        columns: ['Index', 'Value'],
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
  tagName = 'axylo-chart',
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

describe('@axylo/web-components', () => {
  it('is SSR-safe on import when HTMLElement and customElements are undefined', async () => {
    expect(typeof (globalThis as Record<string, unknown>).HTMLElement).toBe('undefined');
    expect(typeof (globalThis as Record<string, unknown>).customElements).toBe('undefined');

    // Fresh dynamic import in Node (no DOM globals) must not throw or call customElements.define.
    const mod = await import('../src/index.js');
    expect(typeof mod.createAxyloChartElement).toBe('function');
    expect(typeof mod.registerAxyloChart).toBe('function');

    // Explicitly invoking without globals or arguments fails with a clear message.
    expect(() => mod.createAxyloChartElement()).toThrow(/HTMLElement/);
    expect(() => mod.registerAxyloChart()).toThrow(/customElements/);
  });

  it('supports explicit, idempotent registration and custom tag names', () => {
    const doc = new FakeDocument();
    const reg = doc.customElements as unknown as CustomElementRegistry;
    const base = FakeHTMLElement as unknown as typeof HTMLElement;

    const first = registerAxyloChart('axylo-chart', reg, base);
    const second = registerAxyloChart('axylo-chart', reg, base);
    expect(second).toBe(first);
    expect(doc.customElements.get('axylo-chart')).toBe(first);

    const custom: AxyloChartElementConstructor = registerAxyloChart('acme-viz', reg, base);
    expect(custom).not.toBe(first);
    expect(doc.customElements.get('acme-viz')).toBe(custom);
    expect(custom.observedAttributes).toEqual(['width', 'height', 'shadow']);

    const standalone = createAxyloChartElement(base);
    expect(typeof standalone).toBe('function');
  });

  it('batches synchronous driver, options, and features assignments into a single mount', async () => {
    const doc = new FakeDocument();
    const el = createRegisteredElement(doc);
    const { driver, metrics } = makeSpyDriver('line');

    let featureSetupCount = 0;
    let featureCleanupCount = 0;
    const probeFeature = {
      id: 'probe',
      setup: (_host: ShellHost<SpyOptions, { i: number; v: number }, never>) => {
        featureSetupCount++;
        return () => {
          featureCleanupCount++;
        };
      },
    };

    doc.body.append(el);
    el.driver = driver;
    el.options = { label: 'Revenue', values: [10, 20, 30] };
    el.features = [probeFeature];
    el.size = { width: 500, height: 250 };

    // Before the microtask runs, nothing is mounted yet.
    expect(el.chart).toBeNull();
    expect(metrics.prepareCalls).toBe(0);

    await el.ready;

    // Mounted exactly ONCE!
    expect(el.chart).not.toBeNull();
    expect(metrics.prepareCalls).toBe(1);
    expect(metrics.renderCalls).toBe(1);
    expect(metrics.lastEnv).toEqual({ width: 500, height: 250 });
    expect(featureSetupCount).toBe(1);
    expect(featureCleanupCount).toBe(0);

    el.remove();
    await flushMicrotasks();
    expect(el.chart).toBeNull();
    expect(featureCleanupCount).toBe(1);
  });

  it('updates options in-place via chart.update(), resizes on width/height attributes, and cleanly remounts on driver switch', async () => {
    const doc = new FakeDocument();
    const el = createRegisteredElement(doc);
    const first = makeSpyDriver('line');
    const second = makeSpyDriver('bar');

    el.setAttribute('width', '600');
    el.setAttribute('height', '300');
    el.driver = first.driver;
    el.options = { values: [1, 2, 3] };
    doc.body.append(el);
    await el.ready;

    const initialHandle = el.chart!;
    expect(initialHandle).not.toBeNull();
    expect(el.size).toEqual({ width: 600, height: 300 });
    expect(first.metrics.lastEnv).toEqual({ width: 600, height: 300 });

    const updateSpy = vi.spyOn(initialHandle, 'update');
    const resizeSpy = vi.spyOn(initialHandle, 'resize');
    const destroySpy = vi.spyOn(initialHandle, 'destroy');

    // In-place options update preserves the same chart handle.
    el.options = { values: [10, 20, 30, 40] };
    await flushMacrotask();
    expect(el.chart).toBe(initialHandle);
    expect(updateSpy).toHaveBeenCalledTimes(1);
    expect(destroySpy).not.toHaveBeenCalled();
    expect(first.metrics.lastValues).toEqual([10, 20, 30, 40]);

    // Attribute width/height updates coalesce into a single chart.resize() call.
    el.setAttribute('width', '820');
    el.setAttribute('height', '410');
    await flushMacrotask();
    expect(el.chart).toBe(initialHandle);
    expect(resizeSpy).toHaveBeenCalledTimes(1);
    expect(resizeSpy).toHaveBeenCalledWith(820, 410);
    expect(first.metrics.lastEnv).toEqual({ width: 820, height: 410 });
    expect(destroySpy).not.toHaveBeenCalled();

    // Switching driver destroys the old handle and mounts the new driver cleanly.
    el.driver = second.driver;
    el.options = { values: [5, 15] };
    await el.ready;
    expect(destroySpy).toHaveBeenCalledTimes(1);
    expect(el.chart).not.toBe(initialHandle);
    expect(el.chart).not.toBeNull();
    expect(second.metrics.prepareCalls).toBe(1);
    expect(second.metrics.renderCalls).toBe(1);
    expect(second.metrics.lastValues).toEqual([5, 15]);
    expect(second.metrics.lastEnv).toEqual({ width: 820, height: 410 });
  });

  it('axylo/export takes the <axylo-chart> element itself, in light DOM and in shadow mode alike', async () => {
    const doc = new FakeDocument();
    const mounted = async (shadow: boolean) => {
      const el = createRegisteredElement(doc);
      if (shadow) el.setAttribute('shadow', '');
      el.driver = makeSpyDriver('csv').driver;
      el.options = { values: [3, 4] };
      doc.body.append(el);
      await el.ready;
      return el;
    };
    // The spy driver's table is Index and Value, one row per value; export writes RFC 4180 with CRLF line ends.
    const csv = 'Index,Value\r\n0,3\r\n1,4\r\n';

    const light = await mounted(false);
    expect(toCsv(light as unknown as Element)).toBe(csv);

    // Shadow mode mounts on a wrapper inside the element's own shadow root; the element is still the chart
    // the page holds, and what an "Export" button hands over.
    const shadow = await mounted(true);
    expect(shadow.shadowRoot).not.toBeNull();
    expect(toCsv(shadow.chart!)).toBe(csv);
    expect(toCsv(shadow as unknown as Element)).toBe(csv);

    // An element with a shadow root that holds no chart is still refused, as is the element once emptied.
    const bare = doc.createElement('div') as unknown as FakeHTMLElement;
    bare.attachShadow({ mode: 'open' });
    expect(() => toCsv(bare as unknown as Element)).toThrow('axylo/export: not a mounted chart');
    shadow.remove();
    await Promise.resolve();
    expect(shadow.chart).toBeNull();
    expect(() => toCsv(shadow as unknown as Element)).toThrow('axylo/export: not a mounted chart');
    light.remove();
  });

  it('defaults to Light DOM and supports strict-CSP opt-in shadow mode with cached adoptedStyleSheets and zero <style> tags', async () => {
    const doc = new FakeDocument();

    // 1. Default Light DOM mode: no shadowRoot, figure mounted directly on element.
    const lightEl = createRegisteredElement(doc);
    const { driver } = makeSpyDriver('light');
    lightEl.driver = driver;
    lightEl.options = { values: [1, 2] };
    doc.body.append(lightEl);
    await lightEl.ready;

    expect(lightEl.shadow).toBe(false);
    expect(lightEl.shadowRoot).toBeNull();
    expect(collectElements(lightEl, 'figure')).toHaveLength(1);
    expect(collectElements(lightEl, 'style')).toHaveLength(0);

    // 2. Opt-in Shadow DOM mode: creates open shadowRoot, adopts AXYLO_CSS via Constructable Stylesheets,
    //    mounts inside <div class="axylo-wc-host">, and NEVER injects <style> tags.
    const shadowA = createRegisteredElement(doc);
    shadowA.setAttribute('shadow', '');
    shadowA.driver = driver;
    shadowA.options = { values: [3, 4] };
    doc.body.append(shadowA);
    await shadowA.ready;

    expect(shadowA.shadow).toBe(true);
    expect(shadowA.shadowRoot).not.toBeNull();
    expect(shadowA.shadowRoot!.mode).toBe('open');
    expect(shadowA.shadowRoot!.adoptedStyleSheets.length).toBeGreaterThanOrEqual(1);
    expect(shadowA.shadowRoot!.adoptedStyleSheets[0]!.cssText).toContain('@layer axylo');
    expect(shadowA.shadowRoot!.adoptedStyleSheets[0]!.cssText).toContain('--axylo-stylesheet');

    // Zero <style> tags anywhere in host or shadow root.
    expect(collectElements(shadowA, 'style')).toHaveLength(0);
    expect(collectElements(shadowA.shadowRoot!, 'style')).toHaveLength(0);

    // Mounted inside <div class="axylo-wc-host"> inside shadowRoot.
    const hosts = collectElements(shadowA.shadowRoot!, 'div').filter((d) => d.className === 'axylo-wc-host');
    expect(hosts).toHaveLength(1);
    expect(collectElements(hosts[0]!, 'figure')).toHaveLength(1);

    // 3. Second shadow element in the same realm reuses the exact cached CSSStyleSheet instances!
    const sheetCountAfterFirst = doc.createdSheets.length;
    const shadowB = createRegisteredElement(doc);
    shadowB.shadow = true;
    shadowB.driver = driver;
    shadowB.options = { values: [5, 6] };
    doc.body.append(shadowB);
    await shadowB.ready;

    expect(doc.createdSheets.length).toBe(sheetCountAfterFirst);
    expect(shadowB.shadowRoot!.adoptedStyleSheets).toEqual(shadowA.shadowRoot!.adoptedStyleSheets);
    expect(collectElements(shadowB.shadowRoot!, 'style')).toHaveLength(0);

    // 4. Environment without Constructable Stylesheets still never injects <style>.
    const noSheetDoc = new FakeDocument({ withCSSStyleSheet: false });
    const shadowNoCtor = createRegisteredElement(noSheetDoc);
    shadowNoCtor.shadow = true;
    shadowNoCtor.driver = driver;
    shadowNoCtor.options = { values: [7] };
    noSheetDoc.body.append(shadowNoCtor);
    await shadowNoCtor.ready;

    expect(shadowNoCtor.shadowRoot).not.toBeNull();
    expect(shadowNoCtor.shadowRoot!.adoptedStyleSheets).toHaveLength(0);
    expect(collectElements(shadowNoCtor.shadowRoot!, 'style')).toHaveLength(0);
  });

  it('forwards shell events as bubbling, composed CustomEvents (axylo-focus, axylo-select, axylo-hover, axylo-view, axylo-diagnostic)', async () => {
    const doc = new FakeDocument();
    const el = createRegisteredElement(doc);
    const { driver } = makeSpyDriver('events');

    let capturedHost: ShellHost<SpyOptions, { i: number; v: number }, never> | null = null;
    const captureFeature = {
      id: 'capture',
      setup: (host: ShellHost<SpyOptions, { i: number; v: number }, never>) => {
        capturedHost = host;
      },
    };

    const received: { type: string; bubbles: boolean; composed: boolean; detail: unknown }[] = [];
    for (const type of ['axylo-focus', 'axylo-select', 'axylo-hover', 'axylo-view', 'axylo-diagnostic']) {
      // Listen on document.body to verify bubbles: true and composed: true!
      doc.body.addEventListener(type, (e) => {
        const ce = e as FakeEvent;
        received.push({ type: ce.type, bubbles: ce.bubbles, composed: ce.composed, detail: ce.detail });
      });
    }

    el.shadow = true;
    el.driver = driver;
    el.options = {
      values: [11, 22, 33],
      emitDiagnostic: { code: 'AX100', severity: 'warning', field: 'values' },
    };
    el.features = [captureFeature];
    doc.body.append(el);
    await el.ready;

    // 1. axylo-diagnostic from mount prepare
    expect(received.some((e) => e.type === 'axylo-diagnostic' && (e.detail as Diagnostic).code === 'AX100')).toBe(true);

    // 2. axylo-focus via focusPoint()
    el.focusPoint(1);
    const focusEv = received.find((e) => e.type === 'axylo-focus');
    expect(focusEv).toBeDefined();
    expect(focusEv!.bubbles).toBe(true);
    expect(focusEv!.composed).toBe(true);
    expect(focusEv!.detail).toEqual({ index: 1, point: { i: 1, v: 22 }, text: 'Point 1: 22' });

    // 3. axylo-select via keyboard Enter on the SVG
    const svg = collectElements(el.shadowRoot!, 'svg')[0]!;
    svg.dispatchEvent({
      type: 'keydown',
      key: 'Enter',
      bubbles: false,
      composed: false,
      detail: null,
      preventDefault() {},
    } as unknown as FakeEvent);
    const selectEv = received.find((e) => e.type === 'axylo-select');
    expect(selectEv).toBeDefined();
    expect(selectEv!.bubbles).toBe(true);
    expect(selectEv!.composed).toBe(true);
    expect(selectEv!.detail).toEqual({ index: 1, point: { i: 1, v: 22 }, text: 'Point 1: 22' });

    // 4. axylo-hover and axylo-view via shell host.emit
    capturedHost!.emit!('hover', { index: 2, value: 33 });
    capturedHost!.emit!('view', [0, 10]);
    const hoverEv = received.find((e) => e.type === 'axylo-hover');
    const viewEv = received.find((e) => e.type === 'axylo-view');
    expect(hoverEv).toEqual({ type: 'axylo-hover', bubbles: true, composed: true, detail: { index: 2, value: 33 } });
    expect(viewEv).toEqual({ type: 'axylo-view', bubbles: true, composed: true, detail: [0, 10] });

    // 5. Public table & resize helpers delegate cleanly
    el.openTable(0);
    expect(collectElements(el.shadowRoot!, 'table')).toHaveLength(1);
    el.closeTable();
    expect(collectElements(el.shadowRoot!, 'table')).toHaveLength(0);
    el.resize(320, 180);
  });

  it('preserves mounted chart on synchronous DOM reparenting and leaks 0 handles/listeners/observers across 200 connect/disconnect cycles', async () => {
    const doc = new FakeDocument();
    const parentA = doc.createElement('div');
    const parentB = doc.createElement('div');
    doc.body.append(parentA, parentB);

    const el = createRegisteredElement(doc);
    const { driver, metrics } = makeSpyDriver('lifecycle');

    let activeFeatures = 0;
    const leakTracker = {
      id: 'tracker',
      setup: () => {
        activeFeatures++;
        return () => {
          activeFeatures--;
        };
      },
    };

    el.driver = driver;
    el.options = { values: [1, 2, 3] };
    el.features = [leakTracker];
    parentA.append(el);
    await el.ready;

    const handleBeforeReparent = el.chart!;
    const destroySpy = vi.spyOn(handleBeforeReparent, 'destroy');

    // Synchronous reparenting: disconnect from parentA and immediately append to parentB.
    parentB.append(el);
    await flushMicrotasks();

    expect(destroySpy).not.toHaveBeenCalled();
    expect(el.chart).toBe(handleBeforeReparent);
    expect(metrics.prepareCalls).toBe(1);
    expect(activeFeatures).toBe(1);

    // True detachment tears down after one microtask.
    el.remove();
    await flushMicrotasks();
    expect(destroySpy).toHaveBeenCalledTimes(1);
    expect(el.chart).toBeNull();
    expect(activeFeatures).toBe(0);

    // 200-cycle connect/disconnect leak test (alternating Light DOM and Shadow DOM).
    for (let i = 0; i < 200; i++) {
      parentA.append(el);
      await el.ready;
      expect(el.chart).not.toBeNull();
      expect(activeFeatures).toBe(1);

      el.remove();
      await flushMicrotasks();
      expect(el.chart).toBeNull();
      expect(activeFeatures).toBe(0);
    }

    // Zero leaked handles, feature subscriptions, observers, or DOM event listeners!
    expect(activeFeatures).toBe(0);
    expect(el.chart).toBeNull();
    expect(doc.activeResizeTargets.size).toBe(0);
    expect(doc.activeMutationObservers.size).toBe(0);
    expect(countAllListeners(el)).toBe(0);
    expect(collectElements(el, 'figure')).toHaveLength(0);
  });

  it('upgrades properties assigned before element connection', async () => {
    const doc = new FakeDocument();
    const el = createRegisteredElement(doc);
    const { driver } = makeSpyDriver('upgrade');

    // Simulate pre-upgrade own properties shadowing prototype setters.
    Object.defineProperty(el, 'driver', { value: driver, writable: true, configurable: true, enumerable: true });
    Object.defineProperty(el, 'options', { value: { values: [42] }, writable: true, configurable: true, enumerable: true });

    doc.body.append(el);
    await el.ready;

    expect(el.chart).not.toBeNull();
    expect(el.driver).toBe(driver);
    expect(el.options).toEqual({ values: [42] });
  });

  it('mounts real axylo/charts/line (streaming driver) + tooltip feature, and handles theme, focusable, shadow toggle, and null teardown', async () => {
    const doc = new FakeDocument();
    const el = createRegisteredElement(doc);
    const themeEl = doc.createElement('div');

    el.driver = lineDriver;
    el.options = {
      label: 'Visits',
      data: { x: [1, 2, 3], series: [{ name: 'Web', values: [10, 25, 18] }] },
    };
    el.features = [tooltip()];
    el.theme = themeEl as unknown as Element;
    el.focusable = false;
    el.size = { width: 480, height: 240 };
    doc.body.append(el);
    await el.ready;

    expect(el.chart).not.toBeNull();
    const svg = collectElements(el, 'svg')[0]!;
    expect(svg.getAttribute('role')).toBe('img');
    expect(svg.getAttribute('tabindex')).toBeNull();

    // Toggling focusable remounts with interactive role="application" and tabindex="0".
    const prevHandle = el.chart!;
    el.focusable = true;
    await el.ready;
    expect(el.chart).not.toBe(prevHandle);
    const svgAfter = collectElements(el, 'svg')[0]!;
    expect(svgAfter.getAttribute('role')).toBe('application');
    expect(svgAfter.getAttribute('tabindex')).toBe('0');

    // Toggling shadow true -> false cleanly moves between Shadow DOM and Light DOM.
    el.shadow = true;
    await el.ready;
    expect(el.shadowRoot).not.toBeNull();
    expect(collectElements(el.shadowRoot!, 'figure')).toHaveLength(1);
    expect(collectElements(el, 'figure')).toHaveLength(0);

    el.shadow = false;
    await el.ready;
    expect(collectElements(el.shadowRoot!, 'div')).toHaveLength(0);
    expect(collectElements(el, 'figure')).toHaveLength(1);
    // The shadow root outlives shadow mode, and a shadow root without a slot renders none of the host's light
    // children: exactly one default slot must project the light-DOM chart.
    expect(collectElements(el.shadowRoot!, 'slot')).toHaveLength(1);
    expect(collectElements(el.shadowRoot!, 'slot')[0]!.getAttribute('name')).toBeNull();

    // Back into shadow mode: the slot goes, so the shadow tree holds the chart alone; and out again leaves one slot.
    el.shadow = true;
    await el.ready;
    expect(collectElements(el.shadowRoot!, 'slot')).toHaveLength(0);
    expect(collectElements(el.shadowRoot!, 'figure')).toHaveLength(1);
    expect(collectElements(el, 'figure')).toHaveLength(0);
    el.shadow = false;
    await el.ready;
    expect(collectElements(el.shadowRoot!, 'slot')).toHaveLength(1);
    expect(collectElements(el.shadowRoot!, 'figure')).toHaveLength(0);
    expect(collectElements(el, 'figure')).toHaveLength(1);

    // Clearing driver tears down cleanly; setting again mounts fresh.
    el.driver = null;
    await flushMicrotasks();
    expect(el.chart).toBeNull();
    expect(collectElements(el, 'figure')).toHaveLength(0);

    // Disconnecting before a scheduled mount resolves el.ready without mounting.
    el.driver = lineDriver;
    const pending = el.ready;
    el.remove();
    await pending;
    expect(el.chart).toBeNull();
  });
});

// The shell destroys a chart by itself in two cases the element does not drive: a first frame that throws
// (the mount is rolled back and `ready` rejects) and a figure that leaves the document while its host stays
// (a DOM morph or `replaceChildren()` on a light-DOM element). The element must not keep the dead handle.
describe('@axylo/web-components: a chart the shell destroyed by itself', () => {
  it('recovers from a first frame that throws: the dead handle is dropped and the next options mount again', async () => {
    const doc = new FakeDocument();
    const el = createRegisteredElement(doc);
    const { driver: spy, metrics } = makeSpyDriver('flaky');
    let fail = true;
    const driver: typeof spy = {
      ...spy,
      measureAndRender(state, env, svg, dirtyMask) {
        if (fail) throw new Error('first frame failed');
        spy.measureAndRender(state, env, svg, dirtyMask);
      },
    };

    el.driver = driver;
    el.options = { values: [1, 2, 3] };
    doc.body.append(el);
    await expect(el.ready).rejects.toThrow('first frame failed');
    await flushMicrotasks();

    // The rolled-back mount left nothing drawn, so the element reports no chart rather than a destroyed one.
    expect(collectElements(el, 'figure')).toHaveLength(0);
    expect(el.chart).toBeNull();

    fail = false;
    el.options = { values: [4, 5, 6, 7] };
    await el.ready;
    await flushMicrotasks();

    expect(el.chart).not.toBeNull();
    expect(metrics.lastValues).toEqual([4, 5, 6, 7]);
    expect(collectElements(el, 'figure')).toHaveLength(1);
    expect(metrics.prepareCalls).toBe(2);
  });

  it('drops the handle when its figure is removed under a connected element, and the next options draw again', async () => {
    const doc = new FakeDocument();
    const el = createRegisteredElement(doc);
    const { driver, metrics } = makeSpyDriver('morphed');
    el.driver = driver;
    el.options = { values: [1, 2, 3] };
    doc.body.append(el);
    await el.ready;
    const first = el.chart!;
    expect(collectElements(el, 'figure')).toHaveLength(1);

    // What a DOM morph to server HTML (an empty <axylo-chart>) or replaceChildren() does to a light-DOM chart.
    collectElements(el, 'figure')[0]!.remove();
    await flushMicrotasks();
    await new Promise((done) => setTimeout(done, 0));
    await flushMicrotasks();
    expect(el.isConnected).toBe(true);
    expect(el.chart).toBeNull();

    el.options = { values: [7, 7] };
    await el.ready;
    await flushMicrotasks();
    expect(el.chart).not.toBeNull();
    expect(el.chart).not.toBe(first);
    expect(metrics.lastValues).toEqual([7, 7]);
    expect(collectElements(el, 'figure')).toHaveLength(1);
  });

  it('keeps forwarding events only for the live chart after such a recovery, and tears down cleanly', async () => {
    const doc = new FakeDocument();
    const el = createRegisteredElement(doc);
    const { driver: spy } = makeSpyDriver('flaky-events');
    let fail = true;
    const driver: typeof spy = {
      ...spy,
      measureAndRender(state, env, svg, dirtyMask) {
        if (fail) throw new Error('first frame failed');
        spy.measureAndRender(state, env, svg, dirtyMask);
      },
    };
    let activeFeatures = 0;
    el.features = [{ id: 'tracker', setup: () => { activeFeatures++; return () => { activeFeatures--; }; } }];
    el.driver = driver;
    el.options = { values: [1, 2, 3] };
    doc.body.append(el);
    await expect(el.ready).rejects.toThrow('first frame failed');
    expect(activeFeatures).toBe(0);

    fail = false;
    el.options = { values: [9, 8] };
    await el.ready;
    expect(activeFeatures).toBe(1);

    const focused: unknown[] = [];
    el.addEventListener('axylo-focus', ((e: FakeEvent) => focused.push(e.detail)) as unknown as EventListener);
    el.focusPoint(1);
    expect(focused).toHaveLength(1);
    expect((focused[0] as { text: string }).text).toBe('Point 1: 8');

    el.remove();
    await flushMicrotasks();
    expect(el.chart).toBeNull();
    expect(activeFeatures).toBe(0);
    expect(doc.activeResizeTargets.size).toBe(0);
    expect(doc.activeMutationObservers.size).toBe(0);
  });
});

// The host element's own box. Expected values come from the cascade, not from the implementation: an author rule
// (a shadow tree's `:host` rule is one) outranks the user agent's `[hidden] { display: none }` whatever its
// specificity, and a custom element with no display rule at all is `display: inline`, a box that CSS width and
// height do not apply to (CSS 2 section 10.2) and whose client box is 0 x 0 (CSSOM View, clientWidth).
describe('@axylo/web-components: the host element box', () => {
  const INLINE_HINT = /display: inline/;

  async function mountWithDisplay(setup: {
    display: string;
    shadow?: boolean;
    width?: string;
    height?: string;
    tag?: string;
    doc?: FakeDocument;
  }): Promise<{ doc: FakeDocument; el: AxyloChartElement & FakeHTMLElement; hints: FakeEvent[] }> {
    const doc = setup.doc ?? new FakeDocument();
    doc.defaultView.getComputedStyle = () => ({ display: setup.display, getPropertyValue: () => '1' });
    const el = createRegisteredElement(doc, setup.tag);
    const hints: FakeEvent[] = [];
    doc.body.addEventListener('axylo-diagnostic', (e) => {
      const event = e as FakeEvent;
      if (INLINE_HINT.test((event.detail as Diagnostic).message ?? '')) hints.push(event);
    });
    if (setup.shadow) el.shadow = true;
    if (setup.width) el.setAttribute('width', setup.width);
    if (setup.height) el.setAttribute('height', setup.height);
    el.driver = makeSpyDriver('box').driver;
    el.options = { values: [1, 2, 3] };
    doc.body.append(el);
    await el.ready;
    await flushMacrotask();
    return { doc, el, hints };
  }

  it('shadow mode: no rule gives :host a display that survives the hidden attribute', async () => {
    const { el } = await mountWithDisplay({ display: 'block', shadow: true });
    const hostSheet = (el.shadowRoot as unknown as FakeShadowRoot).adoptedStyleSheets.find((sheet) => sheet.cssText.includes('.axylo-wc-host'))!;
    expect(hostSheet).toBeDefined();

    const hostRules = [...hostSheet.cssText.matchAll(/(:host[^{]*)\{([^}]*)\}/g)].map((m) => ({ selector: m[1]!, body: m[2]! }));
    const shows = hostRules.filter((rule) => /display\s*:\s*(?!none)/.test(rule.body));
    // The host is still a block box when it is not hidden ...
    expect(shows.map((rule) => rule.body.replace(/\s/g, ''))).toEqual(['display:block']);
    // ... and that rule must not match a hidden host, or `el.hidden = true` leaves the chart on screen.
    for (const rule of shows) expect(rule.selector).toMatch(/:not\(\[hidden\]\)/);
    // The mount wrapper still fills the host.
    expect(hostSheet.cssText).toMatch(/\.axylo-wc-host\{[^}]*height:100%/);
    expect(hostSheet.cssText).toMatch(/\.axylo-wc-host\{[^}]*width:100%/);
  });

  it('light DOM, development: one hint when the element is laid out inline and its size is left to CSS', async () => {
    const { doc, hints } = await mountWithDisplay({ display: 'inline' });
    expect(hints).toHaveLength(1);
    const detail = hints[0]!.detail as Diagnostic;
    expect(detail.code).toBe('AX199');
    expect(detail.severity).toBe('hint');
    // The message carries the rule to paste.
    expect(detail.message).toContain('axylo-chart { display: block }');
    expect(hints[0]!.bubbles).toBe(true);
    expect(hints[0]!.composed).toBe(true);

    // A dashboard of fifty charts is told once per document, not fifty times.
    const second = await mountWithDisplay({ display: 'inline', doc });
    expect(second.hints).toHaveLength(0);
    expect(hints).toHaveLength(1);
  });

  it('names the tag the element was registered under', async () => {
    const { hints } = await mountWithDisplay({ display: 'inline', tag: 'acme-chart' });
    expect(hints).toHaveLength(1);
    expect((hints[0]!.detail as Diagnostic).message).toContain('acme-chart { display: block }');
    expect((hints[0]!.detail as Diagnostic).message).not.toContain('axylo-chart');
  });

  it('stays silent when the element box is not inline, is shadow-hosted, or the chart has both dimensions fixed', async () => {
    for (const display of ['block', 'flex', 'grid', 'inline-block', 'none', 'contents']) {
      expect((await mountWithDisplay({ display })).hints, display).toHaveLength(0);
    }
    // Shadow mode brings its own :host rule; the fake's computed style is not what a browser would report there.
    expect((await mountWithDisplay({ display: 'inline', shadow: true })).hints).toHaveLength(0);
    // width + height attributes fix the chart size, so nothing depends on the element's CSS box.
    expect((await mountWithDisplay({ display: 'inline', width: '600', height: '300' })).hints).toHaveLength(0);
    // One fixed dimension leaves the other to CSS.
    expect((await mountWithDisplay({ display: 'inline', width: '600' })).hints).toHaveLength(1);
    expect((await mountWithDisplay({ display: 'inline', height: '300' })).hints).toHaveLength(1);
  });

  it('does not break a mount in a document that cannot compute styles', async () => {
    const doc = new FakeDocument();
    doc.defaultView.getComputedStyle = () => null;
    const el = createRegisteredElement(doc);
    el.driver = makeSpyDriver('nostyle').driver;
    el.options = { values: [1] };
    doc.body.append(el);
    await el.ready;
    expect(el.chart).not.toBeNull();
  });

  it('the hint is development-only: the production bundle carries none of it', async () => {
    const bundle = async (dev: boolean): Promise<string> =>
      (
        await build({
          entryPoints: [path.resolve(import.meta.dirname, '../src/index.ts')],
          bundle: true,
          minify: true,
          format: 'esm',
          target: 'es2022',
          external: ['axylo', 'axylo/*'],
          write: false,
          logLevel: 'silent',
          define: { __DEV__: String(dev) },
        })
      ).outputFiles[0]!.text;
    expect(await bundle(true)).toMatch(INLINE_HINT);
    const prod = await bundle(false);
    expect(prod).not.toMatch(INLINE_HINT);
    expect(prod).not.toContain('getComputedStyle');
    expect(prod).not.toContain('__DEV__');
  });
});

describe('@axylo/web-components: typed element events', () => {
  it('addEventListener/removeEventListener know the axylo-* events, so event.detail needs no cast', async () => {
    const doc = new FakeDocument();
    const el = createRegisteredElement(doc);
    // The public element type alone: the fake DOM's looser signature must not be what makes this compile.
    const typed: AxyloChartElement = el;
    const diagnostics: Diagnostic[] = [];
    const focused: unknown[] = [];
    const onDiagnostic = (event: CustomEvent<Diagnostic>): void => { diagnostics.push(event.detail); };
    typed.addEventListener('axylo-diagnostic', onDiagnostic);
    // Contextual typing: `event` is a CustomEvent here, not a bare Event.
    typed.addEventListener('axylo-focus', (event) => { focused.push(event.detail); });
    // Standard DOM events and arbitrary names keep their usual signatures.
    typed.addEventListener('click', (event) => { void event.clientX; });
    typed.addEventListener('some-other-event', (event) => { void event.type; });

    const reported: Diagnostic = { code: 'AX199', severity: 'hint', message: 'typed' };
    el.driver = makeSpyDriver('typed').driver;
    el.options = { values: [4, 5], emitDiagnostic: reported };
    doc.body.append(el);
    await el.ready;
    el.focusPoint(1);
    await flushMacrotask();

    expect(diagnostics).toContainEqual(reported);
    expect(focused).toEqual([{ index: 1, point: { i: 1, v: 5 }, text: 'Point 1: 5' }]);

    typed.removeEventListener('axylo-diagnostic', onDiagnostic);
  });
});

describe('@axylo/web-components bundle hygiene & gzip-9 budget', () => {
  const pkgRoot = path.resolve(import.meta.dirname, '..');

  it('bare import of @axylo/web-components tree-shakes to 0 B', async () => {
    const resExternal = await build({
      stdin: {
        contents: `import '${path.join(pkgRoot, 'src/index.ts')}';`,
        resolveDir: pkgRoot,
      },
      bundle: true,
      minify: true,
      format: 'esm',
      external: ['axylo', 'axylo/*'],
      write: false,
      define: { __DEV__: 'false' },
    });
    expect(resExternal.outputFiles[0]!.contents.length).toBe(0);

    const resBundled = await build({
      stdin: {
        contents: `import '${path.join(pkgRoot, 'src/index.ts')}';`,
        resolveDir: pkgRoot,
      },
      bundle: true,
      minify: true,
      format: 'esm',
      write: false,
      define: { __DEV__: 'false' },
    });
    expect(resBundled.outputFiles[0]!.contents.length).toBe(0);
  });

  it('standalone @axylo/web-components bundle stays <= 2.0 KiB gz9 (with axylo external)', async () => {
    const res = await build({
      entryPoints: [path.join(pkgRoot, 'src/index.ts')],
      bundle: true,
      minify: true,
      format: 'esm',
      target: 'es2022',
      external: ['axylo', 'axylo/*'],
      write: false,
      define: { __DEV__: 'false' },
    });
    const rawBytes = res.outputFiles[0]!.contents.length;
    const gzBytes = zlib.gzipSync(res.outputFiles[0]!.contents, { level: 9 }).length;

    expect(rawBytes).toBeGreaterThan(0);
    expect(gzBytes).toBeLessThanOrEqual(2048);
  });
});

// README: the `size` property and the `width`/`height` attributes are one setting, "Fixed CSS pixel dimensions".
// A dimension that is not a positive finite number fixes nothing, so the chart follows its box: the fake
// element's client box is 640 x 360 (FakeHTMLElement.clientWidth / clientHeight above).
describe('@axylo/web-components: an unusable size dimension, as a property or as an attribute', () => {
  const BOX = { width: 640, height: 360 };
  const UNUSABLE: readonly (readonly [string, number])[] = [
    ['NaN', Number.NaN],
    ['0', 0],
    ['a negative number', -300],
    ['Infinity', Number.POSITIVE_INFINITY],
    ['-Infinity', Number.NEGATIVE_INFINITY],
  ];

  const mounted = async (prepare: (el: AxyloChartElement & FakeHTMLElement) => void): Promise<{ el: AxyloChartElement & FakeHTMLElement; metrics: SpyMetrics }> => {
    const doc = new FakeDocument();
    const el = createRegisteredElement(doc);
    const { driver, metrics } = makeSpyDriver('line');
    el.driver = driver;
    el.options = { values: [1, 2, 3] };
    prepare(el);
    doc.body.append(el);
    await el.ready;
    await flushMacrotask();
    return { el, metrics };
  };

  for (const [name, value] of UNUSABLE) {
    it(`${name}: the chart is mounted at its box, never at ${name}`, async () => {
      const viaAttribute = await mounted((el) => {
        el.setAttribute('width', String(value));
        el.setAttribute('height', String(value));
      });
      expect(viaAttribute.metrics.lastEnv).toEqual(BOX);

      const viaProperty = await mounted((el) => {
        el.size = { width: value, height: value };
      });
      expect(viaProperty.metrics.lastEnv).toEqual(BOX);
    });

    it(`${name}: assigned to a chart drawn at a fixed size, the chart returns to its box`, async () => {
      const { el, metrics } = await mounted((element) => {
        element.size = { width: 400, height: 200 };
      });
      expect(metrics.lastEnv).toEqual({ width: 400, height: 200 });

      el.size = { width: value, height: value };
      await flushMacrotask();
      expect(metrics.lastEnv).toEqual(BOX);
    });

    it(`${name} for one dimension keeps the usable one and measures the other`, async () => {
      const { metrics } = await mounted((el) => {
        el.size = { width: 500, height: value };
      });
      expect(metrics.lastEnv).toEqual({ width: 500, height: BOX.height });
    });
  }

  it('a numeric string from an untyped page is the number it spells, as the attribute reads it', async () => {
    const { metrics } = await mounted((el) => {
      el.size = { width: '600', height: '300' } as unknown as { width: number; height: number };
    });
    expect(metrics.lastEnv).toEqual({ width: 600, height: 300 });
  });
});

// One microtask applies everything assigned in a tick. chart.update() throws on options the driver cannot read
// (shell/dom.ts prepareNamed: "it still throws, on mount and on update alike"), and the shell keeps the last
// paint. A size assigned in that same tick is a separate setting: the element already reports it from `size`,
// so the chart must be drawn at it, whatever became of the options.
describe('@axylo/web-components: a size change queued with options the driver throws on', () => {
  const REJECTED = 'cannot read these options';

  const mountedAt400 = async (): Promise<{ el: AxyloChartElement & FakeHTMLElement; metrics: SpyMetrics; thrown: () => Promise<unknown[]> }> => {
    const doc = new FakeDocument();
    const el = createRegisteredElement(doc);
    const { driver: spy, metrics } = makeSpyDriver('line');
    el.driver = {
      ...spy,
      prepare(options, sink) {
        if (!options.values) throw new Error(REJECTED);
        return spy.prepare(options, sink);
      },
    };
    el.options = { values: [1, 2, 3] };
    el.size = { width: 400, height: 200 };
    doc.body.append(el);
    await el.ready;
    await flushMacrotask();
    expect(metrics.lastEnv).toEqual({ width: 400, height: 200 });
    // The element has no reader to hand an update failure to, so it surfaces as the microtask's own error.
    const thrown = async (): Promise<unknown[]> => {
      const errors: unknown[] = [];
      const onError = (error: unknown): void => void errors.push(error);
      process.on('uncaughtException', onError);
      try {
        await flushMacrotask();
      } finally {
        process.off('uncaughtException', onError);
      }
      return errors;
    };
    return { el, metrics, thrown };
  };

  const unreadable = { values: null } as unknown as SpyOptions;

  for (const order of ['size then options', 'options then size'] as const) {
    it(`${order}: the last paint stays, drawn at the new size`, async () => {
      const { el, metrics, thrown } = await mountedAt400();
      const handle = el.chart;
      if (order === 'size then options') el.size = { width: 820, height: 410 };
      el.options = unreadable;
      if (order === 'options then size') el.size = { width: 820, height: 410 };

      const errors = await thrown();
      expect(errors).toHaveLength(1);
      expect(String((errors[0] as Error).message)).toContain('options rejected');

      expect(el.chart).toBe(handle);
      expect(metrics.lastValues).toEqual([1, 2, 3]);
      expect(el.size).toEqual({ width: 820, height: 410 });
      expect(metrics.lastEnv).toEqual({ width: 820, height: 410 });
    });
  }

  it('width and height attributes changed in that tick resize the chart too', async () => {
    const { el, metrics, thrown } = await mountedAt400();
    el.options = unreadable;
    el.setAttribute('width', '640');
    el.setAttribute('height', '320');

    expect(await thrown()).toHaveLength(1);
    expect(metrics.lastValues).toEqual([1, 2, 3]);
    expect(metrics.lastEnv).toEqual({ width: 640, height: 320 });
  });

  it('accepted options and a size in one tick still draw once, with both', async () => {
    const { el, metrics, thrown } = await mountedAt400();
    const renders = metrics.renderCalls;
    el.options = { values: [4, 5, 6, 7] };
    el.size = { width: 820, height: 410 };

    expect(await thrown()).toHaveLength(0);
    expect(metrics.lastValues).toEqual([4, 5, 6, 7]);
    expect(metrics.lastEnv).toEqual({ width: 820, height: 410 });
    expect(metrics.renderCalls).toBe(renders + 1);
  });
});
