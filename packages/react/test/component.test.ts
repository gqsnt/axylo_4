import {
  lineDriver,
  type LineHost,
  type LineOptions,
  type LinePoint,
  type LineState,
  type LineStreamDelta,
} from "axylo/charts/line";
import type { Diagnostic } from "axylo/shell";
import type { RefObject } from "react";
import { expect, test, vi } from "vitest";
import { DocumentFixture } from "../../ssr/test/hydration-dom.js";
import { AxyloChart, type AxyloChartProps, type AxyloChartRef } from "../src/component.js";

type Effect = () => void | (() => void);
interface EffectSlot {
  setup: Effect;
  deps?: readonly unknown[];
  pending: boolean;
  cleanup?: () => void;
}

let hooks: ReturnType<typeof createHooks>;

vi.mock("react", () => ({
  forwardRef: (render: (props: object, ref: unknown) => unknown) =>
    ({ ref, ...props }: { ref?: unknown }) => render(props, ref),
  createElement: (type: string, props: object) => ({ type, props, key: null }),
  useRef: (initial: unknown) => hooks.useRef(initial),
  useEffect: (setup: Effect, deps?: readonly unknown[]) => hooks.effect(hooks.passive, setup, deps),
  useImperativeHandle: (
    ref: RefObject<unknown> | null | undefined,
    create: () => unknown,
    deps?: readonly unknown[],
  ) => hooks.effect(hooks.layout, () => {
    if (!ref) return;
    ref.current = create();
    return () => { ref.current = null; };
  }, deps && [...deps, ref]),
}));

function createHooks() {
  const refs: RefObject<unknown>[] = [];
  const layout: EffectSlot[] = [];
  const passive: EffectSlot[] = [];
  let refIndex = 0;
  let layoutIndex = 0;
  let passiveIndex = 0;
  return {
    layout,
    passive,
    beginRender() {
      refIndex = layoutIndex = passiveIndex = 0;
    },
    useRef(initial: unknown) {
      const index = refIndex++;
      return refs[index] ?? (refs[index] = { current: initial });
    },
    effect(slots: EffectSlot[], setup: Effect, deps?: readonly unknown[]) {
      const index = slots === layout ? layoutIndex++ : passiveIndex++;
      const previous = slots[index];
      const changed = !deps || !previous?.deps || deps.length !== previous.deps.length ||
        deps.some((dep, i) => !Object.is(dep, previous.deps![i]));
      slots[index] = { setup, deps, pending: changed, cleanup: previous?.cleanup };
    },
    commit() {
      for (const slot of [...layout, ...passive]) {
        if (!slot.pending) continue;
        slot.cleanup?.();
        slot.cleanup = slot.setup() || undefined;
        slot.pending = false;
      }
    },
    cleanup() {
      for (const slot of [...layout, ...passive]) {
        slot.cleanup?.();
        slot.cleanup = undefined;
        slot.pending = true;
      }
    },
  };
}

const props = {
  driver: lineDriver,
  options: {
    label: "Initial",
    data: { x: [1, 2, 3], series: [{ name: "A", values: [4, 7, 5] }] },
  },
  size: { width: 640, height: 360 },
};

function fixture() {
  const doc = new DocumentFixture(); // VirtualDocument with focus and frame scheduling.
  const host = doc.createElement("div");
  doc.body.append(host);
  const ref: RefObject<AxyloChartRef<LineOptions, LinePoint> | null> = { current: null };
  const lifecycle = createHooks();
  return {
    doc, host, ref, lifecycle,
    render(next: Partial<AxyloChartProps<LineOptions, LineState, LinePoint, LineStreamDelta>> = {}) {
      hooks = lifecycle;
      lifecycle.beginRender();
      const element = AxyloChart({ ...props, ...next, ref });
      const attributes = element.props as { ref: RefObject<unknown> };
      attributes.ref.current = host;
      lifecycle.commit();
      return element;
    },
  };
}

test("renders a host div with the supplied attributes and tears down its chart", async () => {
  const { doc, host, ref, lifecycle, render } = fixture();
  const attributes = {
    id: "chart",
    className: "plot",
    style: { width: 640 },
    dir: "rtl",
    role: "region",
    "aria-label": "Example chart",
  };
  expect(render(attributes)).toMatchObject({ type: "div", props: attributes });
  doc.flush();
  await ref.current!.chart!.ready;
  expect(host.firstElementChild?.getAttribute("aria-label")).toBe("Initial");

  lifecycle.cleanup();
  expect(ref.current).toBeNull();
  expect(host.children).toHaveLength(0);
});

test("StrictMode effect replay destroys the first chart and mounts a fresh one", async () => {
  const { doc, host, ref, lifecycle, render } = fixture();
  const dispose = vi.fn(lineDriver.dispose);
  const driver = { ...lineDriver, dispose };
  const onReady = vi.fn();
  render({ driver, onReady });
  const first = ref.current!.chart!;

  lifecycle.cleanup();
  expect(host.children).toHaveLength(0);
  expect(dispose).toHaveBeenCalledTimes(1);
  lifecycle.commit();
  const second = ref.current!.chart!;
  expect(second).not.toBe(first);
  doc.flush();
  await expect(first.ready).rejects.toThrow("destroyed before ready");
  await second.ready;
  expect(onReady).toHaveBeenCalledExactlyOnceWith(second);
  expect(host.children).toHaveLength(1);

  lifecycle.cleanup();
  expect(dispose).toHaveBeenCalledTimes(2);
  expect(host.children).toHaveLength(0);
});

test("updates options in place", async () => {
  const { doc, host, ref, lifecycle, render } = fixture();
  render();
  doc.flush();
  const chart = ref.current!.chart!;
  await chart.ready;
  const figure = host.firstElementChild;
  render({ options: { ...props.options, label: "Updated" } });
  doc.flush();
  expect(ref.current!.chart).toBe(chart);
  expect(host.firstElementChild).toBe(figure);
  expect(figure?.getAttribute("aria-label")).toBe("Updated");
  lifecycle.cleanup();
});

test("forwards the latest event callbacks without remounting", async () => {
  const { doc, ref, lifecycle, render } = fixture();
  const setup = vi.fn((_host: LineHost) => {});
  const features = [{ id: "events", setup }];
  const firstFocus = vi.fn();
  render({ features, onFocus: firstFocus });
  doc.flush();
  const chart = ref.current!.chart!;
  await chart.ready;
  chart.focus(0);
  expect(firstFocus).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ index: 0 }));

  const onFocus = vi.fn();
  const onSelect = vi.fn();
  const onHover = vi.fn();
  const onView = vi.fn();
  const onDiagnostic = vi.fn();
  render({ features, onFocus, onSelect, onHover, onView, onDiagnostic });
  expect(ref.current!.chart).toBe(chart);
  expect(setup).toHaveBeenCalledTimes(1);
  chart.focus(1);
  doc.activeElement.dispatch("keydown", "Enter");
  const featureHost = setup.mock.lastCall![0];
  featureHost.emit!("hover", { index: 1 });
  featureHost.emit!("view", [1, 2]);
  const diagnostic: Diagnostic = { code: "AX103", severity: "warning" };
  featureHost.sink.report(diagnostic);
  expect(onFocus).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ index: 1 }));
  expect(onSelect).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ index: 1 }));
  expect(onHover).toHaveBeenCalledExactlyOnceWith({ index: 1 });
  expect(onView).toHaveBeenCalledExactlyOnceWith([1, 2]);
  expect(onDiagnostic).toHaveBeenCalledExactlyOnceWith(diagnostic);

  render({ features });
  chart.focus(2);
  expect(firstFocus).toHaveBeenCalledTimes(1);
  expect(onFocus).toHaveBeenCalledTimes(1);
  expect(setup).toHaveBeenCalledTimes(1);
  lifecycle.cleanup();
});

test("the imperative handle targets the current chart and clears on unmount", async () => {
  const { doc, host, ref, lifecycle, render } = fixture();
  render();
  doc.flush();
  const handle = ref.current!;
  const first = handle.chart!;
  await first.ready;
  render({ driver: { ...lineDriver } });
  const chart = handle.chart!;
  expect(ref.current).toBe(handle);
  expect(chart).not.toBe(first);
  doc.flush();
  await chart.ready;
  const figure = host.firstElementChild!;
  const stage = figure.children[1]!;

  handle.openTable();
  expect(figure.classList.contains("axylo-table-open")).toBe(true);
  handle.closeTable();
  expect(figure.classList.contains("axylo-table-open")).toBe(false);
  handle.focusPoint(2);
  expect(chart.readout()).toMatchObject({ index: 2 });
  handle.resize(500, 300);
  doc.flush();
  expect(stage.firstElementChild?.getAttribute("viewBox")).toBe("0 0 500 300");

  lifecycle.cleanup();
  expect(handle.chart).toBeNull();
  expect(ref.current).toBeNull();
});
