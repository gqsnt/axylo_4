// The on-demand semantic table: no node exists until openTable, and closing removes all of it.
import type { TablePage } from "./contracts.js";

export const TABLE_PAGE_SIZE = 100;

export interface OpenTable {
  close(returnFocus?: SVGSVGElement): void;
  readonly page: number;
  refresh(page: TablePage): void;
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
  const el = <K extends keyof HTMLElementTagNameMap>(
    tag: K,
    text?: string,
  ): HTMLElementTagNameMap[K] => {
    const node = doc.createElement(tag);
    if (text !== undefined) node.textContent = text;
    return node;
  };
  if (previous) {
    previous.refresh(page);
    return previous;
  }

  const root = el("div");
  root.className = "axylo-table";
  const scroll = el("div");
  scroll.className = "axylo-table-scroll";
  // A bounded scroll region needs its own keyboard stop.
  scroll.tabIndex = 0;
  scroll.setAttribute("role", "region");
  scroll.setAttribute("aria-label", label);
  const pager = el("div");
  pager.className = "axylo-pager";
  let current = page.page;
  const button = (text: string, click: () => void) => {
    const node = el("button", text);
    node.type = "button";
    node.addEventListener("click", click);
    return node;
  };
  const back = button("Previous", () => go(current - 1));
  const next = button("Next", () => go(current + 1));
  const status = el("span");
  const announcer = el("span");
  announcer.className = "axylo-sr axylo-visually-hidden";
  announcer.setAttribute("aria-live", "polite");
  pager.append(back, status, next, button("Close", close), announcer);
  root.append(scroll, pager);

  const refresh = ({ page, columns, rows, total, pageSize }: TablePage): void => {
    const table = el("table");
    const head = el("thead");
    const body = el("tbody");
    const row = (parent: Element, values: readonly string[], header?: true) => {
      const tr = el("tr");
      values.forEach((value, i) => {
        const heading = header || !i;
        const cell = el(heading ? "th" : "td", value);
        if (heading) cell.setAttribute("scope", header ? "col" : "row");
        tr.append(cell);
      });
      parent.append(tr);
    };
    row(head, columns, true);
    for (const values of rows) row(body, values);
    table.append(el("caption", label), head, body);
    // Keep the focus stop and its scroll position across updates.
    scroll.replaceChildren(table);
    const pages = Math.max(1, Math.ceil(total / pageSize));
    const number = page + 1;
    status.textContent = `${number} / ${pages}`;
    if (current !== page) announcer.textContent = `Page ${number} of ${pages}`;
    current = page;
    const active = doc.activeElement;
    back.disabled = page <= 0;
    next.disabled = number >= pages;
    if ((active === back && back.disabled) || (active === next && next.disabled)) scroll.focus();
  };
  refresh(page);
  stage.append(root);
  stage.parentElement?.classList?.add("axylo-table-open");
  scroll.focus();
  return {
    get page() {
      return current;
    },
    refresh,
    close(returnFocus) {
      root.parentElement?.parentElement?.classList?.remove("axylo-table-open");
      root.remove();
      returnFocus?.focus();
    },
  };
}

// Retain the table module's close operation for callers holding an open table.
export function closeTable(open: OpenTable, svg: SVGSVGElement, returnFocus: boolean): void {
  open.close(returnFocus ? svg : undefined);
}
