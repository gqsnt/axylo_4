import { clampPage } from "../shell/table.js";
import { mountOf, mountRuntime, svgNode } from "../shell/runtime.js";
import type {
  AnyFeature,
  ChartDriver,
  ChartGeometry,
  Diagnostic,
  DiagnosticSink,
  FocusCoords,
  MountOptions,
  NavigationKey,
  PlotRect,
  Prepared,
  ShellHost,
  SyncKey,
  TablePage,
} from "../shell/contracts.js";

/** Built-in drivers paint with CSS. Only a supplied ThemeRoot needs a snapshot. */
export function mountCssChart<O, S, P, D = never>(
  element: HTMLElement,
  driver: ChartDriver<O, S, P, D> & { readonly cssTheme?: true },
  options: MountOptions<
    NoInfer<O>,
    readonly AnyFeature<ShellHost<NoInfer<O>, NoInfer<P>, NoInfer<D>>>[] | undefined
  >,
) {
  return mountRuntime(element, driver, options, undefined);
}

export interface BasicOptions {
  readonly label?: string;
  readonly strict?: boolean;
}

export function report(sink: DiagnosticSink, diagnostic: Diagnostic, message: string): void {
  sink.report(__DEV__ ? { ...diagnostic, message } : diagnostic);
}

// Paints are CSS bindings, not resolved hexes: the public token wins, then the private default the stylesheet
// scopes under `.axylo` (light/dark via light-dark(), CanvasText under forced colours), then a hex so a chart
// mounted without the stylesheet still draws. Written out literally so the theming test can read each binding.
// Inline the first binding so a one-color sparkline does not retain the entire palette.
export const enum SeriesPaint {
  First = "var(--axylo-series-1, var(--axylo-default-series-1, #1f77b4))",
}
// The same eight paints spelled out; charts call `color()`, so only importers of this table pay for it.
export const SERIES_PAINT = [
  SeriesPaint.First,
  "var(--axylo-series-2, var(--axylo-default-series-2, #d62728))",
  "var(--axylo-series-3, var(--axylo-default-series-3, #2ca02c))",
  "var(--axylo-series-4, var(--axylo-default-series-4, #9467bd))",
  "var(--axylo-series-5, var(--axylo-default-series-5, #b65308))",
  "var(--axylo-series-6, var(--axylo-default-series-6, #087e8b))",
  "var(--axylo-series-7, var(--axylo-default-series-7, #a15186))",
  "var(--axylo-series-8, var(--axylo-default-series-8, #56602d))",
] as const;

// Packed hex keeps the eight fallbacks out of every chart bundle as one short string, as `legendColor` does.
export function color(index: number): string {
  const k = index % 8;
  return `var(--axylo-series-${k + 1}, var(--axylo-default-series-${k + 1}, #${"1f77b4d627282ca02c9467bdb65308087e8ba1518656602d".slice(k * 6, k * 6 + 6)}))`;
}

export const nameOf = (name: string | undefined, index: number): string =>
  name ?? `Series ${index + 1}`;

export function pageOf(
  columns: readonly string[],
  total: number,
  page: number,
  pageSize: number,
  row: (index: number) => readonly string[],
): TablePage {
  const size = Number.isFinite(pageSize) ? Math.max(1, Math.floor(pageSize)) : 1;
  const at = clampPage(page, total, size);
  const rows: (readonly string[])[] = [];
  for (let i = at * size; i < Math.min(total, (at + 1) * size); i++) rows.push(row(i));
  return { columns, rows, total, page: at, pageSize: size };
}

export function navigateIndex(count: number, current: number, key: NavigationKey): number {
  if (!count) return -1;
  if (key === "End") return count - 1;
  if (key === "Home" || current < 0) return 0;
  current = Math.min(current, count - 1);
  const step = Math.max(1, Math.floor(count / 10));
  switch (key) {
    case "ArrowLeft":
    case "ArrowUp":
      return Math.max(0, current - 1);
    case "ArrowRight":
    case "ArrowDown":
      return Math.min(count - 1, current + 1);
    case "PageUp":
      return Math.max(0, current - step);
    case "PageDown":
      return Math.min(count - 1, current + step);
    default:
      return Math.min(current, count - 1);
  }
}

export function svgChild(
  parent: Element,
  tag: string,
  attrs: Record<string, string | number>,
  text?: string,
): SVGElement {
  const node = svgNode(parent.ownerDocument, tag as keyof SVGElementTagNameMap, attrs);
  if (text !== undefined) node.textContent = text;
  parent.appendChild(node);
  return node;
}

export function clearSvg(node: Element): void {
  // One bulk detach instead of N removals; minimal fake DOMs without replaceChildren keep the old loop.
  if (typeof node.replaceChildren === "function") node.replaceChildren();
  else while (node.lastElementChild) node.lastElementChild.remove();
}

let keyMaps: WeakMap<object, Map<string, number>> | undefined;

/**
 * First-match index of string keys, built on the first string lookup and cached per `owner`. Pass the
 * prepared state (or another object replaced on every data change) so new data never reads an old index.
 * Non-string entries are skipped, so numeric keys keep their own resolution path.
 */
export function resolveKeyMap(
  owner: object,
  count: number,
  keyAt: (index: number) => string | null | undefined,
): Map<string, number> {
  const maps = (keyMaps ??= new WeakMap());
  let map = maps.get(owner);
  if (!map) {
    maps.set(owner, (map = new Map()));
    for (let i = 0; i < count; i++) {
      const key = keyAt(i);
      if (typeof key === "string" && !map.has(key)) map.set(key, i);
    }
  }
  return map;
}

/** First index of `key` among `owner`'s labels, or -1; numeric keys never match a label. */
export const indexKeys = (owner: object, labels: readonly (string | null | undefined)[], key: SyncKey): number =>
  typeof key === "string" ? (resolveKeyMap(owner, labels.length, (i) => labels[i]).get(key) ?? -1) : -1;

export const noHit = (): null => null;

export const inRange = (i: number, n: number): boolean => i >= 0 && i < n && (i | 0) === i;
export const clampIndex = (n: number, i?: number): number =>
  Math.min(n - 1, Math.max(0, typeof i === "number" && Number.isFinite(i) ? Math.floor(i) : 0));
export const round = (v: number): number => (Math.abs(v) < 1e14 ? Math.round(v * 100) / 100 : v);
export const boxPath = (x: number, y: number, w: number, h: number): string =>
  `M${x},${y}h${w}v${h}h${-w}Z`;
export const diskArcs = (r: number): string => {
  const a = `a${r},${r} 0 1 0 `,
    d = 2 * r;
  return `${a}${d},0${a}${-d},0Z`;
};
export const diskPath = (left: number, y: number, r: number): string =>
  `M${left},${y}${diskArcs(r)}`;
export const dotFocus = (x: number, y: number, r = 5): FocusCoords | null =>
  Number.isFinite(x + y) ? { x, y, r } : null;
export const rectFocus = (x: number, y: number, width: number, height: number): FocusCoords | null =>
  width > 0 && height > 0 && Number.isFinite(x + y + width + height) ? { x, y, width, height } : null;
export const plotOf = (s: { readonly plot: PlotRect | null }): ChartGeometry | null =>
  s.plot ? { plot: s.plot } : null;
export const wrapPrepared = <S>(state: S | null): Prepared<S> =>
  state ? { ok: true, dirty: 31, state } : { ok: false };
export const labelKeyOf = (labels: readonly string[], i: number): SyncKey | null =>
  inRange(i, labels.length) ? labels[i]! : null;
export const resolveLabel = (labels: readonly string[], key: SyncKey): number =>
  typeof key === "string" ? labels.indexOf(key) : -1;
export const beginSvg = (svg: SVGSVGElement, width: number, height: number): boolean => {
  clearSvg(svg);
  if (!(width > 0 && height > 0 && Number.isFinite(width + height))) return false;
  svg.setAttribute("viewBox", `0 0 ${width} ${height}`);
  return true;
};

export const luminance = (hex: string): number => {
  const rgb = parseInt(hex, 16);
  const linear = (n: number): number => {
    const v = (n & 255) / 255;
    return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * linear(rgb >> 16) + 0.7152 * linear(rgb >> 8) + 0.0722 * linear(rgb);
};

export type Domain = readonly [number, number];

export const validDomain = (d: Domain | undefined): d is Domain =>
  !!d && Number.isFinite(d[0]) && Number.isFinite(d[1]) && d[1] > d[0];

/**
 * Development builds only; every call sits behind `__DEV__`. A preset mount (icicle, dendrogram, pyramid, rose,
 * themeRiver) is a base driver plus options the caller never wrote, and `update` replaces the options whole: an
 * update that leaves them out redraws the base chart (an icicle becomes a tidy tree). Nothing in the picture
 * explains that, so the first such update says so through the chart's own diagnostics. An update that states the
 * option, whatever its value, is the caller's decision and is not reported.
 */
export function explainPreset<O>(
  chart: { readonly update: (options: O) => void } | undefined,
  name: string,
  preset: Readonly<Record<string, unknown>>,
): void {
  // A mount replaced by a test double hands back no handle; there is nothing to explain on it.
  if (!chart) return;
  const update = chart.update;
  let told = false;
  (chart as { update: (options: O) => void }).update = (next) => {
    const key = !told && next && Object.keys(preset).find((k) => (next as Record<string, unknown>)[k] === undefined);
    // Read before the update: a rejected or destroyed chart has no sink left to hear it.
    const sink = key && mountOf(chart)?.host.sink;
    update(next);
    if (sink) {
      told = true;
      sink.report({
        code: "AX199",
        severity: "hint",
        field: key as string,
        message: `${name}() wrote ${key}: ${JSON.stringify(preset[key as string])} at mount. update() replaces the options, so this update drew the base chart; pass ${key} again to keep the ${name}.`,
      });
    }
  };
}
