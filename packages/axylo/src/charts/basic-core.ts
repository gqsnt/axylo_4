import type { Diagnostic, DiagnosticSink, NavigationKey, TablePage } from "../shell/contracts.js";

export interface BasicOptions {
  readonly label?: string;
  readonly strict?: boolean;
}

export function report(sink: DiagnosticSink, diagnostic: Diagnostic, message: string): void {
  sink.report(__DEV__ ? { ...diagnostic, message } : diagnostic);
}

export function color(index: number): string {
  const palette = [
    "#1f77b4",
    "#d62728",
    "#2ca02c",
    "#9467bd",
    "#b65308",
    "#087e8b",
    "#a15186",
    "#56602d",
  ];
  return palette[index % palette.length]!;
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
