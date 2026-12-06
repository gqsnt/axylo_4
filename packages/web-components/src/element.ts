// @axylo/web-components: standards-based, zero-dependency, strict-CSP Custom Element (<axylo-chart>).
// Zero top-level side effects and SSR-safe: never reads HTMLElement, window, or customElements at import time.
import {
  mount,
  type AnyFeature,
  type ChartDriver,
  type Diagnostic,
  type MountOptions,
  type ShellChartBase,
  type ShellEvent,
  type ShellHost,
  type ThemeRoot,
} from 'axylo/shell';
import { installStyles } from 'axylo/features/styles';

/** Replaced at build time: true in the development flavour, false in production. Tests run with true. */
declare const __DEV__: boolean;

export interface AxyloChartSize {
  readonly width: number;
  readonly height: number;
}

export interface AxyloChartEventMap {
  readonly 'axylo-focus': CustomEvent<unknown>;
  readonly 'axylo-select': CustomEvent<unknown>;
  readonly 'axylo-hover': CustomEvent<unknown>;
  readonly 'axylo-view': CustomEvent<unknown>;
  readonly 'axylo-diagnostic': CustomEvent<Diagnostic>;
}

export interface AxyloChartElement<
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  Options = any,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  State = any,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  Point = any,
  Delta = never,
> extends HTMLElement {
  driver: ChartDriver<Options, State, Point, Delta> | null;
  options: Options | null;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  features: readonly AnyFeature<ShellHost<Options, Point, [Delta] extends [never] ? any : Delta>>[] | undefined;
  theme: Element | ThemeRoot | undefined;
  focusable: boolean | undefined;
  size: AxyloChartSize | undefined;
  shadow: boolean;
  readonly chart: ShellChartBase<Options, Point> | null;
  readonly ready: Promise<void>;
  openTable(page?: number): void;
  closeTable(): void;
  focusPoint(index?: number): void;
  resize(width?: number, height?: number): void;
  // The element's own events are CustomEvents: without these overloads a listener sees a bare `Event` and
  // every reader of `event.detail` needs a cast. The other two restate what HTMLElement already accepts.
  addEventListener<K extends keyof AxyloChartEventMap>(type: K, listener: (this: AxyloChartElement<Options, State, Point, Delta>, event: AxyloChartEventMap[K]) => unknown, options?: boolean | AddEventListenerOptions): void;
  addEventListener<K extends keyof HTMLElementEventMap>(type: K, listener: (this: HTMLElement, event: HTMLElementEventMap[K]) => unknown, options?: boolean | AddEventListenerOptions): void;
  addEventListener(type: string, listener: EventListenerOrEventListenerObject | null, options?: boolean | AddEventListenerOptions): void;
  removeEventListener<K extends keyof AxyloChartEventMap>(type: K, listener: (this: AxyloChartElement<Options, State, Point, Delta>, event: AxyloChartEventMap[K]) => unknown, options?: boolean | EventListenerOptions): void;
  removeEventListener<K extends keyof HTMLElementEventMap>(type: K, listener: (this: HTMLElement, event: HTMLElementEventMap[K]) => unknown, options?: boolean | EventListenerOptions): void;
  removeEventListener(type: string, listener: EventListenerOrEventListenerObject | null, options?: boolean | EventListenerOptions): void;
}

export interface AxyloChartElementConstructor {
  readonly observedAttributes: readonly string[];
  new (): AxyloChartElement;
  prototype: AxyloChartElement;
}

interface PendingReady {
  readonly p: Promise<void>;
  readonly ok: () => void;
  readonly err: (error: unknown) => void;
}

// Dirty & lifecycle bitflags stored in `State.m` (mask).
const F_REMOUNT = 1;
const F_OPTIONS = 2;
const F_SIZE = 4;
const F_QUEUED = 8;
const F_SHADOW_SET = 16;

interface State {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  d: ChartDriver<any, any, any, never> | null;
  o: unknown;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  f?: readonly AnyFeature<ShellHost<any, any, any>>[];
  t?: Element | ThemeRoot;
  k?: boolean;
  z?: AxyloChartSize;
  w: boolean;
  h: HTMLDivElement | null;
  /** The slot that projects the light-DOM chart once shadow mode has been left. */
  l?: HTMLSlotElement;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  c: ShellChartBase<any, any> | null;
  u: (() => void)[];
  m: number;
  n: number;
  r: PendingReady | null;
}

const EVENTS: readonly ShellEvent[] = ['focus', 'select', 'hover', 'view', 'diagnostic'];
const UPGRADE_PROPS = ['driver', 'options', 'features', 'theme', 'focusable', 'size', 'shadow'] as const;
// `:not([hidden])`: a bare `:host{display:block}` is an author rule, and any author rule outranks the user
// agent's `[hidden]{display:none}`, so the `hidden` attribute would stop hiding the chart.
// The wrapper is a <div>, block already, which pays for the `:not()`.
const SHADOW_HOST_CSS = ':host(:not([hidden])){display:block}.axylo-wc-host{width:100%;height:100%}';

// Lazily allocated on first use so a bare import executes zero top-level code (0 B).
let realmSheets: WeakMap<object, readonly CSSStyleSheet[]> | undefined;
let states: WeakMap<object, State> | undefined;
// Development only: documents already told that their light-DOM element is laid out inline.
let inlineHinted: WeakSet<object> | undefined;

function stateOf(el: object): State {
  const map = (states ??= new WeakMap<object, State>());
  let s = map.get(el);
  if (!s) map.set(el, (s = { d: null, o: null, w: false, h: null, c: null, u: [], m: 0, n: 0, r: null }));
  return s;
}

function parseDim(raw: string | number | null): number | undefined {
  // A missing or empty attribute reads as 0, which the positive check below rejects with the rest.
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? n : undefined;
}

function dimsOf(el: HTMLElement, s: State): readonly [number | undefined, number | undefined] {
  // The `size` property is the same setting as the attributes, so it passes the same check: a page that computes
  // NaN, 0 or a negative size (a hidden container measured too early) gets a chart that follows its box, as the
  // attribute gives, rather than a driver handed that number as a fixed dimension.
  const z = s.z;
  return [parseDim(z ? z.width : el.getAttribute('width')), parseDim(z ? z.height : el.getAttribute('height'))];
}

function emitEvent(el: HTMLElement, name: string, detail: unknown): void {
  const Ctor = el.ownerDocument?.defaultView?.CustomEvent ?? globalThis.CustomEvent;
  if (Ctor) el.dispatchEvent(new Ctor(name, { bubbles: true, composed: true, detail }));
}

/**
 * Adopts Axylo's stylesheet + shadow host layout rules into `root` using cached per-realm
 * Constructable Stylesheets (`adoptedStyleSheets`). Never injects `<style>` elements (strict CSP).
 */
function adoptShadowStyles(root: ShadowRoot, doc: Document | null): void {
  const Sheet = (doc?.defaultView ?? globalThis).CSSStyleSheet;
  if (!Sheet || !('adoptedStyleSheets' in root)) return;

  const cache = (realmSheets ??= new WeakMap<object, readonly CSSStyleSheet[]>());
  let sheets = cache.get(Sheet);
  if (!sheets) {
    const probe = { defaultView: { CSSStyleSheet: Sheet }, adoptedStyleSheets: [] as CSSStyleSheet[] };
    installStyles(probe as unknown as Document);
    const hostSheet = new Sheet();
    hostSheet.replaceSync(SHADOW_HOST_CSS);
    cache.set(Sheet, (sheets = [...probe.adoptedStyleSheets, hostSheet]));
  }

  const current = root.adoptedStyleSheets;
  const missing = sheets.filter((sheet) => !current.includes(sheet));
  if (missing.length) root.adoptedStyleSheets = [...current, ...missing];
}

function mountTarget(el: HTMLElement, s: State): HTMLElement {
  if (s.w) {
    const sr = el.shadowRoot ?? el.attachShadow({ mode: 'open' });
    adoptShadowStyles(sr, el.ownerDocument);
    if (!s.h) {
      const host = el.ownerDocument.createElement('div');
      host.className = 'axylo-wc-host';
      s.l?.remove();
      s.l = undefined;
      sr.append(host);
      s.h = host;
    }
    return s.h;
  }
  if (s.h) {
    // An attached shadow root cannot be detached, and without a slot it hides every light child: leaving shadow
    // mode must project the light-DOM chart, or it is mounted but never rendered.
    s.h.remove();
    s.h = null;
    el.shadowRoot!.append((s.l = el.ownerDocument.createElement('slot')));
  }
  return el;
}

function teardown(s: State): void {
  for (const unsub of s.u) unsub();
  s.u.length = 0;
  const chart = s.c;
  s.c = null;
  chart?.destroy();
}

function settleReady(s: State, promise?: Promise<void>): void {
  const pending = s.r;
  if (!pending) return;
  s.r = null;
  if (promise) promise.then(pending.ok, pending.err);
  else pending.ok();
}

function mountCurrent(el: HTMLElement, s: State): ShellChartBase<unknown, unknown> {
  const [w, h] = dimsOf(el, s);
  let attached = false;
  const chart = mount(mountTarget(el, s), s.d!, {
    options: s.o,
    // The shell also destroys a chart by itself: a first frame that throws, or a figure that leaves the document
    // while this element stays (a DOM morph, replaceChildren()). A feature cleanup is the one public signal of
    // that, so the element drops the dead handle and the next options or reconnect mounts again. The element
    // destroys the old chart before it mounts the next, so this cleanup only ever sees its own chart (or none).
    // `never`: the list is typed for any driver Delta, the mount below for none; the outer cast cannot bridge them.
    features: (s.f ?? []).concat({ id: 'axylo-chart', setup: () => () => teardown(s) }) as never,
    theme: s.t as ThemeRoot | undefined,
    focusable: s.k,
    size: w !== undefined && h !== undefined ? { width: w, height: h } : undefined,
    sink: { report: (d: Diagnostic) => { if (!attached) emitEvent(el, 'axylo-diagnostic', d); } },
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  } as MountOptions<any, readonly AnyFeature<ShellHost<any, any, never>>[] | undefined>);
  attached = true;
  s.c = chart;

  if ((w !== undefined) !== (h !== undefined)) chart.resize(w, h);
  // A custom element is `display: inline` until a stylesheet says otherwise, and shadow mode is the only one
  // that brings such a rule. An inline box takes no CSS width, height or aspect-ratio and gives the figure's
  // `height: 100%` nothing to resolve against, so sizing the element in CSS silently does nothing. A chart
  // with both dimensions fixed does not depend on that box.
  if (__DEV__ && !s.w && (w === undefined || h === undefined)) {
    const doc = el.ownerDocument;
    if (!(inlineHinted ??= new WeakSet<object>()).has(doc) && doc.defaultView?.getComputedStyle(el)?.display === 'inline') {
      inlineHinted.add(doc);
      emitEvent(el, 'axylo-diagnostic', {
        code: 'AX199',
        severity: 'hint',
        message: `<${el.localName}> is display: inline, so CSS width and height set on it are ignored. Add "${el.localName} { display: block }" to the page, or set the shadow attribute.`,
      } satisfies Diagnostic);
    }
  }
  for (const ev of EVENTS) s.u.push(chart.on(ev, (detail) => emitEvent(el, `axylo-${ev}`, detail)));
  return chart;
}

function reconcile(el: HTMLElement, s: State): void {
  const flags = s.m;
  s.m &= ~(F_QUEUED | F_REMOUNT | F_OPTIONS | F_SIZE);
  if (!(flags & F_SHADOW_SET) && el.hasAttribute('shadow')) s.w = true;

  if (!el.isConnected || s.d == null || s.o == null) {
    teardown(s);
    settleReady(s);
    return;
  }

  if (s.c && !(flags & F_REMOUNT)) {
    // Size first: update() throws on options the driver cannot read, and the flags are already cleared, so a
    // size applied after it would be lost for good while `size` goes on reporting it. Both only invalidate, so
    // the order costs no frame.
    if (flags & F_SIZE) {
      const [w, h] = dimsOf(el, s);
      s.c.resize(w, h);
    }
    if (flags & F_OPTIONS) s.c.update(s.o);
    settleReady(s, s.c.ready);
    return;
  }

  teardown(s);
  try {
    settleReady(s, mountCurrent(el, s).ready);
  } catch (error) {
    const pending = s.r;
    s.r = null;
    if (pending) pending.err(error);
    else throw error;
  }
}

function schedule(el: HTMLElement, s: State, flag: number): void {
  s.m |= flag;
  if (!(s.m & F_QUEUED)) {
    s.m |= F_QUEUED;
    queueMicrotask(() => reconcile(el, s));
  }
}

function setProp<K extends 'd' | 'f' | 't' | 'k'>(el: HTMLElement, key: K, value: State[K]): void {
  const s = stateOf(el);
  if (value !== s[key]) {
    s[key] = value;
    schedule(el, s, F_REMOUNT);
  }
}

/**
 * Factory for the `<axylo-chart>` Custom Element class. Safe to import in Node/SSR; only reads
 * `HTMLElement` when invoked (or uses the caller-supplied `Base` class).
 */
export function createAxyloChartElement(Base?: typeof HTMLElement): AxyloChartElementConstructor {
  const BaseClass = Base ?? globalThis.HTMLElement;
  if (!BaseClass) throw new Error('@axylo/web-components: HTMLElement unavailable');

  class AxyloChart extends BaseClass implements AxyloChartElement {
    static get observedAttributes(): readonly string[] {
      return ['width', 'height', 'shadow'];
    }

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    get driver(): ChartDriver<any, any, any, never> | null { return stateOf(this).d; }
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    set driver(v: ChartDriver<any, any, any, never> | null) { setProp(this, 'd', v ?? null); }

    get options(): unknown { return stateOf(this).o; }
    set options(v: unknown) {
      const s = stateOf(this);
      s.o = v ?? null;
      schedule(this, s, F_OPTIONS);
    }

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    get features(): readonly AnyFeature<ShellHost<any, any, any>>[] | undefined { return stateOf(this).f; }
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    set features(v: readonly AnyFeature<ShellHost<any, any, any>>[] | undefined) { setProp(this, 'f', v); }

    get theme(): Element | ThemeRoot | undefined { return stateOf(this).t; }
    set theme(v: Element | ThemeRoot | undefined) { setProp(this, 't', v); }

    get focusable(): boolean | undefined { return stateOf(this).k; }
    set focusable(v: boolean | undefined) { setProp(this, 'k', v); }

    get size(): AxyloChartSize | undefined {
      const s = stateOf(this);
      const [w, h] = dimsOf(this, s);
      return s.z ?? (w !== undefined && h !== undefined ? { width: w, height: h } : undefined);
    }
    set size(v: AxyloChartSize | undefined) {
      const s = stateOf(this);
      if (v === s.z || (v && s.z && v.width === s.z.width && v.height === s.z.height)) return;
      s.z = v;
      schedule(this, s, F_SIZE);
    }

    get shadow(): boolean {
      const s = stateOf(this);
      return !(s.m & F_SHADOW_SET) && this.hasAttribute('shadow') ? true : s.w;
    }
    set shadow(v: boolean) {
      const s = stateOf(this);
      const next = Boolean(v);
      s.m |= F_SHADOW_SET;
      if (next === s.w) return;
      s.w = next;
      if (next) this.setAttribute('shadow', '');
      else this.removeAttribute('shadow');
      schedule(this, s, F_REMOUNT);
    }

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    get chart(): ShellChartBase<any, any> | null { return stateOf(this).c; }

    get ready(): Promise<void> {
      const s = stateOf(this);
      if (s.c && !(s.m & F_REMOUNT)) return s.c.ready;
      if (s.m & F_QUEUED && s.d != null && s.o != null) {
        if (!s.r) {
          let ok!: () => void;
          let err!: (e: unknown) => void;
          const p = new Promise<void>((res, rej) => { ok = res; err = rej; });
          p.catch(() => {});
          s.r = { p, ok, err };
        }
        return s.r.p;
      }
      return Promise.resolve();
    }

    openTable(page?: number): void { stateOf(this).c?.openTable(page); }
    closeTable(): void { stateOf(this).c?.closeTable(); }
    focusPoint(index?: number): void { stateOf(this).c?.focus(index); }
    resize(width?: number, height?: number): void { stateOf(this).c?.resize(width, height); }

    connectedCallback(): void {
      const s = stateOf(this);
      s.n++;
      for (const prop of UPGRADE_PROPS) {
        if (Object.hasOwn(this, prop)) {
          const val = (this as unknown as Record<string, unknown>)[prop];
          delete (this as unknown as Record<string, unknown>)[prop];
          (this as unknown as Record<string, unknown>)[prop] = val;
        }
      }
      if (!s.c && s.d != null && s.o != null) schedule(this, s, 0);
    }

    disconnectedCallback(): void {
      const s = stateOf(this);
      const token = ++s.n;
      queueMicrotask(() => { if (token === s.n && !this.isConnected) teardown(s); });
    }

    connectedMoveCallback(): void {}

    // Adoption (an iframe, a popout window, adoptNode) runs disconnected then connected in one task, which
    // reads as a move and keeps the chart. That chart is bound to the old document: its frame clock, its size
    // and detach observers, and in shadow mode the constructed sheets the browser clears from the root on
    // adoption. A remount binds all of them to the document the element now lives in.
    adoptedCallback(): void { schedule(this, stateOf(this), F_REMOUNT); }

    attributeChangedCallback(name: string, oldValue: string | null, newValue: string | null): void {
      if (oldValue === newValue) return;
      const s = stateOf(this);
      if (name === 'width' || name === 'height') {
        s.z = undefined;
        schedule(this, s, F_SIZE);
      } else if (name === 'shadow') {
        const next = newValue !== null;
        s.m |= F_SHADOW_SET;
        if (next !== s.w) {
          s.w = next;
          schedule(this, s, F_REMOUNT);
        }
      }
    }
  }

  return AxyloChart as unknown as AxyloChartElementConstructor;
}

/**
 * Explicitly registers the `<axylo-chart>` Custom Element (idempotent: returns the existing
 * constructor if `tagName` is already defined in `registry`).
 */
export function registerAxyloChart(
  tagName = 'axylo-chart',
  registry?: CustomElementRegistry,
  Base?: typeof HTMLElement,
): AxyloChartElementConstructor {
  const reg = registry ?? globalThis.customElements;
  if (!reg) throw new Error('@axylo/web-components: customElements unavailable');
  const existing = reg.get(tagName);
  if (existing) return existing as unknown as AxyloChartElementConstructor;
  const Ctor = createAxyloChartElement(Base);
  reg.define(tagName, Ctor as unknown as CustomElementConstructor);
  return Ctor;
}
