import { expect, it } from "vitest";
import { hoverCanvas } from "../src/defaults/hover-canvas";
import type { MountRecord } from "../src/shell/runtime";

type Call = [string, ...unknown[]];

class Context {
  readonly calls: Call[] = [];
  constructor(readonly canvas: Canvas) {}
  measureText(text: string) {
    this.calls.push(["measureText", text]);
    return { width: text.length * 7 };
  }
  roundRect(...args: number[]) {
    this.calls.push(["roundRect", ...args]);
  }
  drawImage(...args: unknown[]) {
    this.calls.push(["drawImage", ...args.slice(1)]);
  }
  setTransform(...args: number[]) {
    this.calls.push(["setTransform", ...args]);
  }
  fill() {
    this.calls.push(["fill", (this as unknown as { shadowBlur?: number }).shadowBlur ?? 0]);
  }
  beginPath() {}
  moveTo() {}
  lineTo() {}
  arc() {}
  stroke() {}
  clearRect() {}
  fillText() {}
}

class Canvas {
  width = 0;
  height = 0;
  className = "";
  style = { cssText: "", width: "", height: "" };
  context: Context | null;
  constructor(supported: boolean) {
    this.context = supported ? new Context(this) : null;
  }
  getContext() {
    return this.context;
  }
  setAttribute() {}
  remove() {}
}

function setup(offscreen: boolean) {
  const theme = { backgroundColor: "rgb(255, 255, 255)", ratio: 1 };
  const canvases: Canvas[] = [];
  const probe = { className: "", style: { cssText: "", color: "" }, remove() {} };
  const doc = {
    createElement(name: string) {
      if (name === "div") return probe;
      // The first canvas is the visible overlay; later ones are offscreen sprites.
      const canvas = new Canvas(canvases.length === 0 || offscreen);
      canvases.push(canvas);
      return canvas;
    },
    defaultView: {
      get devicePixelRatio() {
        return theme.ratio;
      },
      matchMedia: () => ({ matches: false }),
      getComputedStyle: () => ({
        color: "rgb(0, 0, 0)",
        backgroundColor: theme.backgroundColor,
        backgroundImage: "none",
        borderTopColor: "rgb(200, 200, 200)",
        stroke: "rgb(95, 100, 112)",
        fill: "rgb(255, 255, 255)",
        fontFamily: "sans-serif",
        fontSize: "12px",
        direction: "ltr",
        lineHeight: "18px",
      }),
    },
  };
  const stage = { matches: () => true, append() {} };
  const inner = {
    svg: { ownerDocument: doc, parentElement: stage },
    state: () => ({}),
    driver: {
      hoverColumn: () => ({ x: 100, top: 10, height: 200, dots: [] }),
    },
  } as unknown as MountRecord;
  const rows = [
    { index: 0, seriesIndex: 0, name: "Alpha", value: "12.5", color: "#1f77b4" },
    { index: 0, seriesIndex: 1, name: "Beta", value: "-3", color: "#d62728" },
  ];
  const overlay = hoverCanvas(inner)!;
  return {
    canvases,
    theme,
    clear: () => overlay.clear(),
    move: (px: number) => overlay.paint("Jan", rows as never, px, 80, 600, 300),
  };
}

it("blits one cached shadow card per size and theme instead of blurring on every move", () => {
  const { canvases, theme, clear, move } = setup(true);
  expect(move(50)).toBe(true);
  expect(move(60)).toBe(true);
  expect(move(70)).toBe(true);
  const [visible, sprite] = canvases as [Canvas, Canvas];
  expect(canvases).toHaveLength(2);
  const draws = visible.context!.calls.filter(([name]) => name === "drawImage");
  expect(draws).toHaveLength(3);
  // The card sits beside the pointer with the blur margins around it: 18px sides, 14px above, 24px below.
  const box = sprite.context!.calls.find(([name]) => name === "roundRect")!;
  const [, , , w, h] = box as [string, number, number, number, number];
  expect(box).toEqual(["roundRect", 18, 14, w, h, 10]);
  expect(draws[0]).toEqual(["drawImage", 50 + 12 - 18, 80 + 12 - 14, w + 36, h + 38]);
  expect(sprite.context!.calls.filter(([name]) => name === "fill")).toEqual([["fill", 12]]);
  expect(visible.context!.calls.some(([name]) => name === "roundRect")).toBe(false);

  // The runtime clears the overlay when the theme changes, which re-reads the tooltip style.
  theme.backgroundColor = "rgb(20, 20, 20)";
  clear();
  move(80);
  expect(sprite.context!.calls.filter(([name]) => name === "roundRect")).toHaveLength(2);

  theme.ratio = 2;
  move(90);
  expect(sprite.width).toBe((w + 36) * 2);
  expect(sprite.context!.calls.filter(([name]) => name === "roundRect")).toHaveLength(3);
  expect(visible.context!.calls.filter(([name]) => name === "drawImage").at(-1)).toEqual([
    "drawImage",
    90 + 12 - 18,
    80 + 12 - 14,
    w + 36,
    h + 38,
  ]);
});

it("declines to the native readout when no offscreen context is available", () => {
  const { canvases, move } = setup(false);
  expect(move(50)).toBe(false);
  expect(canvases[0]!.context!.calls.some(([name]) => name === "drawImage")).toBe(false);
});
