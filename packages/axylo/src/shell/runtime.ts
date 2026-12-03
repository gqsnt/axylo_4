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
import { servicesFor, type FrameJob } from "./services.js";
import { createSkeleton, isSsrChild } from "./dom.js";
import { clampPage, closeTable, openTable, TABLE_PAGE_SIZE, type OpenTable } from "./table.js";

export const DIRTY_DATA = 1,
  DIRTY_SIZE = 2,
  DIRTY_THEME = 4,
  DIRTY_FOCUS = 8,
  DIRTY_TABLE = 16,
  DIRTY_ALL = 31;
const SVG_NS = "http://www.w3.org/2000/svg";
const FOCUS_PAINT = "var(--axylo-focus, var(--axylo-default-focus, #1f5fcc))";
const SKELETON_CHILDREN = 3;
const SUMMARY_INTERVAL = 1000;
const MAX_DIAGNOSTICS = 128;
const BASE_KEYS = [
  "ready",
  "update",
  "resize",
  "destroy",
  "focus",
  "openTable",
  "closeTable",
  "readout",
  "diagnostics",
  "on",
];
const KEYS = [
  "ArrowLeft",
  "ArrowRight",
  "ArrowUp",
  "ArrowDown",
  "Home",
  "End",
  "PageUp",
  "PageDown",
  "Enter",
  " ",
  "Escape",
];

/** The runtime host: the frozen ShellHost plus a lazy lookup getter, so pointer plugins pay only on intent. */
export interface RuntimeHost<Options, Point, Delta> extends ShellHost<Options, Point, Delta> {
  readonly lookup: () => LookupIndex | null;
}

/** The chart's hit-test index, built on first call and rebuilt after a state or geometry change; null without one. */
export function lookupOf<Options, Point, Delta>(
  host: ShellHost<Options, Point, Delta>,
): LookupIndex | null {
  return (host as Partial<RuntimeHost<Options, Point, Delta>>).lookup?.() ?? null;
}

/**
 * Internal, for axylo/sync and axylo/export only: what a mount owns that the frozen handle does not expose.
 * Registered per mount (never at import), keyed by the handle and by its host element, dropped on destroy.
 */
/** Internal: CSV passes a raw-number formatter as the table's fourth argument; display tables omit it. */
export type NumberText = (v: number) => string;
/** Raw CSV text: exact finite numbers, empty for missing; never a locale string. */
export const rawNumber: NumberText = (v) => (Number.isFinite(v) ? String(v) : "");
/** Structural driver whose table accepts the optional CSV formatter; custom drivers ignore the extra argument. */
export type TableDriver<O, S, P, D = never> = Omit<ChartDriver<O, S, P, D>, "table"> & {
  /** The driver paints with CSS custom properties and does not read theme tokens. */
  readonly cssTheme?: true;
  /** Retained frames leave the shell overlay above their marks. */
  readonly preservesOverlay?: true;
  readonly measureAndRender: ChartDriver<O, S, P, D>["measureAndRender"] & {
    readonly preservesOverlay?: true;
  };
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
export interface ColumnRow {
  readonly index: number;
  readonly seriesIndex: number;
  readonly color: string;
  readonly name: string;
  readonly value: string;
}
/** Every series at one x or category, as a lookup's optional `describe(index)` returns it. */
export interface ColumnReading {
  readonly header: string;
  readonly rows: readonly ColumnRow[];
}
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
  legendChanged?: () => void;
  /**
   * Pointer hover: marks the datum (index < 0 restores the keyboard ring) without announcing,
   * and emits `detail` as the one 'hover' event; callers build it with `hoverDetail` so the core stays lean.
   */
  readonly hover: (
    index: number,
    detail?: HoverPayload | null,
    coords?: FocusCoords | null,
  ) => void;
  /** Installed by readout features, so the bare shell only pays for its keyboard overlay. */
  guides?: () => SVGElement;
  syncGuides?: () => void;
  paintHover?: (mark: SVGElement, index: number, point: boolean, radius: number) => void;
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
  el.setAttribute(name, "" + value);
}

/** Shared by retained cartesian and polar marks so unchanged attributes are not rewritten. */
export function updateSvg<T extends Element>(
  node: T,
  attrs: Record<string, string | number | null>,
  text?: string,
): T {
  for (const key in attrs) setAttr(node, key, attrs[key]!);
  if (text !== undefined && node.textContent !== text) node.textContent = text;
  return node;
}

/** Presentation attributes are shared by the shell ring and the pointer features. */
export const setAttrs = updateSvg;

export function svgNode<K extends keyof SVGElementTagNameMap>(
  doc: Document,
  tag: K,
  attrs: Record<string, string | number>,
): SVGElementTagNameMap[K] {
  const el = doc.createElementNS(SVG_NS, tag);
  for (const name in attrs) svgAttr(el, name, attrs[name]!);
  return el;
}

export function setAttr(el: Element, name: string, raw: string | number | null): void {
  const value = raw === null ? null : "" + raw;
  if (el.getAttribute(name) === value) return;
  if (value === null) el.removeAttribute(name);
  else el.setAttribute(name, value);
}

/** Opt into transient ink only when a readout or synced hover needs it. */
export function guideLayer(inner: MountInternals): () => SVGElement {
  if (inner.guides) return inner.guides;
  const { svg, host } = inner;
  const overlay = host.overlay!;
  inner.paintHover = (mark, index, point, radius) => {
    const hover = index >= 0;
    const color = hover && point && inner.driver.hoverColor?.(inner.state(), index);
    const dot = hover && point && (color || radius <= 6);
    setAttr(mark, "class", dot ? "axylo-hover-dot" : hover ? "axylo-hover" : "");
    setAttr(mark, "fill", dot ? `var(--axylo-active, ${color || FOCUS_PAINT})` : "none");
  };
  if (!("viewBox" in svg) || !svg.parentElement?.matches?.(".axylo-stage"))
    return (inner.guides = overlay);
  return (inner.guides = () => {
    const layer = svgNode(svg.ownerDocument, "svg", {
      class: "axylo-transient-svg",
      "aria-hidden": "true",
      "pointer-events": "none",
    });
    const sync = () => {
      for (const attr of ["viewBox", "width", "height", "preserveAspectRatio"])
        setAttr(layer, attr, svg.getAttribute(attr));
    };
    sync();
    svg.after(layer);
    if (svg.ownerDocument.defaultView?.getComputedStyle(layer).position === "static") {
      layer.remove();
      return (inner.guides = overlay)();
    }
    inner.syncGuides = sync;
    inner.onDestroy(() => {
      layer.replaceChildren();
      layer.remove();
    });
    inner.guides = () => layer;
    return layer;
  });
}

// Exact references win globally so an earlier duplicate can't consume a later item's surviving identity.
export interface SeriesIdentity {
  readonly name?: string;
  readonly label?: string;
  readonly values?: unknown;
}

export function matchSeries(
  previous: readonly SeriesIdentity[],
  next: readonly SeriesIdentity[],
): Int32Array {
  const matches = new Int32Array(next.length).fill(-1);
  const used = new Set<number>();
  for (const key of [
    (s: SeriesIdentity) => s,
    (s: SeriesIdentity) => s.values,
    (s: SeriesIdentity) => s.name ?? s.label ?? "",
  ]) {
    next.forEach((item, i) => {
      const value = key(item);
      if (matches[i]! >= 0 || value == null) return;
      const j = previous.findIndex((other, j) => !used.has(j) && value === key(other));
      if (j >= 0) {
        matches[i] = j;
        used.add(j);
      }
    });
  }
  return matches;
}

/** Local and synced hovers publish the same reading and the same datum coordinates. */
export function hoverReading(
  index: number,
  reading: KeyboardReading<unknown> | null,
  c?: FocusCoords | null,
  label?: string | null,
  px?: number,
  py?: number,
): HoverPayload | null {
  const { x: fx, y: fy } = c ?? {};
  return (
    reading && {
      ...reading,
      index,
      px: px ?? fx,
      py: py ?? fy,
      fx,
      fy,
      label: label ?? reading.text,
      reading,
    }
  );
}
export function hoverDetail(
  inner: MountInternals,
  index: number,
  label?: string | null,
  px?: number,
  py?: number,
): HoverPayload | null {
  const reading = index < 0 ? null : inner.readPoint(index);
  if (reading) guideLayer(inner);
  return hoverReading(
    index,
    reading,
    reading && inner.driver.focusCoords?.(inner.state(), index),
    label,
    px,
    py,
  );
}
const internals = new WeakMap<object, MountInternals | MountInternals[]>();
/** The internals of a live mounted handle, or of the most recent live mount on an element; null otherwise. */
export function internalsOf(target: object): MountInternals | null {
  const entry = internals.get(target);
  return (Array.isArray(entry) ? entry.at(-1) : entry) ?? null;
}
/** Internal: the stage <svg> of a live mounted handle, so features need no chart-specific lookup. */
export const svgOf = (chart: object): SVGSVGElement | null => internalsOf(chart)?.svg ?? null;
/** Internal: the driver's reading of one point on a live handle's committed state, built only when asked. */
export const readPointOf = (chart: object, index: number): KeyboardReading<unknown> | null =>
  internalsOf(chart)?.readPoint(index) ?? null;

let hinted = false;
let emptyTheme: ThemeTokens | undefined;

export function mountChart<Options, State, Point, Delta>(
  element: HTMLElement,
  chartDriver: ChartDriver<Options, State, Point, Delta>,
  mountOptions: MountOptions<
    Options,
    readonly AnyFeature<ShellHost<Options, Point, Delta>>[] | undefined
  >,
): ShellChartBase<Options, Point> {
  const driver = chartDriver as TableDriver<Options, State, Point, Delta>;
  const features = mountOptions.features ?? [];
  // Allocated on the first report and capped, so a healthy chart holds nothing and a live one cannot grow per render.
  let log: Diagnostic[] | undefined;
  // Render-time conditions the last render reported: a render repeating one is not logged again until a render
  // without it re-arms it. Only the latest render's keys are held, never every key ever seen. `reported` is null
  // outside measureAndRender, so input rejections and feature reports are always logged.
  let shown: Set<string> | null | undefined,
    reported: Set<string> | null | undefined = null;
  const listeners = new Map<ShellEvent, Set<(detail: unknown) => void>>();
  const emit = (event: ShellEvent, detail: unknown): void => {
    const set = listeners.get(event);
    if (set?.size) for (const listener of [...set]) listener(detail);
  };
  let upstream = mountOptions.sink;
  const sink: DiagnosticSink = {
    report(d) {
      const key = reported !== null && `${d.code}|${d.field}|${d.index}|${d.message}`;
      if (key && (reported ??= new Set()).size < MAX_DIAGNOSTICS) reported.add(key);
      if (!key || !shown?.has(key)) (log ??= []).push(d) > MAX_DIAGNOSTICS && log.shift();
      upstream?.report(d);
      emit("diagnostic", d);
    },
  };

  // Validate the whole list before any setup, so a collision installs nothing.
  const seen = new Set(BASE_KEYS);
  for (const f of features) {
    if (seen.has(f.id)) {
      sink.report(
        __DEV__
          ? {
              code: "AX199",
              severity: "error",
              field: "features",
              message: `Feature id "${f.id}" is duplicated or collides with the chart handle.`,
            }
          : { code: "AX199", severity: "error", field: "features" },
      );
      throw new Error(`axylo/shell: feature id "${f.id}"`);
    }
    seen.add(f.id);
  }

  const first = driver.prepare(mountOptions.options, sink);
  if (!first.ok) throw new Error("axylo/shell: options rejected");

  const ssrChildren = () => [...(element.children ?? [])].filter(isSsrChild);
  let doc = element.ownerDocument;
  const connectedAtMount = element.isConnected;
  const services = servicesFor(doc);
  const suppliedTheme = mountOptions.theme;
  const preservesOverlay = driver.preservesOverlay || driver.measureAndRender.preservesOverlay;
  const cssOnly = driver.cssTheme && !suppliedTheme;
  let theme = cssOnly ? null : services.theme(suppliedTheme ?? doc.documentElement);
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
  let width = 0,
    height = 0;
  let observedSize = false;
  let destroyed = false,
    painted = false;
  let lastReading: KeyboardReading<Point> | null = null;
  const ended = new Set<() => void>();
  let lookup: LookupIndex | null = null;
  let table: OpenTable | null = null;
  let overlayEl: SVGGElement | null = null;
  let focusRingEl: SVGElement | null = null;
  let summaryTimer: ReturnType<typeof setTimeout> | 0 = 0;
  let summaryAt = 0;
  // Deltas that arrive before the first paint or behind a pending full render, applied in order after it lands.
  const queued: { delta: Delta; next: () => Options }[] = [];
  const cleanups: (() => void)[] = [];

  const figureLabel = (o: Options): string => {
    const label = (o as { label?: unknown } | null | undefined)?.label;
    return typeof label === "string" && label.trim() ? label : driver.kind;
  };
  let currentLabel = figureLabel(options);
  const focusable = mountOptions.focusable !== false;
  let { figure, summary, stage, svg, live } = createSkeleton(
    doc,
    currentLabel,
    driver.summary(state),
    focusable,
  );
  const readSize = (): void => {
    const w = !fixedSize() && figure.parentNode ? stage.clientWidth : 0;
    const h = w && stage.clientHeight;
    width = fixedWidth ?? (h ? w : element.clientWidth);
    height = fixedHeight ?? (h || element.clientHeight);
  };
  // The prepared revision already has a summary. An accepted update can invalidate it even if it reuses state.
  let initialSummaryCurrent = true;

  const fixedSize = () => fixedWidth != null && fixedHeight != null;
  let stopSize: (() => void) | undefined;
  const observeSize = (): void => {
    if (fixedSize()) {
      stopSize?.();
      stopSize = undefined;
    } else
      stopSize ??= services.observeChartSize(element, stage, (rect) => {
        // Ignore the initial delivery when the first paint already has the measured box.
        if (rect) {
          const pw = width,
            ph = height;
          readSize();
          if (width === pw && height === ph) return;
        }
        observedSize = !!rect;
        invalidate(DIRTY_SIZE);
        emit("resize", null);
      });
  };

  const getOverlay = (): SVGGElement => {
    if (!overlayEl) {
      overlayEl = svgNode(doc, "g", { class: "axylo-overlay", "pointer-events": "none" });
    }
    if (overlayEl.parentNode !== svg) svg.append(overlayEl);
    return overlayEl;
  };

  const syncFocusRing = (coords?: FocusCoords | null): void => {
    const active = hoverIndex >= 0 ? hoverIndex : focusIndex;
    const fc = coords === undefined && active >= 0 ? driver.focusCoords?.(state, active) : coords;
    // A filled mark is outlined in its own shape for keyboard focus too: the point ring is for point marks, and a
    // bar's focus coordinate (its top edge) would otherwise draw an orphaned circle whenever no hover followed.
    const outline = active >= 0 && driver.hoverPath?.(state, active);
    if (!(outline || (fc && Number.isFinite(fc.x + fc.y)))) {
      if (focusRingEl) setAttr(focusRingEl, "d", "");
      return;
    }
    focusRingEl ??= svgNode(doc, "path", {
      "data-axylo-transient": 1,
      stroke: FOCUS_PAINT,
      "stroke-width": 2,
      fill: "none",
    });
    const overlay = (inner.guides ?? getOverlay)();
    if (focusRingEl.parentNode !== overlay) overlay.append(focusRingEl);
    const { x, y, width, height, r = 5 } = fc ?? {};
    const box = width !== undefined && height !== undefined;
    inner.paintHover?.(focusRingEl, hoverIndex, !outline && !box, r);
    setAttr(
      focusRingEl,
      "d",
      outline ||
        (box
          ? `M${x},${y}h${width}v${height}h${-width}Z`
          : `M${x! - r},${y}a${r},${r} 0 1,0 ${2 * r},0a${r},${r} 0 1,0 ${-2 * r},0`),
    );
  };

  let resolveReady!: () => void;
  let rejectReady!: (error: unknown) => void;
  const ready = new Promise<void>((resolve, reject) => {
    resolveReady = resolve;
    rejectReady = reject;
  });
  // A rejection nobody awaits (destroy before ready) must not surface as unhandled.
  ready.catch(() => {});

  const job: FrameJob = {
    read() {
      if (destroyed) return;
      // A table-only refresh draws nothing from geometry or theme, so it skips the reads.
      if (painted && dirty === DIRTY_TABLE) return;
      // Skip forced layout reads on data/zoom/focus updates when size has not changed.
      if (!painted || (dirty & DIRTY_SIZE && !observedSize)) readSize();
      observedSize = false;
      // Initialize on demand so a bare import has no work to retain.
      tokens = theme
        ? theme.read()
        : (emptyTheme ??= Object.freeze({ values: Object.freeze({}), forcedColors: false }));
      // Keep the dev probe in the read phase even when the driver needs no snapshot.
      if (__DEV__ && !painted && !hinted) {
        hasStylesheet = theme
          ? !!tokens.values["--axylo-stylesheet"]
          : !!doc.defaultView
              ?.getComputedStyle(doc.documentElement)
              ?.getPropertyValue("--axylo-stylesheet")
              .trim();
      }
    },
    write() {
      if (destroyed || !dirty) return;
      if (!painted && connectedAtMount && !element.isConnected) {
        chart.destroy();
        return;
      }
      const mask = dirty;
      dirty = 0;
      // A shell-only table refresh (from fast patches) leaves the chart's own paint untouched.
      if (!painted || mask !== DIRTY_TABLE) {
        // Hit-testing depends on layout as well as state, so any geometry-bearing render stales the index.
        if (mask & ~DIRTY_FOCUS) lookup = null;
        const keepOverlay = painted && preservesOverlay;
        if (!keepOverlay && overlayEl && overlayEl.parentNode === svg) overlayEl.remove();
        reported = undefined;
        try {
          driver.measureAndRender(
            state,
            {
              width,
              height,
              theme: tokens,
              locale: doc.documentElement.lang || "en",
              dpr: doc.defaultView?.devicePixelRatio || 1,
            },
            svg,
            mask,
          );
        } finally {
          shown = reported;
          reported = null;
        }
        if (destroyed) return;
        inner.syncGuides?.();
        syncFocusRing();
        if (
          overlayEl &&
          (keepOverlay ? overlayEl !== svg.lastElementChild : overlayEl.parentNode !== svg)
        )
          svg.append(overlayEl);
        // SSR stays live until the replacement figure has rendered.
        if (!painted) {
          if (connectedAtMount && !element.isConnected) {
            chart.destroy();
            return;
          }
          for (const c of ssrChildren()) if (c !== figure) c.remove();
          if (!figure.parentNode) element.append(figure);
        }
        emit("render", null);
        if (destroyed) return;
      }
      if (mask & DIRTY_DATA) {
        const nextLabel = figureLabel(options);
        if (nextLabel !== currentLabel) {
          currentLabel = nextLabel;
          figure.setAttribute("aria-label", nextLabel);
        }
        if (painted || !initialSummaryCurrent) setSummary(driver.summary(state));
      }
      // An open table follows accepted data, so it never describes a state the chart no longer draws.
      if (table && mask & (DIRTY_DATA | DIRTY_TABLE)) showTable(table.page);
      if (!painted) {
        // The hint goes out before the frame counts as painted, so a throwing sink still rolls the mount back.
        if (__DEV__ && !hinted && !hasStylesheet) {
          hinted = true;
          sink.report({
            code: "AX199",
            severity: "hint",
            message: "Import 'axylo/style.css' or install the styles() feature.",
          });
        }
        painted = true;
        resolveReady();
      }
      // A declined delta falls back to its options. Replay pauses until that revision paints.
      while (queued.length) {
        const item = queued.shift()!;
        if (!patch(item.delta) && adopt(item.next())) break;
      }
    },
    // A first frame that fails settles ready and removes the partial mount; later failures keep the last paint.
    fail(error) {
      if (painted) return false;
      painted = true;
      rejectReady(error);
      try {
        chart.destroy();
      } catch {
        /* the frame error is the one to report */
      }
      // The rejected ready carries the error, so the hub must not report it globally as well.
      return true;
    },
  };
  const showTable = (page: number): void => {
    const first = driver.table(state, 0, TABLE_PAGE_SIZE),
      at = clampPage(page, first.total, TABLE_PAGE_SIZE);
    table = openTable(
      stage,
      `${driver.kind} data`,
      at ? driver.table(state, at, TABLE_PAGE_SIZE) : first,
      showTable,
      chart.closeTable,
      table,
    );
  };
  const invalidate = (mask: number): void => {
    if (destroyed) return;
    dirty |= mask;
    services.schedule(job, !painted);
  };
  // Rewriting the one Text node in place keeps aria-describedby live without a childList mutation per update.
  const setSummary = (text: string): void => {
    const node = summary.firstChild;
    if (summary.textContent === text) return;
    if (node?.nodeType === 3) (node as Text).data = text;
    else summary.textContent = text;
  };
  // Streams update the summary at most once a second, with a trailing update so the last frame is described.
  const throttleSummary = (): void => {
    if (summaryTimer) return;
    const wait = Math.max(0, summaryAt + SUMMARY_INTERVAL - Date.now());
    summaryTimer = setTimeout(() => {
      summaryTimer = 0;
      summaryAt = Date.now();
      if (!destroyed) setSummary(driver.summary(state));
    }, wait);
  };
  const patch = (delta: Delta): boolean => {
    if (!driver.patchFast?.(state, delta, svg)) return false;
    if (destroyed) return true;
    lookup = null;
    if (focusRingEl) syncFocusRing();
    // Only a table the reader opened pays for streaming, and a burst of patches coalesces into one refresh.
    if (table) invalidate(DIRTY_TABLE);
    throttleSummary();
    emit("render", null);
    return true;
  };
  const adopt = (next: Options): boolean => {
    const prepared = driver.prepare(next, sink, state);
    if (!prepared.ok || destroyed) return false;
    state = prepared.state;
    options = next;
    lookup = null;
    initialSummaryCurrent = false;
    invalidate(prepared.dirty | DIRTY_DATA);
    return true;
  };
  const moveFocus = (index: number): KeyboardReading<Point> | null => {
    focusIndex = cursor = index = inner.filterFocus?.(index, index < focusIndex) ?? index;
    hoverIndex = -1;
    const reading = driver.readPoint(state, index);
    live.textContent = reading?.text ?? "";
    emit("focus", reading);
    invalidate(DIRTY_FOCUS);
    return reading;
  };
  function handleEvent(event: Event): void {
    const key = (event as KeyboardEvent).key as NavigationKey;
    // DOM adapters can supply a typeless event with an empty key for pointer input.
    if (event.type === "pointerdown" || !(event.type || key)) {
      svg.focus();
      return;
    }
    if (!KEYS.includes(key)) return;
    if ((event as KeyboardEvent).shiftKey && (key === "ArrowLeft" || key === "ArrowRight")) return;
    event.preventDefault();
    const result = driver.navigate(state, cursor, key);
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
    const reading =
      index !== focusIndex || root
        ? moveFocus(index)
        : select
          ? driver.readPoint(state, index)
          : null;
    if (select && (reading || entry)) emit("select", reading);
  }
  // Some DOM adapters invoke listeners directly. Both registrations can still share one callable object.
  handleEvent.handleEvent = handleEvent;

  const chart: ShellChartBase<Options, Point> = {
    ready,
    // Full options supersede any delta still waiting for the pending render.
    update(next) {
      if (!destroyed && adopt(next)) queued.length = 0;
    },
    resize(w, h) {
      if (!destroyed) {
        fixedWidth = w;
        fixedHeight = h;
        observedSize = false;
        observeSize();
        invalidate(DIRTY_SIZE);
        emit("resize", null);
      }
    },
    destroy() {
      if (destroyed) return;
      destroyed = true;
      services.cancel(job);
      if (summaryTimer) clearTimeout(summaryTimer);
      queued.length = 0;
      if (table) closeTable(table, svg, false);
      table = null;
      overlayEl = focusRingEl = null;
      let failure: unknown = null;
      const finish = (callbacks: Iterable<() => void>): void => {
        for (const callback of callbacks)
          try {
            callback();
          } catch (error) {
            failure ??= error;
          }
      };
      finish(cleanups.reverse());
      cleanups.length = 0;
      figure.remove();
      listeners.clear();
      internals.delete(chart);
      const owners = internals.get(element) as MountInternals[];
      owners.splice(owners.indexOf(inner), 1);
      if (!owners.length) internals.delete(element);
      inner.guides = inner.syncGuides = inner.paintHover = inner.filterFocus = undefined;
      finish([...ended]);
      ended.clear();
      host.element = host.svg = host.figure = upstream = undefined as never;
      state =
        options =
        element =
        inner =
        figure =
        summary =
        stage =
        svg =
        live =
        doc =
        tokens =
          undefined as never;
      theme = lookup = null;
      if (!painted) {
        painted = true;
        rejectReady(new Error("axylo/shell: destroyed before ready"));
      }
      if (failure) throw failure;
    },
    focus(index) {
      if (!destroyed) {
        svg.focus();
        if (!destroyed && index !== undefined) moveFocus(index);
      }
    },
    openTable(page = 0) {
      if (!destroyed) showTable(page);
    },
    closeTable() {
      if (table) closeTable(table, svg, true);
      table = null;
    },
    readout: () =>
      destroyed
        ? lastReading
        : (lastReading = focusIndex < 0 ? null : driver.readPoint(state, focusIndex)),
    diagnostics: () => [...(log ?? [])],
    on(event, listener) {
      if (destroyed) return () => {};
      let set = listeners.get(event);
      if (!set) listeners.set(event, (set = new Set()));
      set.add(listener);
      return () => {
        set.delete(listener);
      };
    },
  };

  const geometry = (): ChartGeometry | null =>
    destroyed ? null : (driver.geometry?.(state) ?? null);
  const viewFast = (domain: readonly [number, number]): boolean => {
    if (destroyed || !painted || !driver.viewFast?.(state, domain, svg)) return false;
    lookup = null;
    syncFocusRing();
    setSummary(driver.summary(state));
    emit("view", domain);
    emit("render", null);
    return true;
  };

  const host: {
    -readonly [K in keyof RuntimeHost<Options, Point, Delta>]: RuntimeHost<
      Options,
      Point,
      Delta
    >[K];
  } = {
    chart,
    sink,
    element,
    svg,
    figure,
    overlay: getOverlay,
    defaultLookupMode: driver.defaultLookupMode,
    geometry,
    viewFast,
    emit: (event, detail) => {
      if (!destroyed) emit(event, detail);
    },
    options: () => options,
    lookup: () => (destroyed ? null : (lookup ??= driver.createLookup?.(state) ?? null)),
    submit(delta, next) {
      if (destroyed) return;
      if (!driver.patchFast) adopt(next());
      // Before the first paint, or behind a pending full render, the patch would target DOM about to be
      // replaced, so it waits for that write; size, theme or focus repaints read the patched state and need not.
      else if (!painted || dirty & DIRTY_DATA || queued.length) queued.push({ delta, next });
      else if (!patch(delta)) adopt(next());
    },
  };
  let inner: MountInternals = {
    kind: driver.kind,
    element,
    svg,
    host: host as ShellHost<unknown, unknown, unknown>,
    state: () => state,
    table: (page, size, format) => driver.table(state, page, size, format),
    point: (index = focusIndex) => {
      if (!destroyed) moveFocus(index);
    },
    hover: (index, detail, coords) => {
      if (destroyed) return;
      hoverIndex = index;
      if (index >= 0) cursor = index;
      syncFocusRing(coords);
      emit("hover", detail ?? null);
    },
    driver: driver as TableDriver<unknown, unknown, unknown, unknown>,
    hasKeys: !!(driver.keyOf && driver.resolveKey),
    readable: (index) => !destroyed && !!inner.readPoint(index),
    readPoint: (index) => (destroyed ? null : driver.readPoint(state, index)),
    keyOf: (index) => (destroyed ? null : (driver.keyOf?.(state, index) ?? null)),
    resolveKey: (key, seriesIndex) =>
      destroyed ? -1 : (driver.resolveKey?.(state, key, seriesIndex) ?? -1),
    onDestroy: (listener) => {
      if (destroyed) return () => {};
      ended.add(listener);
      return () => {
        ended.delete(listener);
      };
    },
  };
  internals.set(chart, inner);
  let owners = internals.get(element) as MountInternals[] | undefined;
  if (!owners) internals.set(element, (owners = []));
  owners.push(inner);

  try {
    // Registration is inside the rollback so a throwing observer strands nothing registered before it.
    const input = ["keydown", "pointerdown"];
    if (focusable) for (const type of input) svg.addEventListener(type, handleEvent);
    cleanups.push(() => {
      if (focusable) for (const type of input) svg.removeEventListener(type, handleEvent);
      stopSize?.();
      stopSize = undefined;
    });
    observeSize();
    if (theme) cleanups.push(theme.subscribe(() => invalidate(DIRTY_THEME)));
    cleanups.push(services.watchDetach(element, figure, chart.destroy));
    for (const feature of features) {
      const result = feature.setup(host);
      const cleanup = typeof result === "function" ? result : result?.cleanup;
      if (destroyed) {
        cleanup?.();
        break;
      }
      if (cleanup) cleanups.push(cleanup);
      if (result && typeof result !== "function") {
        Object.defineProperty(chart, feature.id, { value: result.capability, enumerable: true });
      }
    }
    // Only the populated client chrome needs to enter layout before the shared size reads.
    if (!destroyed && connectedAtMount && !fixedSize()) {
      let visible = 0;
      for (const child of figure.children) if (!(child as HTMLElement).hidden) visible++;
      if (visible > SKELETON_CHILDREN && !ssrChildren().length) element.append(figure);
    }
  } catch (error) {
    try {
      chart.destroy();
    } catch {
      /* the setup error is the one to report */
    }
    throw error;
  }
  invalidate(DIRTY_ALL);
  return chart;
}
