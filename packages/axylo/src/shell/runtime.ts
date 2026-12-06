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
import { readNativeTheme, servicesFor, type FrameJob } from "./services.js";
import {
  SVG_NS,
  createSkeleton,
  isSsrChild,
  prepareNamed,
  rejectionDetail,
  setAttr,
  setAttrs,
  setText,
  svgNode,
  type Skeleton,
} from "./dom.js";
import { clampPage, openTable, TABLE_PAGE_SIZE, type OpenTable } from "./table.js";

export { setAttr, setAttrs, svgNode, updateSvg } from "./dom.js";

export const DIRTY_DATA = 1,
  DIRTY_SIZE = 2,
  DIRTY_THEME = 4,
  DIRTY_FOCUS = 8,
  DIRTY_TABLE = 16,
  DIRTY_ALL = 31;
const FOCUS_PAINT = "var(--axylo-focus, var(--axylo-default-focus, #1f5fcc))";
const SKELETON_CHILDREN = 3;
const SUMMARY_INTERVAL = 1000;
const MAX_DIAGNOSTICS = 128;
const FOCUS_INPUT = ["keydown", "pointerdown"] as const;
const BASE_KEYS = [
  "ready", "update", "resize", "destroy", "focus", "openTable", "closeTable", "readout", "diagnostics", "on",
];
const navigationKey = /^(Arrow(Left|Right|Up|Down)|Page(Up|Down)|Home|End|Enter| |Escape)$/;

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
  /** A cold paint can reconcile parsed SVG children. A callback seeds driver-owned node maps. */
  readonly adoptSvg?: true | import("./adopt.js").CursorSeed | ((svg: SVGSVGElement, state: S, seeds: import("./adopt.js").SsrSeeds) => void);
  /** Retained frames leave the shell overlay above their marks. */
  readonly preservesOverlay?: true;
  /** Drops caches keyed by mounted SVG nodes, which may outlive the chart. */
  dispose?(svg: SVGSVGElement, state: S): void;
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
  /** Optional feature measurement in the shared read phase. */
  measure?: () => void;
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
  paintHover?: (
    inner: MountRecord,
    mark: SVGElement,
    index: number,
    point: boolean,
    radius: number,
  ) => void;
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

function retainedGroup(parent: Element, offset: number, nodes = new Map<number, SVGElement>()) {
  let next = new Map<number, SVGElement>();
  const marks = {
    revision: undefined as object | undefined,
    child(
      key: number,
      tag: string,
      attrs: Record<string, string | number | null>,
      text?: string,
    ): Element {
      const old = nodes.get(key);
      const node = old ?? parent.ownerDocument.createElementNS(SVG_NS, tag);
      next.set(key, node);
      setAttrs(node, attrs, !old);
      if (text !== undefined) {
        if (old) setText(node, text);
        else if (text) node.textContent = text;
      }
      return node;
    },
    finish(revision?: object, start?: (parent: Element, previous: Map<number, SVGElement>) => number) {
      let i = start?.(parent, nodes) ?? offset;
      // Remove obsolete siblings before comparing order so the surviving nodes can stay put.
      for (const [key, node] of nodes) if (!next.has(key)) node.remove();
      // A fresh run at the tail can append in paint order without indexing the live collection.
      if (!nodes.size && i === parent.children.length && parent.appendChild) {
        for (const node of next.values()) parent.appendChild(node);
      } else
        for (const node of next.values()) {
          const before = parent.children[i++];
          if (node !== before) parent.insertBefore(node, before ?? null);
        }
      nodes.clear();
      [nodes, next] = [next, nodes];
      marks.revision = revision;
    },
  };
  return () => {
    next.clear();
    return marks;
  };
}

const retained = new WeakMap<Element, ReturnType<typeof retainedGroup>>();

export function retainSvg(parent: Element, offset = 0, seed?: Map<number, SVGElement>) {
  let paint = retained.get(parent);
  if (seed || !paint) retained.set(parent, (paint = retainedGroup(parent, offset, seed)));
  return paint();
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
  const fx = c?.x,
    fy = c?.y;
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
  inner: MountRecord,
  index: number,
  label?: string | null,
  px?: number,
  py?: number,
): HoverPayload | null {
  const reading = index < 0 ? null : inner.readPoint(index);
  return hoverReading(
    index,
    reading,
    reading && inner.driver.focusCoords?.(inner.state(), index),
    label,
    px,
    py,
  );
}
export type MountRecord = Omit<MountInternals, "table" | "hasKeys" | "readable" | "keyOf" | "resolveKey">;
/** A stock feature can retain its layer above the shell's overlay. */
export const foregrounds = new WeakMap<Element, Element>();
const internals = new WeakMap<object, MountRecord | MountRecord[] | null>();
/** The live mount behind a chart handle or host element. */
export function mountOf(target: object): MountRecord | null {
  const entry = internals.get(target);
  return Array.isArray(entry) ? entry.at(-1)! : entry ?? null;
}
/** True for a handle whose mount was destroyed. */
export const retired = (target: object): boolean => internals.get(target) === null;
/** Build the CSV and synchronization adapters only for consumers that request them. */
export function internalsOf(target: object): MountInternals | null {
  const mount = mountOf(target);
  if (!mount) return null;
  if (!("table" in mount)) {
    const {driver, state} = mount;
    Object.assign(mount, {
      table: (page, size, format) => driver.table(state(), page, size, format),
      hasKeys: !!(driver.keyOf && driver.resolveKey),
      readable: index => !!mount.readPoint(index),
      keyOf: index => mount.host.svg ? driver.keyOf?.(state(), index) ?? null : null,
      resolveKey: (key, series) => mount.host.svg ? driver.resolveKey?.(state(), key, series) ?? -1 : -1,
    } satisfies Pick<MountInternals, "table" | "hasKeys" | "readable" | "keyOf" | "resolveKey">);
  }
  return mount as MountInternals;
}
/** Internal: the stage <svg> of a live mounted handle, so features need no chart-specific lookup. */
export const svgOf = (chart: object): SVGSVGElement | null => mountOf(chart)?.svg ?? null;
/** Internal: the driver's reading of one point on a live handle's committed state, built only when asked. */
export const readPointOf = (chart: object, index: number): KeyboardReading<unknown> | null =>
  mountOf(chart)?.readPoint(index) ?? null;

const noop = () => {};
let hinted = false;
// Development builds only: set while a driver draws (drawing is synchronous), so a failed frame can tell a draw
// that threw from a failed read or a sink that threw. Production never reads or writes it.
let drawing = false;
let emptyTheme: ThemeTokens | undefined;

export type NativeTheme = (element: Element, view: Window | null, forcedColors: boolean) => ThemeTokens;

export function mountChart<Options, State, Point, Delta>(
  element: HTMLElement,
  chartDriver: ChartDriver<Options, State, Point, Delta>,
  mountOptions: MountOptions<
    Options,
    readonly AnyFeature<ShellHost<Options, Point, Delta>>[] | undefined
  >,
): ShellChartBase<Options, Point> {
  return mountRuntime(element, chartDriver, mountOptions, readNativeTheme);
}

export function mountRuntime<Options, State, Point, Delta>(
  element: HTMLElement,
  chartDriver: ChartDriver<Options, State, Point, Delta>,
  mountOptions: MountOptions<
    Options,
    readonly AnyFeature<ShellHost<Options, Point, Delta>>[] | undefined
  >,
  readNative: NativeTheme | undefined,
): ShellChartBase<Options, Point> {
  const driver = chartDriver as TableDriver<Options, State, Point, Delta>;
  const features = mountOptions.features ?? [];
  // Allocated on the first report and capped, so a healthy chart holds nothing and a live one cannot grow per render.
  let log: Diagnostic[] | undefined;
  // Render-time conditions the last render reported: a render repeating one is not logged again until a render
  // without it re-arms it. Only the latest render's keys are held, never every key ever seen. `reported` is null
  // outside measureAndRender, so input rejections and feature reports are always logged.
  let shown: Set<string> | null | undefined;
  let reported: Set<string> | null | undefined = null;
  const listeners = new Map<ShellEvent | undefined, Set<(detail: unknown) => void>>();
  const emit = (event: ShellEvent, detail: unknown): void => {
    const set = listeners.get(event);
    if (set) for (const listener of [...set]) listener(detail);
  };
  let upstream = mountOptions.sink;
  const sink: DiagnosticSink = {
    report(d) {
      const key = reported !== null && `${d.code}|${d.field}|${d.index}|${d.message}`;
      if (key && (reported ??= new Set()).size < MAX_DIAGNOSTICS) reported.add(key);
      if ((!key || !shown?.has(key)) && (log ??= []).push(d) > MAX_DIAGNOSTICS) log.shift();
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

  // The development build names options a driver cannot read (see prepareNamed); production is unchanged.
  const first = __DEV__
    ? prepareNamed(driver, mountOptions.options, sink)
    : driver.prepare(mountOptions.options, sink);
  if (!first.ok) throw new Error("axylo/shell: options rejected" + (__DEV__ ? rejectionDetail(log) : ""));

  const ssrChildren = () => [...(element.children ?? [])].filter(isSsrChild);
  let doc = element.ownerDocument;
  const connectedAtMount = element.isConnected;
  let services = servicesFor(doc);
  const suppliedTheme = mountOptions.theme;
  const preservesOverlay = driver.preservesOverlay || driver.measureAndRender.preservesOverlay;
  const cssOnly = driver.cssTheme && !suppliedTheme;
  // Without a native reader the driver is cssTheme (see mountCssChart), so only a supplied root reaches here.
  let theme = cssOnly ? null : services.theme(suppliedTheme ?? doc.documentElement, readNative!);
  let tokens: ThemeTokens;
  let hasStylesheet = false;
  let state = first.state;
  let options = mountOptions.options;
  let dirty = DIRTY_ALL;
  let focusIndex = -1;
  let hoverIndex = -1;
  // Where arrow keys continue from: the keyboard focus or, if later, the datum the pointer hovered or pinned.
  let cursor = -1;
  let { width: fixedWidth, height: fixedHeight } = mountOptions.size ?? {};
  let width = 0,
    height = 0;
  let observedSize = false;
  let destroyed = false,
    painted = false;
  let lastReading: KeyboardReading<Point> | null = null;
  let lookup: LookupIndex | null = null;
  let table: OpenTable | null = null;
  let overlayEl: SVGGElement | null = null;
  let focusRingEl: SVGElement | null = null;
  let summaryTimer: ReturnType<typeof setTimeout> | 0 = 0;
  let summaryAt = 0;
  // Deltas that arrive before the first paint or behind a pending full render, applied in order after it lands.
  const queued: (() => boolean)[] = [];
  const cleanups: (() => void)[] = [];

  const figureLabel = (o: Options): string => {
    const label = (o as { label?: unknown } | null | undefined)?.label;
    return typeof label === "string" && label.trim() ? label : driver.kind;
  };
  let currentLabel = figureLabel(options);
  const focusable = mountOptions.focusable !== false;
  const summaryText = driver.summary(state);
  // Only hydrate() supplies a candidate. Ordinary mounts keep their detached first-frame rollback.
  type Frame = Skeleton & { settle?(ready: boolean): void };
  const makeFrame = (mountOptions as { claimSsr?: (label: string, text: string, state: State) => Frame | undefined }).claimSsr;
  let { figure, summary, stage, svg, live, settle }: Frame =
    makeFrame?.(currentLabel, summaryText, state) ?? createSkeleton(doc, currentLabel, summaryText, focusable);
  const readSize = (): void => {
    // Both fixed dimensions bypass DOM sizing. Responsive first paint still samples in this read phase.
    const w = !fixedSize() && figure.parentNode ? stage.clientWidth : 0;
    const h = w && stage.clientHeight;
    width = fixedWidth ?? (h ? w : element.clientWidth);
    height = fixedHeight ?? (h || element.clientHeight);
    inner.measure?.();
  };
  // The prepared revision already has a summary. An accepted update can invalidate it even if it reuses state.
  let initialSummaryCurrent = true;

  const fixedSize = () => fixedWidth != null && fixedHeight != null;
  let stopSize: (() => void) | undefined;
  const resized = (): void => {
    invalidate(DIRTY_SIZE);
    emit("resize", null);
  };
  const onSize = (rect?: DOMRectReadOnly): void => {
    // Ignore the initial delivery when the first paint already has the measured box.
    if (rect) {
      const w = width,
        h = height;
      readSize();
      if (width === w && height === h) return;
    }
    observedSize = !!rect;
    resized();
  };
  const observeSize = (): void => {
    if (!fixedSize()) stopSize ??= services.observeSize(element, onSize, stage);
    else if (stopSize) {
      stopSize();
      stopSize = undefined;
    }
  };

  const getOverlay = (): SVGGElement => {
    overlayEl ??= svgNode(doc, "g", { class: "axylo-overlay", "pointer-events": "none" });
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
    const { x, y, width, height, r = 5 } = fc ?? {};
    const box = width != null && height != null;
    inner.paintHover?.(inner, focusRingEl, hoverIndex, !outline && !box, r);
    const overlay = (inner.guides ?? getOverlay)();
    if (focusRingEl.parentNode !== overlay) overlay.append(focusRingEl);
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
  ready.catch(noop);

  const detached = () => {
    if (connectedAtMount && !element.isConnected) {
      chart.destroy();
      return true;
    }
    return false;
  };
  const rollback = () => {
    try {
      chart.destroy();
    } catch {
      // Preserve the original registration or paint error.
    }
  };

  const job: FrameJob = {
    read() {
      // A table-only refresh draws nothing from geometry or theme, so it skips the reads.
      if (destroyed || (painted && dirty === DIRTY_TABLE)) return;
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
      if (!painted && detached()) return;
      const mask = dirty;
      dirty = 0;
      // A shell-only table refresh (from fast patches) leaves the chart's own paint untouched.
      if (!painted || mask !== DIRTY_TABLE) {
        // Hit-testing depends on layout as well as state, so any geometry-bearing render stales the index.
        if (mask & ~DIRTY_FOCUS) lookup = null;
        if (!(painted && preservesOverlay) && overlayEl?.parentNode === svg) overlayEl.remove();
        reported = undefined;
        if (__DEV__) drawing = true;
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
          if (__DEV__) drawing = false;
        } finally {
          shown = reported;
          reported = null;
        }
        if (destroyed) return;
        syncFocusRing();
        if (
          overlayEl &&
          overlayEl !== svg.lastElementChild &&
          overlayEl.nextElementSibling !== (foregrounds.get(svg) ?? overlayEl)
        )
          svg.append(overlayEl);
        // SSR stays live until the replacement figure has rendered.
        if (!painted) {
          if (detached()) return;
          for (const child of ssrChildren()) if (child !== figure) child.remove();
          if (!figure.parentNode) element.append(figure);
        }
        emit("render", null);
        if (destroyed) return;
      }
      if (mask & DIRTY_DATA) {
        const nextLabel = figureLabel(options);
        if (nextLabel !== currentLabel) figure.setAttribute("aria-label", currentLabel = nextLabel);
        if (painted || !initialSummaryCurrent) setSummary();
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
        settle?.(true);
        settle = undefined;
        painted = true;
        resolveReady();
      }
      // A declined delta falls back to its options. Replay pauses until that revision paints.
      while (queued.length) {
        if (queued.shift()!()) break;
      }
    },
    // A first frame that fails settles ready and removes the partial mount; later failures keep the last paint.
    fail(error) {
      // Spec 3.5 AX199: prepare can accept what the draw cannot read (a null label), and the sink is the channel
      // an application listens on, so a draw that threw is named there. Development builds only, as for prepare
      // (shell/dom.ts); what happens to the frame is the same in both builds.
      if (__DEV__ && drawing) {
        drawing = false;
        try {
          sink.report({ code: "AX199", severity: "error", message: `${error}` });
        } catch (inner) {
          // A sink that throws takes over the failure, as it does for the first-frame hint.
          error = inner;
        }
      }
      if (painted) return false;
      painted = true;
      rejectReady(error);
      rollback();
      // The rejected ready carries the error, so the hub must not report it globally as well.
      return true;
    },
  };
  // Format only the requested page. Drivers built on pageOf clamp it themselves; one that returns the page
  // unclamped is fetched once more at the clamped page.
  const tablePage = (page: number) => driver.table(state, page, TABLE_PAGE_SIZE);
  const showTable = (page = 0): void => {
    if (destroyed) return;
    const rows = tablePage(page);
    const at = clampPage(page, rows.total, TABLE_PAGE_SIZE);
    table = openTable(
      stage,
      `${driver.kind} data`,
      at === rows.page ? rows : tablePage(at),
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
  const setSummary = () => setText(summary, driver.summary(state));
  // Streams update the summary at most once a second, with a trailing update so the last frame is described.
  const throttleSummary = (): void => {
    if (summaryTimer) return;
    const wait = Math.max(0, summaryAt + SUMMARY_INTERVAL - Date.now());
    summaryTimer = setTimeout(() => {
      summaryTimer = 0;
      summaryAt = Date.now();
      if (!destroyed) setSummary();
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
    const prepared = __DEV__ ? prepareNamed(driver, next, sink, state) : driver.prepare(next, sink, state);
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
    const reading = readPoint(index);
    live.textContent = reading?.text ?? "";
    emit("focus", reading);
    invalidate(DIRTY_FOCUS);
    return reading;
  };
  // Typed as the keyboard fields an event may carry, so the chord is read off the event with no second binding.
  function handleEvent(
    event: Event & Partial<Pick<KeyboardEvent, "key" | "altKey" | "ctrlKey" | "metaKey" | "shiftKey">>,
  ): void {
    const key = event.key as NavigationKey;
    // Only keyboard input names a key: a pointerdown has none and a DOM adapter may send an empty one.
    if (!key) return svg.focus();
    // Alt+Left is the browser's Back and Ctrl/Cmd+Home/End scroll the page: a chord is never chart navigation.
    if (!navigationKey.test(key) || event.altKey || event.ctrlKey || event.metaKey) return;
    // Past the guard above only ArrowLeft and ArrowRight end in "t".
    if (event.shiftKey && /t$/.test(key)) return;
    event.preventDefault();
    const result = driver.navigate(state, cursor, key);
    const entry = typeof result === "number" ? undefined : result;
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
          ? readPoint(index)
          : null;
    if (select && (reading || entry)) emit("select", reading);
  }
  // Some DOM adapters invoke listeners directly. Both registrations can still share one callable object.
  handleEvent.handleEvent = handleEvent;

  const on = (event: ShellEvent | undefined, listener: (detail: unknown) => void) => {
    if (destroyed) return noop;
    let set = listeners.get(event);
    if (!set) listeners.set(event, (set = new Set()));
    set.add(listener);
    return () => {
      set.delete(listener);
    };
  };

  const readPoint = (index: number) => destroyed ? null : driver.readPoint(state, index);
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
        resized();
      }
    },
    destroy() {
      if (destroyed) return;
      destroyed = true;
      services.cancel(job);
      if (summaryTimer) clearTimeout(summaryTimer);
      queued.length = 0;
      table?.close();
      table = null;
      overlayEl = focusRingEl = null;
      let failure: unknown = null;
      const finish = (callback: (detail: null) => void): void => {
        try {
          callback(null);
        } catch (error) {
          failure ??= error;
        }
      };
      while (cleanups.length) finish(cleanups.pop()!);
      if (settle) settle(false);
      else figure.remove();
      settle = undefined;
      const ended = listeners.get(undefined);
      listeners.clear();
      // A tombstone, not a delete: sync and export tell a destroyed handle from one that was never mounted.
      internals.set(chart, null);
      if (owners.length > 1) owners.splice(owners.indexOf(inner), 1);
      else internals.delete(element);
      inner.guides = inner.paintHover = inner.filterFocus = undefined;
      if (ended) [...ended].forEach(finish);
      host.element = host.svg = host.figure = upstream = undefined as never;
      // The service hub owns the document and its other mounts.
      state =
        options =
        element =
        services =
        owners =
        theme =
        lookup =
        inner =
        figure =
        summary =
        stage =
        svg =
        live =
        doc =
        tokens =
          undefined as never;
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
    openTable: showTable,
    closeTable() {
      table?.close(svg);
      table = null;
    },
    readout: () =>
      destroyed
        ? lastReading
        : (lastReading = focusIndex < 0 ? null : readPoint(focusIndex)),
    diagnostics: () => log?.slice() ?? [],
    on,
  };

  const geometry = (): ChartGeometry | null =>
    destroyed ? null : (driver.geometry?.(state) ?? null);
  const viewFast = (domain: readonly [number, number]): boolean => {
    if (destroyed || !painted || !driver.viewFast?.(state, domain, svg)) return false;
    lookup = null;
    syncFocusRing();
    setSummary();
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
      else if (!painted || dirty & DIRTY_DATA || queued.length) queued.push(() => !patch(delta) && adopt(next()));
      else if (!patch(delta)) adopt(next());
    },
  };
  let inner: MountRecord = {
    kind: driver.kind,
    element,
    svg,
    host: host as ShellHost<unknown, unknown, unknown>,
    state: () => state,
    point: (index = focusIndex) => {
      if (!destroyed) moveFocus(index);
    },
    hover(index, detail = null, coords) {
      if (destroyed) return;
      hoverIndex = index;
      if (index >= 0) cursor = index;
      syncFocusRing(coords);
      emit("hover", detail);
    },
    driver: driver as TableDriver<unknown, unknown, unknown, unknown>,
    readPoint,
    onDestroy: (listener) => on(undefined, listener),
  };
  internals.set(chart, inner);
  let owners = (internals.get(element) as MountRecord[] | undefined) ?? [];
  owners.push(inner);
  internals.set(element, owners);

  try {
    // Registration is inside the rollback so a throwing observer strands nothing registered before it.
    cleanups.push(() => {
      driver.dispose?.(svg, state);
      stopSize?.();
      stopSize = undefined;
      if (focusable) for (const type of FOCUS_INPUT) svg.removeEventListener(type, handleEvent);
    });
    if (focusable) for (const type of FOCUS_INPUT) svg.addEventListener(type, handleEvent);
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
    if (!destroyed && !figure.parentNode && connectedAtMount && !fixedSize()) {
      let visible = 0;
      for (const child of figure.children) if (!(child as HTMLElement).hidden) visible++;
      if (visible > SKELETON_CHILDREN && !ssrChildren().length) element.append(figure);
    }
  } catch (error) {
    rollback();
    throw error;
  }
  invalidate(DIRTY_ALL);
  return chart;
}
