import type { AxyloChartHandle } from "@axylo/framework-core";
import { lineDriver, type LineOptions, type LinePoint } from "axylo/charts/line";
import type { RefObject } from "preact";
import { expect, test, vi } from "vitest";
import { renderToString, type VirtualElement } from "../../ssr/src/index.js";
import { DocumentFixture, loadFixture, type Parsed } from "../../ssr/test/hydration-dom.js";
import { AxyloChart, useAxyloChart } from "../src/index.js";

type Effect = () => void | (() => void);
let lifecycle: ReturnType<typeof createLifecycle>;

vi.mock("preact", () => ({
  h: (type: string, { ref, ...props }: { ref: RefObject<HTMLDivElement> }) => ({
    type, props, ref, key: null,
  }),
}));

vi.mock("preact/hooks", () => ({
  useRef: (initial: unknown) => lifecycle.useRef(initial),
  useEffect: (setup: Effect, deps?: readonly unknown[]) => lifecycle.useEffect(setup, deps),
}));

function createLifecycle() {
  const refs: RefObject<unknown>[] = [];
  const effects: { deps?: readonly unknown[]; cleanup?: () => void }[] = [];
  const pending: (() => void)[] = [];
  let refIndex = 0;
  let effectIndex = 0;
  return {
    render<T>(render: () => T) {
      refIndex = effectIndex = 0;
      return render();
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
      for (const effect of pending.splice(0)) effect();
    },
    unmount() {
      for (const effect of effects) effect.cleanup?.();
      for (const ref of refs) ref.current = null;
    },
  };
}

const config = {
  driver: lineDriver,
  options: {
    label: "Initial",
    data: { x: [1, 2, 3], series: [{ name: "A", values: [4, 7, 5] }] },
  },
  size: { width: 640, height: 360 },
};

function chartReady() {
  type Chart = AxyloChartHandle<LineOptions, LinePoint>;
  let resolve!: (chart: Chart) => void;
  const ready = new Promise<Chart>((done) => { resolve = done; });
  return { ready, onReady: vi.fn(resolve) };
}

test("renders container props and updates the chart and callbacks in place", async () => {
  lifecycle = createLifecycle();
  const doc = new DocumentFixture();
  const host = doc.createElement("div");
  doc.body.append(host);
  const attributes = { class: "plot", style: { width: 640 }, "aria-label": "Example", id: "chart" };
  const dispose = vi.fn(lineDriver.dispose);
  const driver = { ...lineDriver, dispose };
  const { ready, onReady } = chartReady();
  const firstFocus = vi.fn();
  const vnode = lifecycle.render(() => AxyloChart({
    ...config, ...attributes, driver, onReady, onFocus: firstFocus,
  }));
  expect(vnode).toMatchObject({ type: "div", props: attributes });
  const { ref } = vnode as typeof vnode & { ref: RefObject<HTMLDivElement> };
  expect(host.children).toHaveLength(0);
  ref.current = host as unknown as HTMLDivElement;
  lifecycle.commit();
  const chart = await ready;
  const figure = host.firstElementChild;
  expect(figure?.getAttribute("aria-label")).toBe("Initial");
  chart.focus(0);
  expect(firstFocus).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ index: 0 }));

  const nextFocus = vi.fn();
  const updated = lifecycle.render(() => AxyloChart({
    ...config, ...attributes, driver, onReady,
    options: { ...config.options, label: "Updated" },
    events: { focus: nextFocus },
  }));
  expect(updated).toHaveProperty("ref", ref);
  lifecycle.commit();
  doc.flush();
  chart.focus(1);
  expect(nextFocus).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ index: 1 }));
  expect(firstFocus).toHaveBeenCalledTimes(1);
  expect(onReady).toHaveBeenCalledTimes(1);
  expect(host.firstElementChild).toBe(figure);
  expect(figure?.getAttribute("aria-label")).toBe("Updated");

  lifecycle.unmount();
  expect(ref.current).toBeNull();
  expect(dispose).toHaveBeenCalledTimes(1);
  expect(host.children).toHaveLength(0);
});

function serverFrame() {
  let svg!: VirtualElement;
  const result = renderToString({
    ...lineDriver,
    measureAndRender(state, env, element, mask) {
      lineDriver.measureAndRender(state, env, element, mask);
      svg = element as unknown as VirtualElement;
    },
  }, config.options, { ...config.size, idPrefix: "test" });
  const copy = (element: VirtualElement): Parsed => ({
    tag: element.localName,
    ns: element.namespaceURI,
    attributes: Object.fromEntries(element.attrEntries()),
    text: element.children.length ? "" : element.textContent,
    children: element.children.map(copy),
  });
  const node = (tag: string, attributes: Record<string, string>, children: Parsed[] = [], text = ""): Parsed =>
    ({ tag, attributes, children, text, ns: null });
  return loadFixture(node("figure", {
    "aria-label": config.options.label,
    "aria-describedby": "test-summary",
    "data-axylo-ssr": "1",
    "data-axylo-driver": "line 1 en",
  }, [
    node("p", { id: "test-summary" }, [], result.summary),
    node("div", { class: "axylo-stage" }, [copy(svg)]),
    node("div", { "aria-live": "polite" }),
  ]));
}

test.each([true, false])("the hook respects hydrate=%s and disposes its chart", async (hydrate) => {
  lifecycle = createLifecycle();
  const { doc, host, figure } = serverFrame();
  const { ready, onReady } = chartReady();
  const ref = lifecycle.render(() => useAxyloChart({ ...config, hydrate, onReady }));
  ref.current = host as unknown as HTMLDivElement;
  lifecycle.commit();
  await ready;
  expect(host.children).toHaveLength(1);
  if (hydrate) {
    expect(host.firstElementChild).toBe(figure);
    expect(doc.svgCreated).toBe(0);
  } else {
    expect(host.firstElementChild).not.toBe(figure);
    expect(doc.svgCreated).toBeGreaterThan(0);
  }
  lifecycle.unmount();
  expect(host.children).toHaveLength(0);
});
