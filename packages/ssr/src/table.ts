// Accessible semantic HTML data table serializer for axylo drivers.
import type { ChartDriver, Diagnostic, DiagnosticSink } from 'axylo/shell';
import { escapeAttr, escapeText } from './vdom.js';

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

export function serializeTable<O, S, P, D>(
  driver: ChartDriver<O, S, P, D>,
  state: S,
  caption: string,
  maxRows: number,
  className: string,
): string {
  const limit = Number.isFinite(maxRows)
    ? Math.max(0, Math.min(Math.floor(maxRows), HARD_MAX_ROWS))
    : DEFAULT_MAX_ROWS;
  const pageSize = Math.max(1, Math.min(PAGE_SIZE, limit));
  let html = className ? `<table class="${escapeAttr(className)}">` : '<table>';
  if (caption) html += `<caption>${escapeText(caption)}</caption>`;
  let page = driver.table(state, 0, pageSize);
  html += '<thead><tr>';
  for (const column of page.columns) html += `<th scope="col">${escapeText(column)}</th>`;
  html += '</tr></thead><tbody>';
  const total = Math.min(page.total, limit);
  let emitted = 0;
  for (let index = 0; ; ) {
    // Keep the result from retaining every cell's intermediate strings across pages.
    const parts: string[] = [];
    for (const row of page.rows) {
      if (emitted >= limit) break;
      parts.push('<tr>');
      for (const cell of row) parts.push('<td>', escapeText(cell), '</td>');
      parts.push('</tr>');
      emitted++;
    }
    html += parts.join('');
    if (emitted >= total || (index && !page.rows.length)) break;
    page = driver.table(state, ++index, pageSize);
  }
  return html + '</tbody></table>';
}

/**
 * Prepares the options and hands the state to `draw`, with one outcome for everything that can go wrong.
 *
 * Spec 3.5 AX199: a request body is untrusted, so options the driver cannot even read (a null column, rows
 * where an object was expected) must end as the same named rejection as any other, not a bare TypeError. The
 * draw runs under the same guard because `prepare` accepts rows whose draw, summary or table then throws (one
 * `label: null` among valid rows): that left as a TypeError from deep inside a driver, with the sink told nothing.
 */
export function prepareDriver<O, S, P, D, R>(
  driver: ChartDriver<O, S, P, D>,
  options: O,
  outerSink: DiagnosticSink | undefined,
  draw: (state: S, diagnostics: Diagnostic[]) => R,
): R {
  const diagnostics: Diagnostic[] = [];
  const sink: DiagnosticSink = {
    report(d) {
      diagnostics.push(d);
      outerSink?.report(d);
    },
  };
  let thrown: unknown;
  try {
    const prepared = driver.prepare(options, sink);
    if (prepared.ok) return draw(prepared.state, diagnostics);
  } catch (error) {
    thrown = error;
    sink.report({ code: 'AX199', severity: 'error', field: 'options', message: String(error) });
  }
  // A server log is often the only place this surfaces, so name the field and (in development) the reason.
  const codes = diagnostics
    .filter((d) => d.severity === 'error')
    .map((d) => d.code + (d.field ? ` ${d.field}${d.index === undefined ? '' : `[${d.index}]`}` : '') + (d.message ? `: ${d.message}` : ''))
    .join(', ');
  throw new Error(`@axylo/ssr: driver "${driver.kind}" rejected options${codes ? ` (${codes})` : ''}`, { cause: thrown });
}

export function renderTableHtml<O, S, P, D = never>(
  driver: ChartDriver<O, S, P, D>,
  options: O,
  ssrOpts?: TableHtmlOptions,
): string {
  return prepareDriver(driver, options, ssrOpts?.sink, (state) =>
    serializeTable(
      driver,
      state,
      ssrOpts?.caption ?? `${resolveFigureLabel(options, driver.kind)} data`,
      ssrOpts?.maxRows ?? DEFAULT_MAX_ROWS,
      ssrOpts?.className ?? 'axylo-ssr-table',
    ),
  );
}
