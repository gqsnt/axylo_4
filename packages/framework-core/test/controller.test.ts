import { lineDriver } from "axylo";
import type { ShellChartBase } from "axylo/shell";
import { expect, test, vi } from "vitest";
import { DocumentFixture } from "../../ssr/test/hydration-dom.js";
import { createAxyloController } from "../src/controller.js";

const initialConfig = {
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
  host.clientWidth = 480;
  host.clientHeight = 270;
  return { doc, host, container: host as unknown as HTMLElement };
}

test("mounts, signals readiness after paint, and updates options in place", async () => {
  const { doc, host, container } = fixture();
  const onReady = vi.fn();
  const controller = createAxyloController(container, { ...initialConfig, onReady });
  const chart = controller.chart!;
  expect(onReady).not.toHaveBeenCalled();
  doc.flush();
  await chart.ready;
  expect(onReady).toHaveBeenCalledExactlyOnceWith(chart);
  const figure = host.firstElementChild!;
  expect(figure.getAttribute("aria-label")).toBe("Initial");

  const options = { ...initialConfig.options, label: "Updated" };
  const update = vi.spyOn(chart, "update");
  controller.update({ ...initialConfig, options, onReady });
  doc.flush();
  expect(update).toHaveBeenCalledExactlyOnceWith(options);
  expect(controller.chart).toBe(chart);
  expect(host.firstElementChild).toBe(figure);
  expect(figure.getAttribute("aria-label")).toBe("Updated");
  expect(onReady).toHaveBeenCalledTimes(1);
  controller.destroy();
});

test("resizes in place through config and the imperative method", async () => {
  const { doc, host, container } = fixture();
  const controller = createAxyloController(container, initialConfig);
  const chart = controller.chart!;
  const resize = vi.spyOn(chart, "resize");
  doc.flush();
  await chart.ready;
  const svg = host.firstElementChild!.children[1]!.firstElementChild!;
  expect(svg.getAttribute("viewBox")).toBe("0 0 640 360");

  controller.update({ ...initialConfig, size: { ...initialConfig.size } });
  expect(resize).not.toHaveBeenCalled();
  controller.update({ ...initialConfig, size: { width: 600, height: 320 } });
  doc.flush();
  expect(resize).toHaveBeenLastCalledWith(600, 320);
  expect(svg.getAttribute("viewBox")).toBe("0 0 600 320");
  controller.resize(500, 300);
  doc.flush();
  expect(svg.getAttribute("viewBox")).toBe("0 0 500 300");
  controller.update({ ...initialConfig, size: undefined });
  doc.flush();
  expect(resize).toHaveBeenLastCalledWith(undefined, undefined);
  expect(svg.getAttribute("viewBox")).toBe("0 0 480 270");
  controller.resize(450);
  doc.flush();
  expect(svg.getAttribute("viewBox")).toBe("0 0 450 270");
  expect(controller.chart).toBe(chart);
  controller.destroy();
});

test("disposes each old mount when driver, features, theme, or focusable changes", async () => {
  const { doc, host, container } = fixture();
  const cleanup = vi.fn();
  const setup = vi.fn(() => cleanup);
  const feature = { id: "lifecycle", setup };
  const config = { ...initialConfig, features: [feature] };
  const controller = createAxyloController(container, config);
  const theme = {
    element: container,
    read: () => ({ values: {}, forcedColors: false }),
    invalidate() {},
  };
  const withDriver = { ...config, driver: { ...lineDriver } };
  const withFeatures = { ...withDriver, features: [feature] };
  const withTheme = { ...withFeatures, theme };
  const changes = [withDriver, withFeatures, withTheme, { ...withTheme, focusable: false }];

  doc.flush();
  for (const [index, next] of changes.entries()) {
    const oldChart = controller.chart!;
    const oldFigure = host.firstElementChild;
    controller.update(next);
    expect(cleanup).toHaveBeenCalledTimes(index + 1);
    expect(setup).toHaveBeenCalledTimes(index + 2);
    expect(controller.chart).not.toBe(oldChart);
    expect(host.children).toEqual([]);
    doc.flush();
    await controller.chart!.ready;
    expect(host.children).toHaveLength(1);
    expect(host.firstElementChild).not.toBe(oldFigure);
  }
  const svg = host.firstElementChild!.children[1]!.firstElementChild!;
  expect(svg.getAttribute("tabindex")).toBeNull();
  controller.destroy();
  controller.destroy();
  controller.resize(700, 400);
  controller.update(config);
  expect(cleanup).toHaveBeenCalledTimes(5);
  expect(controller.chart).toBeNull();
  expect(host.children).toEqual([]);
});

test("swaps, adds, and removes event callbacks without subscribing again", async () => {
  const { doc, container } = fixture();
  const subscriptions = vi.fn();
  const unsubscribes = vi.fn();
  const config = {
    ...initialConfig,
    features: [{
      id: "subscriptions",
      setup({ chart }: { chart: Pick<ShellChartBase<never, unknown>, "on"> }) {
        const on = chart.on;
        vi.spyOn(chart, "on").mockImplementation((event, listener) => {
          subscriptions(event);
          const stop = on(event, listener);
          return () => {
            unsubscribes(event);
            stop();
          };
        });
      },
    }],
  };
  const firstFocus = vi.fn();
  const nextFocus = vi.fn();
  const resize = vi.fn();
  const controller = createAxyloController(container, { ...config, events: { focus: firstFocus } });
  const chart = controller.chart!;
  doc.flush();
  await chart.ready;
  chart.focus(0);
  expect(firstFocus).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ index: 0 }));
  expect(subscriptions).toHaveBeenCalledTimes(7);

  controller.update({ ...config, events: { focus: nextFocus, resize } });
  expect(controller.chart).toBe(chart);
  chart.focus(1);
  controller.resize(500, 300);
  expect(firstFocus).toHaveBeenCalledTimes(1);
  expect(nextFocus).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ index: 1 }));
  expect(resize).toHaveBeenCalledExactlyOnceWith(null);
  controller.update(config);
  chart.focus(2);
  expect(nextFocus).toHaveBeenCalledTimes(1);
  expect(subscriptions).toHaveBeenCalledTimes(7);
  expect(unsubscribes).not.toHaveBeenCalled();
  controller.destroy();
  expect(unsubscribes).toHaveBeenCalledTimes(7);
});

test("only calls the current onReady callback for the active mount", async () => {
  const { doc, container } = fixture();
  const stale = vi.fn();
  const current = vi.fn();
  const controller = createAxyloController(container, { ...initialConfig, onReady: stale });
  const replaced = controller.chart!;
  controller.update({ ...initialConfig, focusable: false, onReady: stale });
  controller.update({ ...initialConfig, focusable: false, onReady: current });
  const chart = controller.chart!;
  doc.flush();
  await expect(replaced.ready).rejects.toThrow("destroyed before ready");
  await chart.ready;
  expect(stale).not.toHaveBeenCalled();
  expect(current).toHaveBeenCalledExactlyOnceWith(chart);

  controller.update({ ...initialConfig, onReady: stale });
  const destroyed = controller.chart!;
  controller.destroy();
  doc.flush();
  await expect(destroyed.ready).rejects.toThrow("destroyed before ready");
  expect(stale).not.toHaveBeenCalled();
  expect(controller.chart).toBeNull();
});

test.each([
  { hydrate: undefined, restoresFocus: true },
  { hydrate: false, restoresFocus: false },
])("respects the hydration setting $hydrate", async ({ hydrate, restoresFocus }) => {
  const { doc, host, container } = fixture();
  const serverFigure = doc.createElement("figure");
  serverFigure.setAttribute("data-axylo-ssr", "1");
  host.append(serverFigure);
  serverFigure.focus();

  const controller = createAxyloController(container, { ...initialConfig, hydrate });
  expect(host.firstElementChild).toBe(serverFigure);
  doc.flush();
  await controller.chart!.ready;
  const liveSvg = host.firstElementChild!.children[1]!.firstElementChild;
  expect(host.children).toHaveLength(1);
  expect(host.firstElementChild).not.toBe(serverFigure);
  expect(doc.activeElement).toBe(restoresFocus ? liveSvg : doc.body);
  controller.destroy();
});
