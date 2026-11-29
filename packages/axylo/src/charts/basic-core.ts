import type { Diagnostic, DiagnosticSink, NavigationKey, TablePage } from "../shell/contracts.js";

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
export const SERIES_PAINT = [
  "var(--axylo-series-1, var(--axylo-default-series-1, #1f77b4))",
  "var(--axylo-series-2, var(--axylo-default-series-2, #d62728))",
  "var(--axylo-series-3, var(--axylo-default-series-3, #2ca02c))",
  "var(--axylo-series-4, var(--axylo-default-series-4, #9467bd))",
  "var(--axylo-series-5, var(--axylo-default-series-5, #b65308))",
  "var(--axylo-series-6, var(--axylo-default-series-6, #087e8b))",
  "var(--axylo-series-7, var(--axylo-default-series-7, #a15186))",
  "var(--axylo-series-8, var(--axylo-default-series-8, #56602d))",
] as const;

export function color(index: number): string {
  return SERIES_PAINT[index % SERIES_PAINT.length]!;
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
  const at = Math.max(0, Math.min(Math.floor(page) || 0, Math.ceil(total / size) - 1));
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
): SVGElement {
  const node = parent.ownerDocument.createElementNS("http://www.w3.org/2000/svg", tag);
  for (const key in attrs) node.setAttribute(key, String(attrs[key]));
  parent.appendChild(node);
  return node;
}

export function clearSvg(node: Element): void {
  while (node.lastElementChild) node.lastElementChild.remove();
}

export const noHit = (): null => null;
