// Spec I3: the wheel zooms, but "browser zoom and page scrolling are not intercepted". A wheel event has two
// axes; only the vertical one is a zoom gesture. Shift+wheel (Chrome and Firefox report it as deltaX with
// deltaY 0) and a sideways trackpad swipe are horizontal scrolls: they must leave the domain alone and must
// not be cancelled, so the page or a scrolling dashboard row under the chart still moves.
import { describe, expect, it, vi } from "vitest";
import { zoom } from "../src/features/zoom.js";

type WheelFields = { readonly deltaX?: number; readonly deltaY?: number; readonly clientX: number };

async function mountZoom() {
  const element = new EventTarget();
  const svg = Object.assign(new EventTarget(), {
    getBoundingClientRect: () => ({ left: 0, width: 100, height: 100 }),
    ownerDocument: { activeElement: null, defaultView: null },
  });
  const ready = Promise.resolve();
  const viewFast = vi.fn((_domain: readonly [number, number]) => true);
  const feature = zoom({ factor: 2 }).setup({
    chart: { ready, update: vi.fn() },
    element: element as HTMLElement,
    svg: svg as unknown as SVGSVGElement,
    options: () => ({ xDomain: [0, 100] }),
    viewFast,
  });
  await ready;
  /** True when the event was left to the browser (not cancelled), as `dispatchEvent` reports it. */
  const wheel = (fields: WheelFields): boolean =>
    svg.dispatchEvent(Object.assign(new Event("wheel", { cancelable: true }), fields));
  const cleanup = (): void => {
    if (feature && typeof feature !== "function") feature.cleanup?.();
  };
  return { viewFast, wheel, cleanup };
}

describe("zoom: a horizontal wheel gesture is a scroll, not a zoom", () => {
  it.each([
    ["Shift+wheel towards the end", { deltaX: 100, deltaY: 0, clientX: 50 }],
    ["Shift+wheel towards the start", { deltaX: -100, deltaY: 0, clientX: 50 }],
    ["a sideways swipe with a pixel of downward jitter", { deltaX: 40, deltaY: 1, clientX: 50 }],
    ["a sideways swipe with a pixel of upward jitter", { deltaX: -40, deltaY: -1, clientX: 50 }],
  ] as const)("%s leaves the domain alone and is not cancelled", async (_name, fields) => {
    const { viewFast, wheel, cleanup } = await mountZoom();
    expect(wheel(fields)).toBe(true);
    expect(viewFast).not.toHaveBeenCalled();
    cleanup();
  });

  it("a vertical wheel still zooms about the pointer, with or without sideways jitter", async () => {
    const { viewFast, wheel, cleanup } = await mountZoom();
    // Pointer at the middle of [0, 100], factor 2: up halves the span, down doubles it back.
    expect(wheel({ deltaY: -100, clientX: 50 })).toBe(false);
    expect(wheel({ deltaX: 3, deltaY: 100, clientX: 50 })).toBe(false);
    expect(wheel({ deltaX: 0, deltaY: -100, clientX: 50 })).toBe(false);
    expect(viewFast.mock.calls).toEqual([[[25, 75]], [[0, 100]], [[25, 75]]]);
    cleanup();
  });
});
