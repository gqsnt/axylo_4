// vNext module and public contracts for axylo/shell (v2 additive). Types only: this file emits no runtime code,
// so a bare import of it costs 0 bytes. Re-frozen once S0 closes unless explicitly amended.

/**
 * The registered codes of spec section 3.5, core and chart-specific alike. A closed literal union, so an
 * unregistered code is a compile error rather than a silent new diagnostic.
 */
export type DiagnosticCode =
  | 'AX100' | 'AX101' | 'AX102' | 'AX103' | 'AX104' | 'AX105' | 'AX106' | 'AX107' | 'AX108' | 'AX109'
  | 'AX110' | 'AX111' | 'AX112' | 'AX120' | 'AX121' | 'AX130' | 'AX131' | 'AX132' | 'AX133' | 'AX134'
  | 'AX140' | 'AX141' | 'AX142' | 'AX143' | 'AX150' | 'AX151' | 'AX152' | 'AX160' | 'AX170' | 'AX171'
  | 'AX172' | 'AX173' | 'AX174' | 'AX175' | 'AX176' | 'AX180' | 'AX181' | 'AX182' | 'AX183' | 'AX184'
  | 'AX185' | 'AX186' | 'AX187' | 'AX188' | 'AX189' | 'AX190' | 'AX191' | 'AX192' | 'AX199';
/** The same three levels as the diagnostics registry and the legacy public `level`. */
export type DiagnosticSeverity = 'error' | 'warning' | 'hint';

/**
 * Production carries only the code-first fields (code, severity, field, index, count) and omits every
 * remediation field. `message` exists only in development builds: code that builds it belongs inside an
 * `if (__DEV__)` branch so the production bundle drops both the text and its construction.
 */
export interface Diagnostic {
  readonly code: DiagnosticCode;
  readonly severity: DiagnosticSeverity;
  readonly field?: string;
  readonly index?: number;
  readonly count?: number;
  readonly message?: string;
}

export interface DiagnosticSink {
  report(diagnostic: Diagnostic): void;
}

/** A live snapshot of the CSS custom-property tokens read from a theme root, cached per root. */
export interface ThemeTokens {
  readonly values: Readonly<Record<string, string>>;
  readonly forcedColors: boolean;
}

/** The element whose computed custom properties define the theme (the document root by default). */
export interface ThemeRoot {
  readonly element: Element;
  read(): ThemeTokens;
  /** Drops the cached snapshot so the next `read()` sees changed tokens. */
  invalidate(): void;
}

/** What a feature's setup may return: nothing, a cleanup, or a capability with its own cleanup. */
export type Cleanup = () => void;
export interface Installed<Cap> {
  readonly capability: Cap;
  /** The plugin owns this teardown; the shell calls it exactly once on destroy. */
  readonly cleanup?: Cleanup;
}
export type SetupResult<Cap> = [Cap] extends [void] ? void | Cleanup : Installed<Cap>;

export type FeatureId =
  | 'tooltip' | 'crosshair' | 'zoom' | 'brush' | 'legend' | 'title' | 'annotations'
  | 'stream' | 'time' | 'rows' | 'styles' | (string & {});

/**
 * An opt-in feature. Plugins are passed per mount; there is no global registry. `Host` is structural: a
 * plugin names only the host fields it needs, and mount rejects it when the chart's host lacks them.
 * `setup` is a function-valued property, not a method, so its host parameter is checked strictly.
 *
 * Capabilities are installed directly on the chart handle under the plugin id. Policy: ids are unique per
 * mount and never one of the base handle's keys. Mount rejects both at compile time for fixed tuples of
 * literal ids; for lists whose ids are not known statically, M1 validates the same rule at runtime over the
 * whole list before any setup runs, and on a collision rejects the entire mount (reported through the sink,
 * no plugin installed). Refusing only one plugin would break the capabilities the return type promises.
 */
export interface FeaturePlugin<Host, Cap = void, Id extends string = FeatureId> {
  readonly id: Id;
  readonly setup: (host: Host) => SetupResult<Cap>;
}

/** Any plugin installable on `Host`, whatever its capability. */
export interface AnyFeature<Host> {
  readonly id: string;
  readonly setup: (host: Host) => void | Cleanup | Installed<unknown>;
}

type IsUnion<T, U = T> = T extends unknown ? ([U] extends [T] ? false : true) : never;
/** True only for one exact string literal: not `string`, not a union, not a template pattern. */
type IsExactId<I> = [I] extends [string] ? ({} extends Record<I, 1> ? false : true extends IsUnion<I> ? false : true) : false;

type CapOf<P> = P extends { readonly id: infer I; readonly setup: (host: never) => infer R }
  ? [R] extends [Installed<infer C>] ? (IsExactId<I> extends true ? { readonly [K in I & string]: C } : {}) : {}
  : {};
/** Only a fixed tuple's required elements are guaranteed; optional or rest elements stop the walk. */
type Walk<F> = F extends readonly [] ? {} : F extends readonly [infer H, ...infer R] ? CapOf<H> & Walk<R> : {};
/**
 * The capabilities the installed plugins are guaranteed to provide. Distributes over union branches, so a
 * union of lists yields a union of capability sets: only members common to every branch are usable.
 */
export type CapabilitiesOf<Features> = Features extends unknown ? Walk<Features> : never;

type IdsOf<F> = F extends readonly [infer H, ...infer R] ? [H extends { readonly id: infer I } ? I : never, ...IdsOf<R>] : [];
type FirstDuplicate<Ids, Seen = never> = Ids extends readonly [infer H, ...infer R]
  ? IsExactId<H> extends true ? ([H] extends [Seen] ? H : FirstDuplicate<R, Seen | H>) : FirstDuplicate<R, Seen>
  : never;
type BaseCollision<Ids> = Ids extends readonly [infer H, ...infer R] ? (H extends keyof ShellChartBase<unknown, unknown> ? H : BaseCollision<R>) : never;
/** `unknown` when the literal ids are unique and clear of the base handle; otherwise an explanatory brand. */
export type FeatureIdCheck<Features> = [FirstDuplicate<IdsOf<Features>>] extends [never]
  ? [BaseCollision<IdsOf<Features>>] extends [never] ? unknown : { readonly 'feature id collides with the chart handle': BaseCollision<IdsOf<Features>> }
  : { readonly 'duplicate feature id': FirstDuplicate<IdsOf<Features>> };

/** Frame-1 keyboard reading of one point: exact, built eagerly with the summary. */
export interface KeyboardReading<Point> {
  readonly index: number;
  readonly point: Point;
  readonly text: string;
}

/** One page of the on-demand HTML table. */
export interface TablePage {
  readonly columns: readonly string[];
  readonly rows: readonly (readonly string[])[];
  readonly page: number;
  readonly pageSize: number;
  readonly total: number;
}

export type LookupMode = 'x' | 'nearest';

export interface LookupHit {
  readonly index: number;
  readonly distance: number;
}

/** Built lazily on the first pointer or key intent; never during render or streaming. */
export interface LookupIndex {
  hit(x: number, y: number, mode?: LookupMode): LookupHit | null;
}

/** Finite plot box in SVG user coordinates. */
export interface PlotRect {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
}

/** Driver-reported plot geometry for universal zoom, brush, crosshair and annotations. */
export interface ChartGeometry {
  readonly plot: PlotRect;
  readonly xDomain?: readonly [number, number];
  readonly yDomain?: readonly [number, number];
  readonly projectX?: (value: number) => number;
  readonly invertX?: (px: number) => number;
  readonly projectY?: (value: number) => number;
  readonly invertY?: (px: number) => number;
}

/** Visual coordinates for the shell-owned keyboard focus ring in `.axylo-overlay`. */
export interface FocusCoords {
  readonly x: number;
  readonly y: number;
  readonly width?: number;
  readonly height?: number;
  readonly r?: number;
}

/** Domain value or feature identifier used to coordinate heterogeneous charts in `axylo/sync`. */
export type SyncKey = number | string;

export type NavigationKey = 'ArrowLeft' | 'ArrowRight' | 'ArrowUp' | 'ArrowDown' | 'Home' | 'End' | 'PageUp' | 'PageDown' | 'Enter' | ' ' | 'Escape';

/**
 * A bare number moves focus. The object form lets hierarchy drivers also select, change root
 * (drill in on Enter/Space, out on Escape) and mark state dirty for re-render.
 */
export type NavigationResult =
  | number
  | { readonly focus: number; readonly select?: boolean; readonly rootChanged?: boolean; readonly dirtyMask?: number };

export interface RenderEnv {
  readonly width: number;
  readonly height: number;
  readonly theme: ThemeTokens;
  readonly locale: string;
  /** Device pixel ratio of the chart's window (defaults to 1 when omitted by custom callers). */
  readonly dpr?: number;
  /** Optional plot inset reserved by chrome plugins. */
  readonly inset?: { readonly top: number; readonly right: number; readonly bottom: number; readonly left: number };
}

/**
 * The outcome of a pure prepare: either a state the shell may adopt, or a rejection that leaves the current
 * state untouched (strict rollback). The shell adopts a state only after prepare returned it.
 */
export type Prepared<State> =
  | { readonly ok: true; readonly state: State; readonly dirty: number }
  | { readonly ok: false };

/** Chart-specific, pure where marked; the shell owns DOM, events and lifecycle. */
export interface ChartDriver<Options, State, Point, Delta = never> {
  readonly kind: string;
  /** Pure and Node-safe; `previous` is never mutated, so dropping the result is a full rollback. */
  readonly prepare: (options: Options, sink: DiagnosticSink, previous?: State) => Prepared<State>;
  /** Re-renders only what `dirtyMask` marks; labels are single-element, single-line. */
  readonly measureAndRender: (state: State, env: RenderEnv, svgRoot: SVGSVGElement, dirtyMask: number) => void;
  readonly summary: (state: State) => string;
  readonly readPoint: (state: State, index: number) => KeyboardReading<Point> | null;
  readonly navigate: (state: State, currentIndex: number, key: NavigationKey) => NavigationResult;
  readonly table: (state: State, page: number, pageSize: number) => TablePage;
  /**
   * Called by the shell only on the first pointer or key intent, never from render, prepare or streaming,
   * so charts that are never pointed at never pay for the index.
   */
  readonly createLookup?: (state: State) => LookupIndex;
  /**
   * Fixed-domain streaming fast commit. Returning false declines: the driver has then changed neither
   * `state` nor the DOM under `svgRoot`, and the shell falls back to a full prepare and render.
   */
  readonly patchFast?: (state: State, delta: Delta, svgRoot: SVGSVGElement) => boolean;
  /** Preferred pointer hit-test mode ('x' for aligned cartesian charts, 'nearest' for scatter/bubble). */
  readonly defaultLookupMode?: LookupMode;
  /** Current plot rectangle and scale projectors/inverters from the last committed render. */
  readonly geometry?: (state: State) => ChartGeometry | null;
  /**
   * Fast x-domain view update (zoom/pan/brush) bypassing a full prepare. Returning false declines
   * cleanly without mutating state or DOM so the caller falls back to `chart.update(...)`.
   */
  readonly viewFast?: (state: State, domain: readonly [number, number], svgRoot: SVGSVGElement) => boolean;
  /** Coordinates of the focused reading index for the shell-owned keyboard focus ring. */
  readonly focusCoords?: (state: State, index: number) => FocusCoords | null;
  /** Domain or feature key of `index` for keyed cross-chart sync (`axylo/sync` v2). */
  readonly keyOf?: (state: State, index: number) => SyncKey | null;
  /** Resolves a domain or feature key to this chart's reading index, or -1 if absent. */
  readonly resolveKey?: (state: State, key: SyncKey, seriesIndex?: number) => number;
}

export type ShellEvent = 'focus' | 'select' | 'diagnostic' | 'resize' | 'render' | 'view' | 'hover';

export interface ShellChartBase<Options, Point> {
  readonly ready: Promise<void>;
  /** Takes the full driver options; a rejected prepare keeps the previous chart (strict rollback). */
  readonly update: (options: Options) => void;
  resize(width?: number, height?: number): void;
  destroy(): void;
  focus(index?: number): void;
  openTable(page?: number): void;
  closeTable(): void;
  readonly readout: () => KeyboardReading<Point> | null;
  diagnostics(): readonly Diagnostic[];
  on(event: ShellEvent, listener: (detail: unknown) => void): () => void;
}

export type ShellChart<Options, Point, Caps = {}> = ShellChartBase<Options, Point> & Caps;

/** What a feature plugin sees of the chart it is installed on. */
export interface ShellHost<Options = unknown, Point = unknown, Delta = never> {
  readonly chart: ShellChartBase<Options, Point>;
  /**
   * Stream path: tries the driver's patchFast with `delta`; on decline the shell calls `next()` and runs a
   * normal prepare and render with those full options. Lazy so the fast path never builds them.
   */
  readonly submit: (delta: Delta, next: () => Options) => void;
  /** The options last accepted by prepare. */
  readonly options: () => Options;
  readonly element: HTMLElement;
  readonly sink: DiagnosticSink;
  /** The chart's stage `<svg>` element (populated by the shell runtime). */
  readonly svg?: SVGSVGElement;
  /** The chart's outer `<figure>` element (populated by the shell runtime). */
  readonly figure?: HTMLElement;
  /** Lazily creates and returns `<g class="axylo-overlay">`, preserved on top across all driver redraws. */
  readonly overlay?: () => SVGGElement;
  /** Lazy hit-test index built on first intent and invalidated after geometry/state changes. */
  readonly lookup?: () => LookupIndex | null;
  /** Preferred hit-test mode reported by the driver. */
  readonly defaultLookupMode?: LookupMode;
  /** Current plot box and scale transforms reported by the driver after render. */
  readonly geometry?: () => ChartGeometry | null;
  /** Attempts a fast x-domain view update without a full prepare; returns false if unsupported or declined. */
  readonly viewFast?: (domain: readonly [number, number]) => boolean;
  /** Emits a shell-level interactive event (`view` or `hover`) to listeners on `chart.on(...)`. */
  readonly emit?: (event: 'view' | 'hover', detail: unknown) => void;
}

/**
 * Mount options. Without `Features` (or with a list that may be absent) the handle carries no capabilities;
 * only a list that is certainly present promises `CapabilitiesOf<Features>`.
 */
export interface MountOptions<Options, Features extends readonly unknown[] | undefined = undefined> {
  readonly options: Options;
  readonly features?: Features;
  readonly sink?: DiagnosticSink;
  readonly theme?: ThemeRoot;
  /** Fixed CSS pixel dimensions; skips ResizeObserver registration when supplied. */
  readonly size?: { readonly width: number; readonly height: number };
  /** Set false for non-interactive compact/sparkline mounts that should not add tab stops. */
  readonly focusable?: boolean;
}
