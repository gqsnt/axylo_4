// M0: axylo/shell imports in Node without a DOM, and its contracts type drivers and feature composition.
import { describe, expect, it } from 'vitest';
import { build } from 'esbuild';
import path from 'node:path';
import type {
  CapabilitiesOf, ChartDriver, Diagnostic, FeaturePlugin, Installed, KeyboardReading, Prepared, ShellChart, ShellHost, TablePage,
} from '../src/shell/index';

const entry = path.resolve(import.meta.dirname, '../src/shell/index.ts');

describe('axylo/shell', () => {
  it('imports in Node with no DOM globals', async () => {
    expect(typeof (globalThis as { document?: unknown }).document).toBe('undefined');
    const shell = await import('../src/shell/index');
    expect(shell.SHELL_VERSION).toBe(0);
    expect(typeof shell.mount).toBe('function');
  });

  it('mount is implemented in M1 and rejects options the driver refuses', async () => {
    const { mount } = await import('../src/shell/index');
    const driver = { prepare: () => ({ ok: false }) } as unknown as ChartDriver<unknown, unknown, unknown>;
    const call = () => mount(undefined as unknown as HTMLElement, driver, { options: {} });
    expect(call).toThrow(/options rejected/);
  });

  // A bare import keeps only side effects; package side-effect annotations are ignored so the source's own
  // purity is what is measured.
  it.each([['production', 'false'], ['development', 'true']])('a bare import bundles to 0 bytes (%s)', async (_name, dev) => {
    const r = await build({
      stdin: { contents: `import ${JSON.stringify(entry)};`, resolveDir: path.dirname(entry), loader: 'ts' },
      bundle: true, format: 'esm', write: false, minify: dev === 'false', treeShaking: true, ignoreAnnotations: true,
      define: { __DEV__: dev, __BENCH__: 'false' }, logLevel: 'silent',
    });
    expect(r.outputFiles[0]!.contents.byteLength).toBe(0);
  });
});

// Compile-time checks: these run through `tsc` (npm run typecheck covers test/).
interface Opts { values: Float64Array }
interface State { values: Float64Array; dirty: number }
type Point = { x: number; y: number };

const driver: ChartDriver<Opts, State, Point, Float64Array> = {
  kind: 'line',
  prepare(options, sink, previous): Prepared<State> {
    if (options.values.length === 0) { sink.report({ code: 'AX101', severity: 'error', field: 'values' }); return { ok: false }; }
    void previous;
    return { ok: true, state: { values: options.values, dirty: 0 }, dirty: 1 };
  },
  measureAndRender() {},
  summary: s => `${s.values.length} points`,
  readPoint: (s, index): KeyboardReading<Point> | null => index < s.values.length ? { index, point: { x: index, y: s.values[index]! }, text: '' } : null,
  navigate: (s, i, key) => key === 'End' ? s.values.length - 1 : i,
  table: (_s, page, pageSize): TablePage => ({ columns: [], rows: [], page, pageSize, total: 0 }),
  patchFast: () => true,
};
void driver;

// @ts-expect-error a driver must implement summary and the keyboard/table members
const incomplete: ChartDriver<Opts, State, Point> = { kind: 'x', prepare: () => ({ ok: false }), measureAndRender() {} };
void incomplete;

// @ts-expect-error codes are AX-prefixed
const badCode: Diagnostic = { code: 'E1', severity: 'error' };
void badCode;

type Host = ShellHost<Opts, Point>;
interface Tooltip { show(index: number): void }
interface Zoom { reset(): void }
const tooltip: FeaturePlugin<Host, Tooltip, 'tooltip'> = {
  id: 'tooltip',
  setup: (): Installed<Tooltip> => ({ capability: { show() {} }, cleanup: () => {} }),
};
const zoom: FeaturePlugin<Host, Zoom, 'zoom'> = { id: 'zoom', setup: () => ({ capability: { reset() {} } }) };
const styles: FeaturePlugin<Host, void, 'styles'> = { id: 'styles', setup: () => () => {} };

type Caps = CapabilitiesOf<[typeof tooltip, typeof zoom, typeof styles]>;
// Never called: the body exists only for the type checker.
export function typeOnly(chart: ShellChart<Opts, Point, Caps>, plain: ShellChart<Opts, Point, CapabilitiesOf<[typeof tooltip]>>): void {
  chart.tooltip.show(1);
  chart.zoom.reset();
  // @ts-expect-error a void plugin adds no capability
  void chart.styles;
  // @ts-expect-error zoom was not installed
  plain.zoom.reset();
}

// @ts-expect-error a capability plugin must return its capability, not only a cleanup
const noCap: FeaturePlugin<Host, Zoom, 'zoom'> = { id: 'zoom', setup: () => () => {} };
void noCap;

// Actual mount calls. Never executed: `mount` is a stub until M1; tsc checks inference and rejections.
import { mount } from '../src/shell/index';
import type { DiagnosticCode, MountOptions, NavigationKey, NavigationResult, ShellChartBase } from '../src/shell/index';
declare const el: HTMLElement;
function plugin<Host, Cap, const Id extends string>(id: Id, capability: Cap): FeaturePlugin<Host, Cap, Id> {
  return { id, setup: () => ({ capability }) as Installed<Cap> as never };
}
interface OtherOpts { label: string }
const anyChart: FeaturePlugin<{ readonly element: HTMLElement }, Zoom, 'zoom'> = { id: 'zoom', setup: () => ({ capability: { reset() {} } }) };
const needsOther = plugin<ShellHost<OtherOpts, Point>, Tooltip, 'tooltip'>('tooltip', { show() {} });
const needsOtherPoint = plugin<ShellHost<Opts, { name: string }>, Tooltip, 'tooltip'>('tooltip', { show() {} });
const needsSvg = plugin<Host & { readonly svg: SVGSVGElement }, Tooltip, 'tooltip'>('tooltip', { show() {} });
const opts: Opts = { values: new Float64Array(1) };

export function mountTypes(): void {
  // Driver types drive the handle; no features means no capabilities.
  const bare = mount(el, driver, { options: opts });
  const sameBase: ShellChartBase<Opts, Point> = bare;
  void sameBase;
  // @ts-expect-error no capability without features
  void bare.tooltip;
  // @ts-expect-error update takes the driver's full options
  bare.update({});
  // @ts-expect-error update rejects foreign options
  bare.update({ label: 'x' });
  // @ts-expect-error mount requires the driver's required options
  mount(el, driver, { options: {} });
  // @ts-expect-error mount options cannot widen the driver's options
  mount(el, driver, { options: { values: new Float64Array(1), extra: 1 } as Opts | OtherOpts });
  const p = bare.readout()?.point;
  const point: Point | undefined = p;
  void point;

  // Fixed tuple of literal ids: exactly those capabilities.
  const full = mount(el, driver, { options: opts, features: [tooltip, zoom, styles] });
  full.tooltip.show(0);
  full.zoom.reset();
  // @ts-expect-error a void plugin adds nothing
  void full.styles;
  // @ts-expect-error not installed
  void full.rows;
  const structural = mount(el, driver, { options: opts, features: [anyChart] });
  structural.zoom.reset();

  // Incompatible plugins fail.
  // @ts-expect-error plugin wants other chart options
  mount(el, driver, { options: opts, features: [needsOther] });
  // @ts-expect-error plugin wants other points
  mount(el, driver, { options: opts, features: [needsOtherPoint] });
  // @ts-expect-error plugin needs a host field the shell does not provide
  mount(el, driver, { options: opts, features: [needsSvg] });

  // Widened, optional, rest and union lists promise nothing they cannot guarantee.
  const widened: readonly FeaturePlugin<Host, Tooltip, 'tooltip'>[] = [tooltip];
  const wide = mount(el, driver, { options: opts, features: widened });
  // @ts-expect-error widened list: no guarantee
  wide.tooltip.show(0);
  const optional: readonly [typeof zoom, (typeof tooltip)?] = [zoom];
  // @ts-expect-error an optional element may be undefined, which is not a plugin, so the list is refused
  mount(el, driver, { options: opts, features: optional });
  const rest: readonly [typeof zoom, ...(typeof tooltip)[]] = [zoom];
  const restChart = mount(el, driver, { options: opts, features: rest });
  // @ts-expect-error rest element: no guarantee
  restChart.tooltip.show(0);
  const either = Math.random() > 0.5 ? ([tooltip, zoom] as const) : ([zoom] as const);
  const branch = mount(el, driver, { options: opts, features: either });
  branch.zoom.reset();
  // @ts-expect-error only one branch installs tooltip
  branch.tooltip.show(0);
  const wideId: FeaturePlugin<Host, Tooltip, string> = tooltip;
  const wideIdChart = mount(el, driver, { options: opts, features: [wideId] });
  // @ts-expect-error a non-literal id cannot name a capability
  wideIdChart.tooltip.show(0);

  // Explicit generics cannot conjure capabilities.
  // An explicit list with omitted features falls to the base overload: nothing is promised.
  const explicitAbsent = mount<Opts, State, Point, Float64Array, readonly [typeof tooltip]>(el, driver, { options: opts });
  // @ts-expect-error omitted features with an explicit feature list
  explicitAbsent.tooltip.show(0);
  const explicitWide = mount<Opts, State, Point, Float64Array, readonly FeaturePlugin<Host, Tooltip, 'tooltip'>[]>(el, driver, { options: opts, features: widened });
  // @ts-expect-error explicit widened generic: no guarantee
  explicitWide.tooltip.show(0);
  // @ts-expect-error explicit options generic must match the driver
  mount<OtherOpts, State, Point, Float64Array>(el, driver, { options: { label: 'x' } });

  // Id collisions are compile errors for literal ids.
  // @ts-expect-error duplicate id
  mount(el, driver, { options: opts, features: [tooltip, tooltip] });
  const shadow = plugin<Host, Zoom, 'destroy'>('destroy', { reset() {} });
  // @ts-expect-error id collides with the base handle
  mount(el, driver, { options: opts, features: [shadow] });

  // MountOptions defaults to no features; the list is optional in every form.
  const plainOptions: MountOptions<Opts> = { options: opts };
  // @ts-expect-error the default admits no feature list
  const plainWithList: MountOptions<Opts> = { options: opts, features: [zoom] };
  void plainWithList;
  const withFeatures: MountOptions<Opts, readonly [typeof zoom]> = { options: opts, features: [zoom] };
  const annotated: MountOptions<Opts, readonly [typeof zoom]> = { options: opts };
  void mount(el, driver, plainOptions);
  // An annotated optional list may be absent: accepted, base handle only.
  const fromAnnotated = mount(el, driver, annotated);
  // @ts-expect-error the annotated list may be absent
  fromAnnotated.zoom.reset();
  const fromWith = mount(el, driver, withFeatures);
  // @ts-expect-error the declared type keeps features optional, so it may be absent
  fromWith.zoom.reset();
  // Inline tuple-or-undefined: accepted, base handle only.
  const maybe = mount(el, driver, { options: opts, features: Math.random() > 0.5 ? [zoom] : undefined });
  // @ts-expect-error the inline list may be undefined
  maybe.zoom.reset();
  const sure = mount(el, driver, { options: opts, features: [zoom] });
  sure.zoom.reset();

  // The fallback overload still validates ids and hosts.
  const maybeDuplicate = Math.random() > 0.5 ? ([tooltip, tooltip] as const) : undefined;
  // @ts-expect-error duplicate id in a list that may be undefined
  mount(el, driver, { options: opts, features: maybeDuplicate });
  const maybeShadow = Math.random() > 0.5 ? ([shadow] as const) : undefined;
  // @ts-expect-error base-handle collision in a list that may be undefined
  mount(el, driver, { options: opts, features: maybeShadow });
  const maybeOther = Math.random() > 0.5 ? ([needsOther] as const) : undefined;
  // @ts-expect-error incompatible host in a list that may be undefined
  mount(el, driver, { options: opts, features: maybeOther });
  const maybeSvg: MountOptions<Opts, readonly [typeof needsSvg]> = { options: opts };
  // @ts-expect-error a host field the shell does not provide, through an annotated optional list
  mount(el, driver, maybeSvg);
}

// Stream plugins submit the driver's own Delta; the next-options thunk feeds the full-prepare fallback.
interface Stream { push(values: Float64Array): void }
const stream: FeaturePlugin<ShellHost<Opts, Point, Float64Array>, Stream, 'stream'> = {
  id: 'stream',
  setup: host => ({ capability: { push: values => host.submit(values, () => ({ values })) } }),
};
// @ts-expect-error the fallback thunk must return the chart's full options
const badThunk: FeaturePlugin<ShellHost<Opts, Point, Float64Array>, Stream, 'stream'> = { id: 'stream', setup: host => ({ capability: { push: values => host.submit(values, () => ({ label: 'x' })) } }) };
void badThunk;
const textStream = plugin<ShellHost<Opts, Point, string>, Stream, 'stream'>('stream', { push() {} });
const staticDriver: ChartDriver<Opts, State, Point> = { ...driver, patchFast: undefined };
export function streamTypes(): void {
  mount(el, driver, { options: opts, features: [stream] }).stream.push(new Float64Array(1));
  // A plugin that never streams fits a streaming chart.
  mount(el, driver, { options: opts, features: [zoom] }).zoom.reset();
  // @ts-expect-error the stream plugin's Delta differs from the driver's
  mount(el, driver, { options: opts, features: [textStream] });
  // @ts-expect-error a driver without patchFast has Delta never: no stream plugin
  mount(el, staticDriver, { options: opts, features: [stream] });
  const maybeStream = Math.random() > 0.5 ? ([textStream] as const) : undefined;
  // @ts-expect-error the fallback overload checks Delta too
  mount(el, driver, { options: opts, features: maybeStream });
  // A structurally inferred driver without patchFast gives no Delta to infer; it must default to never.
  const { patchFast: _omitted, ...inferredStatic } = driver;
  void _omitted;
  // @ts-expect-error required list: an inferred driver without patchFast admits no stream plugin
  mount(el, inferredStatic, { options: opts, features: [stream] });
  const maybeFloatStream = Math.random() > 0.5 ? ([stream] as const) : undefined;
  // @ts-expect-error optional list: the fallback overload also defaults Delta to never
  mount(el, inferredStatic, { options: opts, features: maybeFloatStream });
  // Non-streaming plugins still fit the inferred static driver.
  mount(el, inferredStatic, { options: opts, features: [zoom] }).zoom.reset();
  // The compatible stream plugin still fits the original streaming driver, required and optional.
  mount(el, driver, { options: opts, features: [stream] }).stream.push(new Float64Array(1));
  mount(el, driver, { options: opts, features: maybeFloatStream }).update(opts);
}

// Hierarchy drivers select and change root through the object navigation result.
interface Node { readonly name: string; readonly children: readonly number[] }
interface TreeState { readonly nodes: readonly Node[]; root: number }
const hierarchyDriver: ChartDriver<{ nodes: readonly Node[] }, TreeState, Node> = {
  ...(driver as unknown as ChartDriver<{ nodes: readonly Node[] }, TreeState, Node>),
  kind: 'treemap',
  navigate: (s, i, key): NavigationResult => {
    if (key === 'Enter' || key === ' ') return s.nodes[i]!.children.length ? { focus: s.nodes[i]!.children[0]!, rootChanged: true, dirtyMask: 1 } : { focus: i, select: true };
    if (key === 'Escape') return { focus: s.root, rootChanged: true, dirtyMask: 1 };
    return i;
  },
};
void hierarchyDriver;
const keys: readonly NavigationKey[] = ['Enter', ' ', 'Escape', 'Home', 'End'];
void keys;
// @ts-expect-error Tab is the browser's, not the chart's
const tab: NavigationKey = 'Tab';
void tab;
// @ts-expect-error a navigation result needs a focus index
const noFocus: NavigationResult = { select: true };
void noFocus;

// Codes are the closed spec 3.5 registry: not merely AX-shaped.
const registered: readonly DiagnosticCode[] = ['AX100', 'AX112', 'AX160', 'AX176', 'AX180', 'AX189', 'AX192', 'AX199'];
void registered;
// @ts-expect-error not a three-digit registered code
const fractional: DiagnosticCode = 'AX1.5';
void fractional;
// @ts-expect-error unregistered code
const unregistered: DiagnosticCode = 'AX999';
void unregistered;
// @ts-expect-error reserved range, not in the registry
const reserved: DiagnosticCode = 'AX177';
void reserved;

// @ts-expect-error severities follow the registry: hint, not info
const info: Diagnostic = { code: 'AX101', severity: 'info' };
void info;
const hint: Diagnostic = { code: 'AX175', severity: 'hint' };
void hint;
