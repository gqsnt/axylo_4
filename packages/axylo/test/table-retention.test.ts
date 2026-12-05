import { describe, expect, it, vi } from "vitest";
import fc from "fast-check";
import type { TablePage } from "../src/shell/contracts";
import { openTable } from "../src/shell/table";
import { fakeTarget, type FakeElement } from "./hierarchy/fake-dom";

function mount(columns: string[], rows: string[][]) {
  const { host, target, doc } = fakeTarget();
  const page = { columns, rows, page: 0, pageSize: 100, total: rows.length };
  const view = openTable(
    target,
    "Readings",
    page,
    () => {},
    () => {},
    null,
  );
  const table = host.find((n) => n.tagName === "TABLE")!;
  const [caption, thead, body] = table.children;
  return {
    view,
    page,
    table,
    caption: caption!,
    head: thead!.children[0]!,
    body: body!,
    host,
    doc,
  };
}

describe("open table refresh", () => {
  it("retains the caption, headers, rows, cells and leaf text when a borrowed page changes", () => {
    const { view, page, table, caption, head, body, host, doc } = mount(
      ["Day", "Rain"],
      [["Mon", "1"]],
    );
    const tr = body.children[0]!;
    const td = tr.children[1]!;
    const th = head.children[1]!;
    // This DOM adapter stores text as a string. Expose a leaf Text to exercise the native data setter.
    let content = "1";
    const leaf = {
      nodeType: 3,
      nextSibling: null,
      get data() {
        return content;
      },
      set data(value: string) {
        content = value;
      },
    };
    const write = vi.spyOn(leaf, "data", "set");
    Object.defineProperty(td, "firstChild", { value: leaf });
    const create = vi.spyOn(doc, "createElement");
    view.refresh(page);
    expect(write).not.toHaveBeenCalled();
    page.rows[0]![1] = "2";
    page.columns[1] = "Rain (mm)";
    view.refresh(page);
    expect(host.find((n) => n.tagName === "TABLE")).toBe(table);
    expect(table.children[0]).toBe(caption);
    expect(head.children[1]).toBe(th);
    expect(th.textContent).toBe("Rain (mm)");
    expect(body.children[0]).toBe(tr);
    expect(tr.children[1]).toBe(td);
    expect(td.firstChild).toBe(leaf);
    expect(write.mock.calls).toEqual([["2"]]);
    expect(create).not.toHaveBeenCalled();
  });

  it("keeps a focused pager button on refresh and returns focus to the region at the boundary", () => {
    const { view, page, host, doc } = mount(["Day"], [["Mon"]]);
    const region = host.find((node) => node.getAttribute("role") === "region");
    const next = host.find((node) => node.tagName === "BUTTON" && node.textContent === "Next")!;
    const announcer = host.find((node) => node.getAttribute("aria-live") === "polite")!;
    view.refresh({ ...page, total: 101 });
    next.focus();
    view.refresh({ ...page, total: 102 });
    expect(doc.activeElement).toBe(next);
    expect(announcer.textContent).toBe("");
    view.refresh({ ...page, total: 102, page: 1 });
    expect(doc.activeElement).toBe(region);
    expect(announcer.textContent).toBe("Page 2 of 2");
    expect(view.page).toBe(1);
    view.close();
    expect(host.children).toHaveLength(0);
  });

  it("matches the page data and semantic headers through ragged, empty, growing and shrinking pages", () => {
    const value = fc.oneof(
      fc.string({ maxLength: 8 }),
      fc.constantFrom("", "東京", "<rain & snow>"),
    );
    const cells = fc.array(value, { maxLength: 6 });
    const pages = fc.array(fc.record({ columns: cells, rows: fc.array(cells, { maxLength: 8 }) }), {
      minLength: 2,
      maxLength: 8,
    });
    fc.assert(
      fc.property(pages, (sequence) => {
        const { view, head, body } = mount([], []);
        const checkRow = (row: FakeElement, values: readonly string[], header: boolean) => {
          expect(row.children.map((cell) => cell.textContent)).toEqual(values);
          row.children.forEach((cell, index) => {
            expect(cell.tagName).toBe(header || index === 0 ? "TH" : "TD");
            expect(cell.getAttribute("scope")).toBe(header ? "col" : index === 0 ? "row" : null);
          });
        };
        for (const data of sequence) {
          const previous = [...body.children];
          const page: TablePage = { ...data, page: 0, pageSize: 100, total: data.rows.length };
          view.refresh(page);
          checkRow(head, data.columns, true);
          expect(body.children).toHaveLength(data.rows.length);
          data.rows.forEach((values, i) => {
            const tr = body.children[i]!;
            if (previous[i]) expect(tr).toBe(previous[i]);
            checkRow(tr, values, false);
          });
        }
      }),
      { numRuns: 35 },
    );
  });
});
