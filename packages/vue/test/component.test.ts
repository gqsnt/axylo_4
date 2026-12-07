import { lineDriver, type LineHost, type LineOptions, type LinePoint } from "axylo/charts/line";
import type { AxyloChartHandle } from "@axylo/framework-core";
import type { Diagnostic } from "axylo/shell";
import { expect, test, vi } from "vitest";
import type { ShallowRef } from "vue";
import { DocumentFixture } from "../../ssr/test/hydration-dom.js";
import { AxyloChart } from "../src/component.js";

type Callback = () => void;
type Props = Parameters<typeof AxyloChart.setup>[0];

let lifecycle: { mount?: Callback; update?: Callback; unmount?: Callback };

vi.mock("vue", () => ({
  defineComponent: (options: object) => options,
  h: (type: string, props: object) => ({ type, props }),
  shallowRef: (value: unknown) => ({ value }),
  onMounted: (callback: Callback) => { lifecycle.mount = callback; },
  onBeforeUnmount: (callback: Callback) => { lifecycle.unmount = callback; },
  watch: <T>(source: () => T, callback: (value: T, previous: T) => void, options?: { deep?: boolean }) => {
    expect(options?.deep).toBeFalsy();
    let previous = source();
    lifecycle.update = () => {
      const current = source();
      callback(current, previous);
      previous = current;
    };
  },
}));

interface ChartRef {
  getChart(): AxyloChartHandle<LineOptions, LinePoint> | null;
  openTable(page?: number): void;
  closeTable(): void;
  focusPoint(index?: number): void;
  resize(width?: number, height?: number): void;
}

function fixture(overrides: Partial<Props> = {}) {
  const doc = new DocumentFixture();
  const host = doc.createElement("div");
  doc.body.append(host);
  const props = {
    driver: lineDriver,
    options: {
      label: "Initial",
      data: { x: [1, 2, 3], series: [{ name: "A", values: [4, 7, 5] }] },
    },
    size: { width: 640, height: 360 },
    ...overrides,
  };
  const emit = vi.fn();
  const expose = vi.fn<(handle: Record<string, unknown>) => void>();
  const callbacks: typeof lifecycle = {};
  lifecycle = callbacks;
  const render = AxyloChart.setup(props, { emit, expose });
  const handle = expose.mock.calls[0]![0] as unknown as ChartRef;
  const vnode = render();
  expect(vnode.type).toBe("div");
  const ref = vnode.props!.ref as ShallowRef<typeof host | null>;
  expect(ref.value).toBeNull();
  expect(handle.getChart()).toBeNull();
  ref.value = host;
  return { doc, host, props, emit, handle, callbacks };
}

test("mounts after the host ref is set and updates options and size on the same chart", async () => {
  const { doc, host, props, emit, handle, callbacks } = fixture();
  expect(host.children).toHaveLength(0);
  callbacks.mount!();
  doc.flush();
  const chart = handle.getChart()!;
  await chart.ready;
  expect(emit.mock.calls.filter(([event]) => event === "ready")).toEqual([["ready", chart]]);
  const figure = host.firstElementChild!;
  expect(figure.getAttribute("aria-label")).toBe("Initial");

  props.options = { ...props.options, label: "Updated" };
  props.size = { width: 480, height: 280 };
  callbacks.update!();
  doc.flush();
  expect(handle.getChart()).toBe(chart);
  expect(host.firstElementChild).toBe(figure);
  expect(figure.getAttribute("aria-label")).toBe("Updated");
  expect(figure.children[1]?.firstElementChild?.getAttribute("viewBox")).toBe("0 0 480 280");
  callbacks.unmount!();
});

test("emits chart events, exposes chart actions and disposes on unmount", async () => {
  const dispose = vi.fn(lineDriver.dispose);
  const driver = { ...lineDriver, dispose };
  const setup = vi.fn((_host: LineHost) => {});
  const { doc, host, emit, handle, callbacks } = fixture({
    driver,
    features: [{ id: "events", setup }],
  });
  callbacks.mount!();
  doc.flush();
  const chart = handle.getChart()!;
  await chart.ready;
  const figure = host.firstElementChild!;

  handle.openTable();
  expect(figure.classList.contains("axylo-table-open")).toBe(true);
  handle.closeTable();
  expect(figure.classList.contains("axylo-table-open")).toBe(false);
  handle.focusPoint(1);
  expect(chart.readout()).toMatchObject({ index: 1 });
  doc.activeElement.dispatch("keydown", "Enter");
  const featureHost = setup.mock.calls[0]![0];
  featureHost.emit!("hover", { index: 1 });
  featureHost.emit!("view", [1, 2]);
  const diagnostic: Diagnostic = { code: "AX103", severity: "warning" };
  featureHost.sink.report(diagnostic);
  expect(emit).toHaveBeenCalledWith("focus", expect.objectContaining({ index: 1 }));
  expect(emit).toHaveBeenCalledWith("select", expect.objectContaining({ index: 1 }));
  expect(emit).toHaveBeenCalledWith("hover", { index: 1 });
  expect(emit).toHaveBeenCalledWith("view", [1, 2]);
  expect(emit).toHaveBeenCalledWith("diagnostic", diagnostic);

  handle.resize(500, 300);
  doc.flush();
  expect(figure.children[1]?.firstElementChild?.getAttribute("viewBox")).toBe("0 0 500 300");

  callbacks.unmount!();
  expect(dispose).toHaveBeenCalledTimes(1);
  expect(handle.getChart()).toBeNull();
  expect(host.children).toHaveLength(0);
});
