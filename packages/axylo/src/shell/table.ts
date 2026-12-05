// The on-demand semantic table: no node exists until openTable, and closing removes all of it.
import type { TablePage } from "./contracts.js";

export const TABLE_PAGE_SIZE = 100;

export interface OpenTable {
  close(returnFocus?: SVGSVGElement): void;
  readonly page: number;
  refresh(page: TablePage): void;
}

export const clampPage = (page: number, total: number, size: number): number =>
  Math.max(0, Math.min(Math.floor(page) || 0, Math.ceil(total / size) - 1));

export function openTable(
  stage: HTMLElement,
  label: string,
  page: TablePage,
  go: (page: number) => void,
  close: () => void,
  previous: OpenTable | null,
): OpenTable {
  if (previous) {
    previous.refresh(page);
    return previous;
  }

  const doc = stage.ownerDocument;
  const el = <K extends keyof HTMLElementTagNameMap>(
    tag: K,
    parent?: Element,
    text?: string,
  ): HTMLElementTagNameMap[K] => {
    const node = doc.createElement(tag);
    if (text !== undefined) node.textContent = text;
    parent?.append(node);
    return node;
  };
  const root = el("div");
  root.className = "axylo-table";
  const scroll = el("div", root);
  scroll.className = "axylo-table-scroll";
  // A bounded scroll region needs its own keyboard stop.
  scroll.tabIndex = 0;
  scroll.setAttribute("role", "region");
  scroll.setAttribute("aria-label", label);
  const pager = el("div", root);
  pager.className = "axylo-pager";
  let current = page.page;
  const button = (text: string, click: () => void) => {
    const node = el("button", pager, text);
    node.type = "button";
    node.addEventListener("click", click);
    return node;
  };
  const back = button("Previous", () => go(current - 1));
  const status = el("span", pager);
  const next = button("Next", () => go(current + 1));
  button("Close", close);
  const announcer = el("span", pager);
  announcer.className = "axylo-sr axylo-visually-hidden";
  announcer.setAttribute("aria-live", "polite");

  const row = (parent: Element, values: readonly string[], header?: true) => {
    const tr = el("tr", parent);
    values.forEach((value, i) => {
      const heading = header || !i;
      const cell = el(heading ? "th" : "td", tr, value);
      if (heading) cell.setAttribute("scope", header ? "col" : "row");
    });
  };
  const refresh = ({ page, columns, rows, total, pageSize }: TablePage): void => {
    const table = el("table");
    el("caption", table, label);
    row(el("thead", table), columns, true);
    const body = el("tbody", table);
    for (const values of rows) row(body, values);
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
