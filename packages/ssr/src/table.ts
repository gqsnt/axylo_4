// Accessible semantic HTML data table serializer for axylo drivers.
import type { ChartDriver, Diagnostic, DiagnosticSink } from 'axylo/shell';
import { VirtualDocument, type VirtualElement } from './vdom.js';

const DEFAULT_MAX_ROWS = 1000;
const HARD_MAX_ROWS = 100_000;
const PAGE_SIZE = 100;

export interface TableHtmlOptions {
  readonly maxRows?: number;
  readonly caption?: string;
  readonly className?: string;
  readonly sink?: DiagnosticSink;
}

export function resolveFigureLabel(options: unknown, fallback: string): string {
  const label = (options as { label?: unknown } | null | undefined)?.label;
  return typeof label === 'string' && label.trim() ? label.trim() : fallback;
}

export function buildTableElement<O, S, P, D = never>(
  doc: VirtualDocument,
  driver: ChartDriver<O, S, P, D>,
  state: S,
  caption: string,
  maxRows: number,
  className: string,
): VirtualElement {
  const limit = Number.isFinite(maxRows)
    ? Math.max(0, Math.min(Math.floor(maxRows), HARD_MAX_ROWS))
    : DEFAULT_MAX_ROWS;
  const pageSize = Math.max(1, Math.min(PAGE_SIZE, limit || 1));

  const table = doc.createElement('table');
  if (className) table.className = className;

  if (caption) {
    const cap = doc.createElement('caption');
    cap.textContent = caption;
    table.appendChild(cap);
  }

  const first = driver.table(state, 0, pageSize);
  const thead = doc.createElement('thead');
  const headRow = doc.createElement('tr');
  for (let i = 0; i < first.columns.length; i++) {
    const th = doc.createElement('th');
    th.setAttribute('scope', 'col');
    th.textContent = first.columns[i]!;
    headRow.appendChild(th);
  }
  thead.appendChild(headRow);
  table.appendChild(thead);

  const tbody = doc.createElement('tbody');
  let emitted = 0;
  const appendRows = (rows: readonly (readonly string[])[]): void => {
    for (let r = 0; r < rows.length && emitted < limit; r++) {
      const tr = doc.createElement('tr');
      const cells = rows[r]!;
      for (let c = 0; c < cells.length; c++) {
        const td = doc.createElement('td');
        td.textContent = cells[c]!;
        tr.appendChild(td);
      }
      tbody.appendChild(tr);
      emitted++;
    }
  };

  if (limit > 0) {
    appendRows(first.rows);
    const total = Math.min(first.total, limit);
    for (let page = 1; emitted < total; page++) {
      const next = driver.table(state, page, pageSize);
      if (next.rows.length === 0) break;
      appendRows(next.rows);
    }
  }

  table.appendChild(tbody);
  return table;
}

export function prepareDriver<O, S, P, D = never>(
  driver: ChartDriver<O, S, P, D>,
  options: O,
  outerSink?: DiagnosticSink,
): { readonly state: S; readonly diagnostics: Diagnostic[] } {
  const diagnostics: Diagnostic[] = [];
  const sink: DiagnosticSink = {
    report(d) {
      diagnostics.push(d);
      outerSink?.report(d);
    },
  };
  const prepared = driver.prepare(options, sink);
  if (!prepared.ok) {
    const codes = diagnostics.map((d) => d.code).join(', ');
    throw new Error(`@axylo/ssr: driver "${driver.kind}" rejected options${codes ? ` (${codes})` : ''}`);
  }
  return { state: prepared.state, diagnostics };
}

export function renderTableHtml<O, S, P, D = never>(
  driver: ChartDriver<O, S, P, D>,
  options: O,
  ssrOpts?: TableHtmlOptions,
): string {
  const { state } = prepareDriver(driver, options, ssrOpts?.sink);
  const caption = ssrOpts?.caption ?? `${resolveFigureLabel(options, driver.kind)} data`;
  const doc = new VirtualDocument();
  return buildTableElement(
    doc,
    driver,
    state,
    caption,
    ssrOpts?.maxRows ?? DEFAULT_MAX_ROWS,
    ssrOpts?.className ?? 'axylo-ssr-table',
  ).toHTML();
}
