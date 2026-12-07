import {
  lineDriver,
  type LineOptions,
  type LinePoint,
  type LineState,
  type LineStreamDelta,
} from "axylo/charts/line";
import { expect, test, vi } from "vitest";
import type { AxyloControllerConfig } from "../../framework-core/src/controller.js";
import { DocumentFixture } from "../../ssr/test/hydration-dom.js";
import { useAxyloChart } from "../src/hook.js";

type Effect = () => void | (() => void);
type Config = AxyloControllerConfig<LineOptions, LineState, LinePoint, LineStreamDelta>;

let hooks: ReturnType<typeof createHooks>;

vi.mock("react", () => ({
  useRef: (initial: unknown) => hooks.useRef(initial),
  useEffect: (setup: Effect, deps?: readonly unknown[]) => hooks.useEffect(setup, deps),
}));

function createHooks() {
  const refs: { current: unknown }[] = [];
  const effects: { deps?: readonly unknown[]; cleanup?: () => void }[] = [];
  let pending: (() => void)[] = [];
  let refIndex = 0;
  let effectIndex = 0;
  return {
    beginRender() {
      refIndex = effectIndex = 0;
    },
    useRef(initial: unknown) {
      const index = refIndex++;
      return refs[index] ?? (refs[index] = { current: initial });
    },
    useEffect(setup: Effect, deps?: readonly unknown[]) {
      const index = effectIndex++;
      const previous = effects[index];
      if (deps && previous?.deps?.length === deps.length &&
        deps.every((dep, i) => Object.is(dep, previous.deps?.[i]))) return;

      pending.push(() => {
        previous?.cleanup?.();
        effects[index] = { deps, cleanup: setup() || undefined };
      });
    },
    commit() {
      for (const effect of pending) effect();
      pending = [];
    },
    unmount() {
      for (const effect of effects) effect.cleanup?.();
      effects.length = 0;
    },
  };
}

const config: Config = {
  driver: lineDriver,
  options: {
    label: "Initial",
    data: { x: [1, 2, 3], series: [{ name: "A", values: [4, 7, 5] }] },
  },
  size: { width: 640, height: 360 },
};

function fixture() {
  const doc = new DocumentFixture();
  const host = doc.createElement("div");
  doc.body.append(host);
  const containerRef = { current: null as HTMLElement | null };
  const lifecycle = createHooks();
  return {
    doc, host, unmount: lifecycle.unmount,
    render(nextConfig: Config | null = config, container: typeof host | null = host) {
      hooks = lifecycle;
      lifecycle.beginRender();
      const helper = useAxyloChart(containerRef, nextConfig);
      containerRef.current = container as unknown as HTMLElement | null;
      lifecycle.commit();
      return helper;
    },
  };
}

test("mounts after the host ref is assigned, updates in place, and cleans up on unmount", async () => {
  const { doc, host, render, unmount } = fixture();
  const helper = render();
  const chart = helper.getChart()!;
  doc.flush();
  await chart.ready;
  const figure = host.firstElementChild;
  expect(figure?.getAttribute("aria-label")).toBe("Initial");

  expect(render({ ...config, options: { ...config.options, label: "Updated" } })).toBe(helper);
  doc.flush();
  expect(helper.getChart()).toBe(chart);
  expect(host.firstElementChild).toBe(figure);
  expect(figure?.getAttribute("aria-label")).toBe("Updated");

  unmount();
  expect(helper.getChart()).toBeNull();
  expect(host.children).toHaveLength(0);
});

test("waits for both inputs and cleans up when either is cleared or the host changes", async () => {
  const { doc, host, render, unmount } = fixture();
  const helper = render(config, null);
  expect(helper.getChart()).toBeNull();
  render(null);
  expect(helper.getChart()).toBeNull();
  expect(host.children).toHaveLength(0);

  render();
  const firstChart = helper.getChart();
  expect(firstChart).not.toBeNull();
  doc.flush();
  await firstChart!.ready;
  render(null);
  expect(helper.getChart()).toBeNull();
  expect(host.children).toHaveLength(0);

  render();
  expect(helper.getChart()).not.toBe(firstChart);
  const nextHost = doc.createElement("div");
  doc.body.append(nextHost);
  render(config, nextHost);
  doc.flush();
  await helper.getChart()!.ready;
  expect(host.children).toHaveLength(0);
  expect(nextHost.children).toHaveLength(1);
  render(config, null);
  expect(helper.getChart()).toBeNull();
  expect(nextHost.children).toHaveLength(0);
  unmount();
});

test("forwards imperative calls and safely accepts them after destroy", async () => {
  const { doc, host, render, unmount } = fixture();
  const helper = render();
  const chart = helper.getChart()!;
  doc.flush();
  await chart.ready;
  const figure = host.firstElementChild!;

  helper.openTable(0);
  expect(figure.classList.contains("axylo-table-open")).toBe(true);
  helper.closeTable();
  expect(figure.classList.contains("axylo-table-open")).toBe(false);
  helper.focusPoint(2);
  expect(chart.readout()).toMatchObject({ index: 2 });
  helper.resize(500, 300);
  doc.flush();
  expect(figure.children[1]?.firstElementChild?.getAttribute("viewBox")).toBe("0 0 500 300");

  helper.destroy();
  expect(helper.getChart()).toBeNull();
  expect(host.children).toHaveLength(0);
  helper.openTable();
  helper.closeTable();
  helper.focusPoint();
  helper.resize();
  helper.destroy();
  unmount();
});
