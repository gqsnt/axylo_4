import { axylo, createAxyloState } from "@axylo/svelte";
import { expect, test, vi } from "vitest";
import { lineDriver } from "axylo/charts/line";
import { DocumentFixture } from "../../ssr/test/hydration-dom.js";

const values = Array.from({ length: 102 }, (_, index) => index);
const config = {
  driver: lineDriver,
  options: { label: "Trace", data: { x: values, series: [{ name: "A", values }] } },
  size: { width: 640, height: 360 },
};

test("exports the Action and controls a real chart through the state handle", async () => {
  const doc = new DocumentFixture();
  const host = doc.createElement("div");
  doc.body.append(host);
  const onReady = vi.fn();
  const onFocus = vi.fn();
  const state = createAxyloState(config);

  expect(typeof axylo).toBe("function");
  expect(state.chart).toBeNull();
  const pending = { ...config, options: { ...config.options, label: "Before mount" } };
  state.update({ ...pending, onReady, events: { focus: onFocus } });
  state.mount(host as unknown as HTMLElement);
  const chart = state.chart!;
  doc.flush();
  await chart.ready;
  expect(onReady).toHaveBeenCalledExactlyOnceWith(chart);

  const figure = host.firstElementChild!;
  const stage = figure.children[1]!;
  const svg = stage.firstElementChild!;
  expect(figure.getAttribute("aria-label")).toBe("Before mount");
  state.update({ ...config, options: { ...config.options, label: "Updated" }, events: { focus: onFocus } });
  state.resize(500, 300);
  doc.flush();
  expect(state.chart).toBe(chart);
  expect(host.firstElementChild).toBe(figure);
  expect(figure.getAttribute("aria-label")).toBe("Updated");
  expect(svg.getAttribute("viewBox")).toBe("0 0 500 300");

  state.focusPoint(2);
  expect(doc.activeElement).toBe(svg);
  expect(onFocus).toHaveBeenLastCalledWith(expect.objectContaining({ index: 2 }));
  state.openTable(1);
  expect(figure.classList.contains("axylo-table-open")).toBe(true);
  expect(stage.lastElementChild!.textContent).toContain("2 / 2");
  state.closeTable();
  expect(figure.classList.contains("axylo-table-open")).toBe(false);
  expect(doc.activeElement).toBe(svg);

  state.destroy();
  state.destroy();
  state.resize();
  state.focusPoint();
  state.openTable();
  state.closeTable();
  expect(state.chart).toBeNull();
  expect(host.children).toHaveLength(0);
});

test("exposes chart replacements after config updates and host changes", async () => {
  const doc = new DocumentFixture();
  const first = doc.createElement("div");
  const second = doc.createElement("div");
  doc.body.append(first, second);
  const state = createAxyloState(config);
  state.mount(first as unknown as HTMLElement);
  const original = state.chart!;
  doc.flush();
  await original.ready;

  state.update({ ...config, focusable: false });
  const replacement = state.chart!;
  expect(replacement).not.toBe(original);
  doc.flush();
  await replacement.ready;
  expect(first.children).toHaveLength(1);

  state.mount(second as unknown as HTMLElement);
  const moved = state.chart!;
  expect(moved).not.toBe(replacement);
  doc.flush();
  await moved.ready;
  expect(first.children).toHaveLength(0);
  expect(second.children).toHaveLength(1);
  expect(second.firstElementChild!.children[1]!.firstElementChild!.getAttribute("tabindex")).toBeNull();
  state.destroy();
  expect(second.children).toHaveLength(0);
});
