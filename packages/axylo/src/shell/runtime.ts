// The shell runtime: one mutable record per chart with a dirty bitmask, modeled on hierarchy/chart.ts.
// Nothing here runs at import time; every DOM touch goes through the element's own document and realm.
import type {
  AnyFeature,
  ChartDriver,
  ChartGeometry,
  Diagnostic,
  DiagnosticSink,
  FocusCoords,
  KeyboardReading,
  LookupIndex,
  MountOptions,
  NavigationKey,
  ShellChartBase,
  ShellEvent,
  ShellHost,
  SyncKey,
  TablePage,
  ThemeTokens,
} from "./contracts.js";
import { addListener, removeListener, servicesFor, type FrameJob } from "./services.js";
import { createSkeleton, isSsrChild } from "./dom.js";
import { clampPage, closeTable, openTable, TABLE_PAGE_SIZE, type OpenTable } from "./table.js";

export const DIRTY_DATA = 1, DIRTY_SIZE = 2, DIRTY_THEME = 4, DIRTY_FOCUS = 8, DIRTY_TABLE = 16, DIRTY_ALL = 31;
const SVG_NS = 'http://www.w3.org/2000/svg';
const FOCUS_PAINT = 'var(--axylo-focus, var(--axylo-default-focus, #1f5fcc))';
const SKELETON_CHILDREN = 3;
const SUMMARY_INTERVAL = 1000;
const BASE_KEYS = ['ready', 'update', 'resize', 'destroy', 'focus', 'openTable', 'closeTable', 'readout', 'diagnostics', 'on'];
const KEYS = ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End', 'PageUp', 'PageDown', 'Enter', ' ', 'Escape'];
const GUIDE_ATTRS = ['viewBox', 'width', 'height', 'preserveAspectRatio'];
const noop = (): void => {};
const ssrChildren = (element: HTMLElement) => [...(element.children ?? [])].filter(isSsrChild);
const figureLabel = (options: unknown, kind: string): string => {
  const label = (options as { label?: unknown } | null | undefined)?.label;
  return typeof label === 'string' && label.trim() ? label : kind;
};
type Listener = (detail: unknown) => void;
type Listeners = Map<ShellEvent, Listener | Set<Listener>>;

function subscribe(listeners: Listeners, event: ShellEvent, listener: Listener): () => void {
  addListener(listeners, event, listener);
  return () => { removeListener(listeners, event, listener); };
}

/** The runtime host: the frozen ShellHost plus a lazy lookup getter, so pointer plugins pay only on intent. */
export interface RuntimeHost<Options, Point, Delta> extends ShellHost<Options, Point, Delta> {
  readonly lookup: () => LookupIndex | null;
}

/** The chart's hit-test index, built on first call and rebuilt after a state or geometry change; null without one. */
export function lookupOf<Options, Point, Delta>(host: ShellHost<Options, Point, Delta>): LookupIndex | null {
  return (host as Partial<RuntimeHost<Options, Point, Delta>>).lookup?.() ?? null;
}

/**
 * Internal, for axylo/sync and axylo/export only: what a mount owns that the frozen handle does not expose.
 * Registered per mount (never at import), keyed by the handle and by its host element, dropped on destroy.
 */
/** Internal: CSV passes a raw-number formatter as the table's fourth argument; display tables omit it. */
export type NumberText = (v: number) => string;
/** Raw CSV text: exact finite numbers, empty for missing; never a locale string. */
export const rawNumber: NumberText = (v) => (Number.isFinite(v) ? String(v) : '');
/** Structural driver whose table accepts the optional CSV formatter; custom drivers ignore the extra argument. */
export type TableDriver<O, S, P, D = never> = Omit<ChartDriver<O, S, P, D>, 'table'> & {
  /** The driver paints with CSS custom properties and does not read theme tokens. */
  readonly cssTheme?: true;
  /** Retained frames leave the shell overlay above their marks. */
  readonly preservesOverlay?: true;
  readonly measureAndRender: ChartDriver<O, S, P, D>['measureAndRender'] & { readonly preservesOverlay?: true };
  /** Visibility key for marks whose reading doesn't carry a seriesIndex. */
  seriesIndex?(state: S, index: number): number;
  /** Shape outline for marks whose geometry is not represented by their keyboard focus coordinates. */
  hoverPath?(state: S, index: number): string | null;
  /** Paint of a point mark, including points whose radius also encodes a value. */
  hoverColor?(state: S, index: number): string | undefined;
  table(state: S, page: number, pageSize: number, format?: NumberText): TablePage;
  /** The x column of `index` for a multi-series scrub: guide position and one dot per listed series. */
  hoverColumn?(state: S, index: number, series: readonly number[]): ColumnMarks | null;
};
/** One series' value in a scrubbed column; `index` is that datum's reading index. */
export interface ColumnRow { readonly index: number; readonly seriesIndex: number; readonly color: string; readonly name: string; readonly value: string }
/** Every series at one x or category, as a lookup's optional `describe(index)` returns it. */
export interface ColumnReading { readonly header: string; readonly rows: readonly ColumnRow[] }
export interface ColumnMarks {
  readonly x: number;
  readonly top: number;
  readonly height: number;
  readonly dots: readonly { readonly x: number; readonly y: number; readonly color: string }[];
}

export interface MountInternals {
  readonly kind: string;
  readonly element: HTMLElement;
  readonly svg: SVGSVGElement;
  readonly host: ShellHost<unknown, unknown, unknown>;
  /** The driver state last adopted or fast-patched; read-only for callers. */
  readonly state: () => unknown;
  readonly table: (page: number, pageSize: number, format?: NumberText) => TablePage;
  /** Moves the reading focus (announce, emit, repaint) without taking DOM focus. */
  readonly point: (index?: number) => void;
  filterFocus?: (index: number, back: boolean) => number;
  /**
   * Pointer hover: marks the datum (index < 0 restores the keyboard ring) without announcing,
   * and emits `detail` as the one 'hover' event; callers build it with `hoverDetail` so the core stays lean.
   */
  readonly hover: (index: number, detail?: HoverPayload | null, coords?: FocusCoords | null) => void;
  /** Installed by readout features, so the bare shell only pays for its keyboard overlay. */
  guides?: () => SVGElement;
  paintHover?: typeof paintHover;
  /** The mounted driver, for feature-side helpers such as `hoverDetail`. */
  readonly driver: TableDriver<unknown, unknown, unknown, unknown>;
  /** True when the driver provides keyed sync hooks (`keyOf` and `resolveKey`). */
  readonly hasKeys: boolean;
  /** Whether the driver can read `index` (hierarchy reading indices can exceed its visible table count). */
  readonly readable: (index: number) => boolean;
  /** The driver's reading of `index` from the live committed state; null once destroyed. */
  readonly readPoint: (index: number) => KeyboardReading<unknown> | null;
  /** Keyed sync: domain/feature key of `index` on the live committed state. */
  readonly keyOf: (index: number) => SyncKey | null;
  /** Keyed sync: resolves a domain/feature key to this chart's reading index (-1 if absent). */
  readonly resolveKey: (key: SyncKey, seriesIndex?: number) => number;
  /** Runs `listener` once when this mount is destroyed; returns an unsubscribe. */
  readonly onDestroy: (listener: () => void) => () => void;
}
/**
 * The unified 'hover' payload. It extends the driver's reading (index, point, text) so earlier listeners keep
 * working; px/py are the pointer for a local hover and the datum's focus coordinates for a synced peer.
 */
export interface HoverPayload extends KeyboardReading<unknown> {
  readonly index: number;
  readonly px: number | undefined;
  readonly py: number | undefined;
  /** The datum's own focus coordinates when the driver knows them, for snapped guides. */
  readonly fx?: number;
  readonly fy?: number;
  readonly label: string;
  readonly reading: KeyboardReading<unknown>;
}
/** New nodes need no attribute comparison. */
export function svgAttr(el: Element, name: string, value: string | number): void {
  el.setAttribute(name, '' + value);
}

/** Shared by retained cartesian and polar marks so unchanged attributes are not rewritten. */
export function updateSvg(node: Element, attrs: Record<string, string | number | null>, text?: string): void {
  for (const name in attrs) {
    const raw = attrs[name];
    const value = raw === null ? null : '' + raw;
    if (node.getAttribute(name) === value) continue;
    if (value === null) node.removeAttribute(name);
    else node.setAttribute(name, value);
  }
  if (text !== undefined && node.textContent !== text) node.textContent = text;
}

/** Presentation attributes are shared by the shell ring and the pointer features. */
export function setAttrs<T extends Element>(el: T, attrs: Record<string, string | number>): T {
  for (const key in attrs) {
    const value = '' + attrs[key];
    if (el.getAttribute(key) !== value) el.setAttribute(key, value);
  }
  return el;
}

/** A hover feature opts the mount into a separate SVG viewport, created only when it has ink to draw. */
export function guideLayer(inner: MountInternals): () => SVGElement {
  if (inner.guides) return inner.guides;
  inner.paintHover = paintHover;
  if (!("viewBox" in inner.svg) || !inner.svg.parentElement?.matches?.('.axylo-stage'))
    return inner.guides = inner.host.overlay!;
  let overlay: SVGElement | null = null;
  return inner.guides = () => {
    if (overlay) return overlay;
    const { svg, host } = inner;
    if (!svg) return undefined as never;
    const layer = svg.ownerDocument.createElementNS(SVG_NS, 'svg');
    setAttrs(layer, { class: 'axylo-transient-svg', 'aria-hidden': 'true', 'pointer-events': 'none' });
    const sync = (): void => {
      if (overlay !== layer) return;
      for (const name of GUIDE_ATTRS) {
        const value = svg.getAttribute(name);
        if (value !== layer.getAttribute(name)) {
          if (value === null) layer.removeAttribute(name);
          else layer.setAttribute(name, value);
        }
      }
    };
    overlay = layer;
    sync();
    svg.after(layer);
    // A base-sheet-only mount has no positioning rule for this sibling.
    if (svg.ownerDocument.defaultView?.getComputedStyle(layer).position === 'static') {
      layer.remove();
      inner.onDestroy(() => { overlay = null; });
      return overlay = host.overlay!();
    }
    const off = host.chart.on('render', sync);
    inner.onDestroy(() => {
      off();
      layer.remove();
      overlay = null;
    });
    return overlay = layer;
  };
}

function paintHover(inner: MountInternals, ring: SVGElement, index: number, point: boolean, r: number): void {
  const color = index >= 0 && point && inner.driver.hoverColor?.(inner.state(), index);
  const dot = index >= 0 && point && (color || r <= 6);
  setAttrs(ring, {
    class: index < 0 ? '' : dot ? 'axylo-hover-dot' : 'axylo-hover',
    fill: dot ? `var(--axylo-active, ${color || FOCUS_PAINT})` : 'none',
  });
}

/** Local and synced hovers publish the same reading and the same datum coordinates. */
export function hoverReading(index: number, reading: KeyboardReading<unknown> | null, c?: FocusCoords | null,
  label?: string | null, px?: number, py?: number): HoverPayload | null {
  return reading && { ...reading, index, px: px ?? c?.x, py: py ?? c?.y, fx: c?.x, fy: c?.y, label: label ?? reading.text, reading };
}
export function hoverDetail(inner: MountInternals, index: number, label?: string | null, px?: number, py?: number): HoverPayload | null {
  const reading = index < 0 ? null : inner.readPoint(index);
  if (reading) guideLayer(inner);
  return hoverReading(index, reading, reading && inner.driver.focusCoords?.(inner.state(), index), label, px, py);
}
type GetInternals = () => MountInternals;
type Writable<T> = { -readonly [K in keyof T]: T[K] };
// Most keys hold one mount. Allocate a stack only when several charts share the same element.
const internals = new WeakMap<object, GetInternals | GetInternals[]>();
/** The internals of a live mounted handle, or of the most recent live mount on an element; null otherwise. */
export const internalsOf = (target: object): MountInternals | null => {
  const entry = internals.get(target);
  return (typeof entry === 'function' ? entry : entry?.at(-1))?.() ?? null;
};
/** Internal: the stage <svg> of a live mounted handle, so features need no chart-specific lookup. */
export const svgOf = (chart: object): SVGSVGElement | null => internalsOf(chart)?.svg ?? null;
/** Internal: the driver's reading of one point on a live handle's committed state, built only when asked. */
export const readPointOf = (chart: object, index: number): KeyboardReading<unknown> | null =>
  internalsOf(chart)?.readPoint(index) ?? null;

let hinted = false;
let emptyTheme: ThemeTokens | undefined;

export function mountChart<Options, State, Point, Delta>(
  element: HTMLElement,
  driver: ChartDriver<Options, State, Point, Delta>,
  mountOptions: MountOptions<Options, readonly AnyFeature<ShellHost<Options, Point, Delta>>[] | undefined>,
): ShellChartBase<Options, Point> {
  const features = mountOptions.features ?? [];
  let destroyed = false;
  let log: Diagnostic[] | undefined;
  let listeners: Listeners | null = null;
  const emit = (event: ShellEvent, detail: unknown): void => {
    const entry = listeners?.get(event);
    if (typeof entry === 'function') entry(detail);
    else if (entry) for (const listener of [...entry]) listener(detail);
  };
  let suppliedSink = mountOptions.sink;
  const sink: DiagnosticSink = {
    report(d) {
      if (destroyed) return;
      (log ??= []).push(d);
      suppliedSink?.report(d);
      emit('diagnostic', d);
    },
  };

  // Validate the whole list before any setup, so a collision installs nothing.
  const seen = new Set(BASE_KEYS);
  for (const f of features) {
    if (seen.has(f.id)) {
      sink.report(__DEV__ ? { code: 'AX199', severity: 'error', field: 'features', message: `Feature id "${f.id}" is duplicated or collides with the chart handle.` } : { code: 'AX199', severity: 'error', field: 'features' });
      throw new Error(`axylo/shell: feature id "${f.id}"`);
    }
    seen.add(f.id);
  }

  const first = driver.prepare(mountOptions.options, sink);
  if (!first.ok) throw new Error('axylo/shell: options rejected');

  let doc = element.ownerDocument;
  const connectedAtMount = element.isConnected;
  let services = servicesFor(doc);
  const suppliedTheme = mountOptions.theme;
  let tableDriver = driver as TableDriver<Options, State, Point, Delta>;
  const preservesOverlay = tableDriver.preservesOverlay || tableDriver.measureAndRender.preservesOverlay;
  const cssOnly = tableDriver.cssTheme && !suppliedTheme;
  let theme: ReturnType<typeof services.theme> | null = null;
  let tokens: ThemeTokens;
  let hasStylesheet = false;
  let state = first.state;
  let options = mountOptions.options;
  let dirty = DIRTY_ALL;
  let focusIndex = -1;
  let hoverIndex = -1;
  // Where arrow keys continue from: the keyboard focus or, if later, the datum the pointer hovered or pinned.
  let cursor = -1;
  let fixedWidth: number | undefined = mountOptions.size?.width;
  let fixedHeight: number | undefined = mountOptions.size?.height;
  let width = 0, height = 0;
  let observedSize = false;
  let painted = false, scheduled = false;
  let ended: Set<() => void> | undefined;
  let host: Writable<RuntimeHost<Options, Point, Delta>> | undefined;
  let inner: MountInternals | undefined;
  let lookup: LookupIndex | null = null;
  let table: OpenTable | null = null;
  let overlayEl: SVGGElement | null = null;
  let focusRingEl: SVGElement | null = null;
  let summaryTimer: ReturnType<typeof setTimeout> | 0 = 0;
  let summaryAt = 0;
  // Deltas that arrive before the first paint or behind a pending full render, applied in order after it lands.
  let queued: { delta: Delta; next: () => Options }[] | null = null;
  let cleanups: (() => void)[] | null = null;
  let lastReading: KeyboardReading<Point> | null = null;

  let currentLabel = figureLabel(options, driver.kind);
  const focusable = mountOptions.focusable !== false;
  let { figure, summary, stage, svg, live } = createSkeleton(doc, currentLabel, driver.summary(state), focusable);
  const readSize = (): void => {
    const w = (fixedWidth == null || fixedHeight == null) && figure.parentNode ? stage.clientWidth : 0;
    const h = w && stage.clientHeight;
    width = fixedWidth ?? (h ? w : element.clientWidth);
    height = fixedHeight ?? (h || element.clientHeight);
  };
  // The prepared revision already has a summary. An accepted update can invalidate it even if it reuses state.
  let initialSummaryCurrent = true;

  const getOverlay = (): SVGGElement => {
    if (destroyed) return undefined as never;
    if (!overlayEl) {
      overlayEl = doc.createElementNS(SVG_NS, 'g');
      overlayEl.setAttribute('class', 'axylo-overlay');
      overlayEl.setAttribute('pointer-events', 'none');
    }
    if (overlayEl.parentNode !== svg) svg.append(overlayEl);
    return overlayEl;
  };

  const syncFocusRing = (coords?: FocusCoords | null): void => {
    const active = hoverIndex >= 0 ? hoverIndex : focusIndex;
    const fc = coords === undefined && active >= 0 ? driver.focusCoords?.(state, active) : coords;
    if (destroyed) return;
    // A filled mark is outlined in its own shape for keyboard focus too: the point ring is for point marks, and a
    // bar's focus coordinate (its top edge) would otherwise draw an orphaned circle whenever no hover followed.
    const outline = active >= 0 && tableDriver.hoverPath?.(state, active);
    if (destroyed) return;
    if (!(outline || (fc && Number.isFinite(fc.x + fc.y)))) {
      if (focusRingEl?.getAttribute('d')) focusRingEl.setAttribute('d', '');
      return;
    }
    if (!focusRingEl) {
      focusRingEl = doc.createElementNS(SVG_NS, 'path');
      focusRingEl.setAttribute('data-axylo-transient', '1');
      focusRingEl.setAttribute('stroke', FOCUS_PAINT);
      focusRingEl.setAttribute('stroke-width', '2');
      focusRingEl.setAttribute('fill', 'none');
    }
    const overlay = (inner?.guides ?? getOverlay)();
    if (focusRingEl.parentNode !== overlay) overlay.append(focusRingEl);
    const { x, y, width, height, r = 5 } = fc ?? {};
    const box = width !== undefined && height !== undefined;
    inner?.paintHover?.(inner, focusRingEl, hoverIndex, !outline && !box, r);
    const path = outline || (box
      ? `M${x},${y}h${width}v${height}h${-width}Z`
      : `M${x! - r},${y}a${r},${r} 0 1,0 ${2 * r},0a${r},${r} 0 1,0 ${-2 * r},0`);
    if (focusRingEl && focusRingEl.getAttribute('d') !== path) focusRingEl.setAttribute('d', path);
  };

  let resolveReady: (() => void) | undefined;
  let rejectReady: ((error: unknown) => void) | undefined;
  const ready = new Promise<void>((resolve, reject) => { resolveReady = resolve; rejectReady = reject; });
  // A rejection nobody awaits (destroy before ready) must not surface as unhandled.
  ready.catch(noop);

  let job: FrameJob = {
    read() {
      scheduled = false;
      if (destroyed) return;
      // A table-only refresh draws nothing from geometry or theme, so it skips the reads.
      if (painted && dirty === DIRTY_TABLE) return;
      // Skip forced layout reads on data/zoom/focus updates when size has not changed.
      if (!painted || (dirty & DIRTY_SIZE && !observedSize)) readSize();
      observedSize = false;
      // Initialize on demand so a bare import has no work to retain.
      const readTokens = theme ? theme.read() : (emptyTheme ??= Object.freeze({ values: Object.freeze({}), forcedColors: false }));
      if (destroyed) return;
      tokens = readTokens;
      // Keep the dev probe in the read phase even when the driver needs no snapshot.
      if (__DEV__ && !painted && !hinted) {
        hasStylesheet = theme
          ? !!tokens.values['--axylo-stylesheet']
          : !!doc.defaultView?.getComputedStyle(doc.documentElement)?.getPropertyValue('--axylo-stylesheet').trim();
      }
    },
    write() {
      if (destroyed || !dirty) return;
      if (!painted && connectedAtMount && !element.isConnected) { chart.destroy(); return; }
      const mask = dirty;
      dirty = 0;
      // A shell-only table refresh (from fast patches) leaves the chart's own paint untouched.
      if (!painted || mask !== DIRTY_TABLE) {
        // Hit-testing depends on layout as well as state, so any geometry-bearing render stales the index.
        if (mask & ~DIRTY_FOCUS) lookup = null;
        const keepOverlay = painted && preservesOverlay;
        if (!keepOverlay && overlayEl && overlayEl.parentNode === svg) overlayEl.remove();
        driver.measureAndRender(state, {
          width, height, theme: tokens, locale: doc.documentElement.lang || 'en', dpr: doc.defaultView?.devicePixelRatio || 1,
        }, svg, mask);
        if (destroyed) return;
        syncFocusRing();
        if (destroyed) return;
        if (overlayEl && (keepOverlay ? overlayEl !== svg.lastElementChild : overlayEl.parentNode !== svg)) svg.append(overlayEl);
        // SSR stays live until the replacement figure has rendered.
        if (!painted) {
          if (connectedAtMount && !element.isConnected) { chart.destroy(); return; }
          for (const c of ssrChildren(element)) if (c !== figure) c.remove();
          if (!figure.parentNode) element.append(figure);
        }
        emit('render', null);
        if (destroyed) return;
      }
      if (mask & DIRTY_DATA) {
        const nextLabel = figureLabel(options, driver.kind);
        if (nextLabel !== currentLabel) { currentLabel = nextLabel; figure.setAttribute('aria-label', nextLabel); }
        if (painted || !initialSummaryCurrent) setSummary(driver.summary(state));
        if (destroyed) return;
      }
      // An open table follows accepted data, so it never describes a state the chart no longer draws.
      if (table && mask & (DIRTY_DATA | DIRTY_TABLE)) showTable(table.page);
      if (destroyed) return;
      if (!painted) {
        // The hint goes out before the frame counts as painted, so a throwing sink still rolls the mount back.
        if (__DEV__ && !hinted && !hasStylesheet) {
          hinted = true;
          sink.report({ code: 'AX199', severity: 'hint', message: "Import 'axylo/style.css' or install the styles() feature." });
        }
        if (destroyed) return;
        painted = true;
        resolveReady?.();
        resolveReady = rejectReady = undefined;
      }
      // FIFO: an accepted fallback pauses replay until its full render lands.
      while (queued?.length) {
        const item = queued.shift()!;
        if (!queued.length) queued = null;
        if (!patch(item.delta) && adopt(item.next())) break;
      }
    },
    // A first frame that fails settles ready and removes the partial mount; later failures keep the last paint.
    fail(error) {
      if (painted) return false;
      painted = true;
      rejectReady?.(error);
      try { chart.destroy(); } catch { /* the frame error is the one to report */ }
      // The rejected ready carries the error, so the hub must not report it globally as well.
      return true;
    },
  };
  const showTable = (page: number): void => {
    if (destroyed) return;
    const first = driver.table(state, 0, TABLE_PAGE_SIZE),
      at = clampPage(page, first.total, TABLE_PAGE_SIZE);
    if (destroyed) return;
    const data = at ? driver.table(state, at, TABLE_PAGE_SIZE) : first;
    if (destroyed) return;
    const plotSvg = svg;
    const opened = openTable(stage, `${driver.kind} data`, data, showTable, chart.closeTable, table);
    if (destroyed) closeTable(opened, plotSvg, false);
    else table = opened;
  };
  const invalidate = (mask: number): void => {
    if (destroyed) return;
    dirty |= mask;
    if (!scheduled) { scheduled = true; services.schedule(job, !painted); }
  };
  const setSummary = (text: string): void => {
    if (!destroyed && summary.textContent !== text) summary.textContent = text;
  };
  const patch = (delta: Delta): boolean => {
    const accepted = driver.patchFast?.(state, delta, svg);
    if (destroyed) return true;
    if (!accepted) return false;
    lookup = null;
    if (focusRingEl) syncFocusRing();
    if (destroyed) return true;
    // Only a table the reader opened pays for streaming, and a burst of patches coalesces into one refresh.
    if (table) invalidate(DIRTY_TABLE);
    // Streams update the summary at most once a second, with a trailing update so the last frame is described.
    if (!summaryTimer) {
      const wait = Math.max(0, summaryAt + SUMMARY_INTERVAL - Date.now());
      summaryTimer = setTimeout(() => {
        summaryTimer = 0;
        summaryAt = Date.now();
        if (!destroyed) setSummary(driver.summary(state));
      }, wait);
    }
    emit('render', null);
    return true;
  };
  const adopt = (next: Options): boolean => {
    if (destroyed) return false;
    const prepared = driver.prepare(next, sink, state);
    if (destroyed || !prepared.ok) return false;
    state = prepared.state;
    options = next;
    lookup = null;
    initialSummaryCurrent = false;
    invalidate(prepared.dirty | DIRTY_DATA);
    return true;
  };
  const moveFocus = (index = focusIndex): KeyboardReading<Point> | null => {
    index = inner?.filterFocus?.(index, index < focusIndex) ?? index;
    if (destroyed) return null;
    focusIndex = cursor = index;
    hoverIndex = -1;
    const reading = driver.readPoint(state, index);
    if (destroyed) return null;
    lastReading = reading;
    live.textContent = reading?.text ?? '';
    emit('focus', reading);
    invalidate(DIRTY_FOCUS);
    return reading;
  };
  function handleEvent(event: Event): void {
    if (destroyed) return;
    const key = (event as KeyboardEvent).key as NavigationKey;
    // DOM adapters can supply a typeless event with an empty key for pointer input.
    if (event.type === 'pointerdown' || !(event.type || key)) { svg.focus(); return; }
    if (!KEYS.includes(key)) return;
    if ((event as KeyboardEvent).shiftKey && (key === 'ArrowLeft' || key === 'ArrowRight')) return;
    event.preventDefault();
    const result = driver.navigate(state, cursor, key);
    if (destroyed) return;
    const entry = typeof result === "number" ? null : result;
    const select = entry ? entry.select : key === "Enter" || key === " ";
    const root = entry?.rootChanged;
    const mask = (entry?.dirtyMask ?? 0) | (root ? DIRTY_DATA : 0);
    if (mask) {
      if (mask & DIRTY_DATA) initialSummaryCurrent = false;
      lookup = null;
      invalidate(mask);
    }
    const index = entry?.focus ?? (result as number);
    // One reading serves the announcement, the focus event and the selection.
    const reading = index !== focusIndex || root ? moveFocus(index) : select ? driver.readPoint(state, index) : null;
    if (select && (reading || entry)) emit('select', reading);
  }
  // Some DOM adapters invoke listeners directly. Both registrations can still share one callable object.
  handleEvent.handleEvent = handleEvent;

  const chart: ShellChartBase<Options, Point> = {
    ready,
    // Full options supersede any delta still waiting for the pending render.
    update(next) { if (adopt(next)) queued = null; },
    resize(w, h) {
      if (destroyed) return;
      fixedWidth = w; fixedHeight = h; observedSize = false; invalidate(DIRTY_SIZE);
    },
    destroy() {
      if (destroyed) return;
      destroyed = true;
      services.cancel(job);
      if (summaryTimer) clearTimeout(summaryTimer);
      summaryTimer = 0;
      queued = null;
      if (table) closeTable(table, svg, false);
      table = null;
      let failure: unknown = null;
      const finish = (callbacks: Iterable<() => void>): void => {
        for (const callback of callbacks) try { callback(); } catch (error) { failure ??= error; }
      };
      if (cleanups) finish(cleanups.reverse());
      cleanups = null;
      if (focusable) {
        svg.removeEventListener('keydown', handleEvent);
        svg.removeEventListener('pointerdown', handleEvent);
      }
      internals.delete(chart);
      const owner = internals.get(element);
      if (Array.isArray(owner)) {
        owner.splice(owner.indexOf(getInner) >>> 0, 1);
        if (owner.length === 1) internals.set(element, owner[0]!);
      } else internals.delete(element);
      figure.remove();
      if (ended) finish([...ended]);
      ended = undefined;
      listeners?.clear();
      listeners = null;
      focusRingEl?.remove();
      overlayEl?.remove();
      // Handles and capabilities can outlive the mount. Release both the shell and the feature-facing refs.
      if (inner) {
        inner.guides = inner.paintHover = inner.filterFocus = undefined;
        inner = undefined;
      }
      if (host) {
        host.element = host.svg = host.figure = undefined as never;
        host = undefined;
      }
      element = doc = figure = stage = svg = summary = live = undefined as never;
      state = options = tokens = driver = tableDriver = services = job = undefined as never;
      suppliedSink = undefined;
      theme = lookup = overlayEl = focusRingEl = null;
      if (!painted) {
        painted = true;
        rejectReady?.(new Error('axylo/shell: destroyed before ready'));
      }
      resolveReady = rejectReady = undefined;
      if (failure) throw failure;
    },
    focus(index) {
      if (destroyed) return;
      svg.focus();
      if (!destroyed && index !== undefined) moveFocus(index);
    },
    openTable(page = 0) { if (!destroyed) showTable(page); },
    closeTable() { if (table) closeTable(table, svg, true); table = null; },
    readout: () => destroyed ? lastReading : (lastReading = focusIndex < 0 ? null : driver.readPoint(state, focusIndex)),
    diagnostics: () => log?.slice() ?? [],
    on(event, listener) {
      return destroyed ? noop : subscribe(listeners ??= new Map(), event, listener);
    },
  };

  const getHost = (): RuntimeHost<Options, Point, Delta> => host ??= {
    chart, sink, element, svg, figure, overlay: getOverlay, defaultLookupMode: driver.defaultLookupMode,
    geometry: (): ChartGeometry | null => (destroyed ? null : (driver.geometry?.(state) ?? null)),
    viewFast(domain) {
      if (destroyed || !painted || !driver.viewFast?.(state, domain, svg)) return false;
      if (destroyed) return true;
      lookup = null;
      syncFocusRing();
      if (destroyed) return true;
      setSummary(driver.summary(state));
      emit('view', domain);
      emit('render', null);
      return true;
    },
    emit: (event, detail) => { if (!destroyed) emit(event, detail); },
    options: () => options,
    lookup: () => {
      if (destroyed || lookup) return lookup;
      const made = driver.createLookup?.(state) ?? null;
      return destroyed ? null : (lookup = made);
    },
    submit(delta, next) {
      if (destroyed) return;
      if (!driver.patchFast) adopt(next());
      // Before the first paint, or behind a pending full render, the patch would target DOM about to be
      // replaced, so it waits for that write; size, theme or focus repaints read the patched state and need not.
      else if (!painted || dirty & DIRTY_DATA || queued) (queued ??= []).push({ delta, next });
      else if (!patch(delta)) adopt(next());
    },
  };
  const getInner = (): MountInternals => inner ??= {
    kind: driver.kind, element, svg, host: getHost() as ShellHost<unknown, unknown, unknown>, state: () => state,
    table: (page, size, format) => tableDriver.table(state, page, size, format),
    point: moveFocus,
    hover: (index, detail, coords) => {
      if (destroyed) return;
      hoverIndex = index;
      if (index >= 0) cursor = index;
      syncFocusRing(coords);
      emit('hover', detail ?? null);
    },
    driver: tableDriver as TableDriver<unknown, unknown, unknown, unknown>,
    hasKeys: !!(driver.keyOf && driver.resolveKey),
    readable: (index) => !destroyed && !!driver.readPoint(state, index),
    readPoint: (index) => (destroyed ? null : driver.readPoint(state, index)),
    keyOf: (index) => (destroyed ? null : (driver.keyOf?.(state, index) ?? null)),
    resolveKey: (key, seriesIndex) => (destroyed ? -1 : (driver.resolveKey?.(state, key, seriesIndex) ?? -1)),
    onDestroy(listener) {
      if (destroyed) return noop;
      (ended ??= new Set()).add(listener);
      return () => { ended?.delete(listener); };
    },
  };
  internals.set(chart, getInner);
  const previous = internals.get(element);
  if (Array.isArray(previous)) previous.push(getInner);
  else internals.set(element, previous ? [previous, getInner] : getInner);

  const addCleanup = (cleanup: (() => void) | undefined): void => {
    // A feature can destroy its chart in setup and only then hand over its cleanup.
    if (!cleanup) return;
    if (destroyed) cleanup();
    else (cleanups ??= []).push(cleanup);
  };
  try {
    // Registration is inside the rollback so a throwing observer strands nothing registered before it.
    if (focusable) {
      svg.addEventListener('keydown', handleEvent);
      svg.addEventListener('pointerdown', handleEvent);
    }
    // Invalidate before notifying, so a throwing listener cannot skip this chart's own resize.
    // Skip the browser's spec-mandated initial ResizeObserver fire when the painted box did not change.
    if (!mountOptions.size) {
      const onSize = (rect?: DOMRectReadOnly): void => {
        if (destroyed) return;
        if (rect) {
          const pw = width, ph = height;
          readSize();
          if (width === pw && height === ph) return;
        }
        observedSize = !!rect;
        invalidate(DIRTY_SIZE);
        emit('resize', null);
      };
      // Legend wrapping and title changes can resize the stage without resizing the host.
      addCleanup(services.observeSize(element, onSize));
      addCleanup(services.observeSize(stage, onSize));
    }
    if (!cssOnly) {
      theme = services.theme(suppliedTheme ?? doc.documentElement);
      addCleanup(theme.subscribe(() => invalidate(DIRTY_THEME)));
    }
    addCleanup(services.watchDetach(element, figure, chart.destroy));
    for (const feature of features) {
      if (destroyed) break;
      const result = feature.setup(getHost());
      if (typeof result === 'function') addCleanup(result);
      else if (result) {
        if (result.cleanup) addCleanup(result.cleanup);
        Object.defineProperty(chart, feature.id, { value: result.capability, enumerable: true });
      }
    }
    // Only the populated client chrome needs to enter layout before the shared size reads.
    if (!destroyed && connectedAtMount && !mountOptions.size) {
      let visible = 0;
      for (const child of figure.children) if (!(child as HTMLElement).hidden) visible++;
      if (visible > SKELETON_CHILDREN && !ssrChildren(element).length) element.append(figure);
    }
  } catch (error) {
    try { chart.destroy(); } catch { /* the setup error is the one to report */ }
    throw error;
  }
  invalidate(DIRTY_ALL);
  return chart;
}
