import { expect, it, vi } from "vitest";
import { zoom } from "../src/features/zoom.js";

it("zooms with the keyboard and unmodified wheel only while the shadow SVG has focus", async () => {
  const root = { activeElement: new EventTarget() };
  const hostElement = new EventTarget();
  const svg = Object.assign(new EventTarget(), {
    getRootNode: () => root,
    getBoundingClientRect: () => ({ left: 0, width: 100, height: 100 }),
    ownerDocument: { activeElement: hostElement, defaultView: null },
  });
  const ready = Promise.resolve();
  const viewFast = vi.fn(() => true);
  const feature = zoom({ requireModifier: true, factor: 2 }).setup({
    chart: { ready, update: vi.fn() },
    element: hostElement as HTMLElement,
    svg: svg as unknown as SVGSVGElement,
    options: () => ({ xDomain: [0, 100] }),
    viewFast,
  });
  await ready;
  for (const [type, fields] of [
    ["keydown", { key: "+" }],
    ["wheel", { deltaY: -1, clientX: 50 }],
  ] as const) {
    const send = () =>
      svg.dispatchEvent(Object.assign(new Event(type, { cancelable: true }), fields));
    root.activeElement = hostElement;
    expect(send()).toBe(true);
    root.activeElement = svg;
    expect(send()).toBe(false);
  }
  expect(viewFast.mock.calls).toEqual([[[25, 75]], [[37.5, 62.5]]]);
  if (feature && typeof feature !== "function") feature.cleanup?.();
});
