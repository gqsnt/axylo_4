// The on-demand semantic table: no node exists until openTable, and closing removes all of it.
import type { TablePage } from "./contracts.js";

import { hiddenClass, htmlEl, initialAttrs, setText, trimChildren } from "./dom.js";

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
    parent: Element,
  ): HTMLElementTagNameMap[K] => {
    const node = doc.createElement(tag);
    parent.append(node);
    return node;
  };
  const root = htmlEl(doc, "div", "axylo-table");
  const scroll = htmlEl(doc, "div", "axylo-table-scroll");
  const pager = htmlEl(doc, "div", "axylo-pager");
  root.append(scroll, pager);
  // A bounded scroll region needs its own keyboard stop.
  scroll.tabIndex = 0;
  initialAttrs(scroll, { role: "region", "aria-label": label });

  const button = (text: string, click: () => void) => {
    const node = el("button", pager);
    node.textContent = text;
    node.type = "button";
    node.addEventListener("click", click);
    return node;
  };
  const back = button("Previous", () => go(view.page - 1));
  const status = el("span", pager);
  const next = button("Next", () => go(view.page + 1));
  button("Close", close);
  const announcer = el("span", pager);
  announcer.className = hiddenClass;
  announcer.setAttribute("aria-live", "polite");

  const table = el("table", scroll);
  el("caption", table).textContent = label;
  const head = el("tr", el("thead", table));
  const body = el("tbody", table);
  // A row's first cell is always its header, even when a custom driver changes the row width.
  const row = (tr: Element, values: readonly string[]) => {
    values.forEach((value, i) => {
      let cell = tr.children[i];
      if (!cell) {
        const scope = tr === head ? "col" : i ? "" : "row";
        cell = el(scope ? "th" : "td", tr);
        if (scope) cell.setAttribute("scope", scope);
      }
      setText(cell, value);
    });
    trimChildren(tr, values.length);
  };
  const refresh = ({ page, columns, rows, total, pageSize }: TablePage): void => {
    row(head, columns);
    rows.forEach((values, i) => row(body.children[i] ?? el("tr", body), values));
    trimChildren(body, rows.length);
    const pages = Math.max(1, Math.ceil(total / pageSize));
    const number = page + 1;
    const text = `${number} / ${pages}`;
    if (status.textContent === text) return;
    status.textContent = text;
    if (view.page !== page) announcer.textContent = `Page ${number} of ${pages}`;
    view.page = page;
    const disable = (button: HTMLButtonElement, disabled: boolean) => {
      if (disabled && doc.activeElement === button) scroll.focus();
      button.disabled = disabled;
    };
    disable(back, page <= 0);
    disable(next, number >= pages);
  };
  const classes = stage.parentElement?.classList;
  const view = {
    page: page.page,
    refresh,
    close(returnFocus?: SVGSVGElement) {
      classes?.remove("axylo-table-open");
      root.remove();
      returnFocus?.focus();
    },
  };
  refresh(page);
  stage.append(root);
  classes?.add("axylo-table-open");
  scroll.focus();
  return view;
}

// Retain the table module's close operation for callers holding an open table.
export function closeTable(open: OpenTable, svg: SVGSVGElement, returnFocus: boolean): void {
  open.close(returnFocus ? svg : undefined);
}
