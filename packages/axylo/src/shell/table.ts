// The on-demand semantic table: no node exists until openTable, and closing removes all of it.
import type { TablePage } from './contracts.js';

export const TABLE_PAGE_SIZE = 100;

export interface OpenTable {
  readonly root: HTMLElement;
  // Mutable so the retained pager buttons always step from the page on screen.
  page: number;
  // Named focus stops; they persist across refreshes, so focus never has to be restored.
  readonly stops: Readonly<Record<string, HTMLElement>>;
  readonly status: HTMLElement;
  // A polite live region that speaks only deliberate page turns ("Page 2 of 8").
  readonly pageAnnouncer: HTMLElement;
}

export const clampPage = (page: number, total: number, size: number): number =>
  Math.min(Math.max(0, Math.floor(page) || 0), Math.max(0, Math.ceil(total / size) - 1));

export function openTable(
  stage: HTMLElement,
  label: string,
  page: TablePage,
  go: (page: number) => void,
  close: () => void,
  previous: OpenTable | null,
): OpenTable {
  const doc = stage.ownerDocument;
  const el = <K extends keyof HTMLElementTagNameMap>(tag: K, text?: string): HTMLElementTagNameMap[K] => {
    const node = doc.createElement(tag);
    if (text !== undefined) node.textContent = text;
    return node;
  };
  let open = previous;
  if (!open) {
    const root = el('div');
    root.className = 'axylo-table';
    // A bounded, focusable scroll region so keyboard users can scroll a wide or tall table (WCAG 2.1.1).
    const scroll = el('div');
    scroll.className = 'axylo-table-scroll';
    scroll.tabIndex = 0;
    scroll.setAttribute('role', 'region');
    scroll.setAttribute('aria-label', label);
    const nav = el('div');
    nav.className = 'axylo-pager';
    const stops: Record<string, HTMLElement> = { scroll };
    const button = (text: string, role: string, onClick: () => void): HTMLButtonElement => {
      const b = el('button', text);
      b.type = 'button';
      stops[role] = b;
      b.addEventListener('click', onClick);
      return b;
    };
    const status = el('span');
    const pageAnnouncer = el('span');
    pageAnnouncer.className = 'axylo-sr axylo-visually-hidden';
    pageAnnouncer.setAttribute('aria-live', 'polite');
    const state: OpenTable = { root, page: 0, stops, status, pageAnnouncer };
    nav.append(
      button('Previous', 'previous', () => go(state.page - 1)),
      status,
      button('Next', 'next', () => go(state.page + 1)),
      button('Close', 'close', close),
      pageAnnouncer,
    );
    root.append(scroll, nav);
    open = state;
  }
  const { stops } = open;
  const scroll = stops.scroll!;
  // Only the table inside the retained scroller is replaced, so focus and scroll position survive streaming.
  const table = el('table');
  table.append(el('caption', label));
  const head = el('thead');
  const headRow = el('tr');
  for (const column of page.columns) { const th = el('th', column); th.setAttribute('scope', 'col'); headRow.append(th); }
  head.append(headRow);
  const body = el('tbody');
  // The first column names the row, so it is a row header (WCAG 1.3.1) rather than a plain cell.
  for (const row of page.rows) {
    const tr = el('tr');
    row.forEach((text, c) => { const cell = el(c ? 'td' : 'th', text); if (!c) cell.setAttribute('scope', 'row'); tr.append(cell); });
    body.append(tr);
  }
  table.append(head, body);
  scroll.replaceChildren(table);
  const pages = Math.max(1, Math.ceil(page.total / page.pageSize));
  const turned = previous && open.page !== page.page;
  open.page = page.page;
  open.status.textContent = `${page.page + 1} / ${pages}`;
  // Only a deliberate page turn is announced; opening the table or streaming rows into the same page stays quiet.
  if (turned) open.pageAnnouncer.textContent = `Page ${page.page + 1} of ${pages}`;
  const previousButton = stops.previous as HTMLButtonElement, nextButton = stops.next as HTMLButtonElement;
  const active = doc.activeElement;
  previousButton.disabled = page.page <= 0;
  nextButton.disabled = page.page >= pages - 1;
  // A pager button that just became disabled cannot hold focus; the scroll region is the nearest stable stop.
  if ((active === previousButton && previousButton.disabled) || (active === nextButton && nextButton.disabled)) scroll.focus();
  // The shipped CSS bounds the table only as .axylo-stage > .axylo-table, over the plot area.
  if (!previous) {
    stage.append(open.root);
    // The figure scrolls while the table is open; a class instead of :has() keeps the sheet small.
    stage.parentElement?.classList?.add('axylo-table-open');
    scroll.focus();
  }
  return open;
}

export function closeTable(open: OpenTable, svg: SVGSVGElement, returnFocus: boolean): void {
  // Read the figure before removal detaches the root from it.
  open.root.parentElement?.parentElement?.classList?.remove('axylo-table-open');
  open.root.remove();
  if (returnFocus) svg.focus();
}
