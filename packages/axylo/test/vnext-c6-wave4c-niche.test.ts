import { describe, expect, it, vi } from "vitest";
import { funnel, funnelDriver } from "../src/charts/funnel";
import { gaugeDriver } from "../src/charts/gauge";
import { radar, radarDriver, type RadarOptions } from "../src/charts/radar";
import { sunburstDriver } from "../src/charts/sunburst";
import { treemapDriver } from "../src/charts/treemap";
import { legend } from "../src/features/chrome";
import type { ChartDriver, RenderEnv, ShellEvent } from "../src/shell/contracts";
import { DIRTY_ALL, DIRTY_DATA, DIRTY_SIZE } from "../src/shell/runtime";
import { FakeDocument, FakeElement } from "./hierarchy/fake-dom";

const SVG_NS = "http://www.w3.org/2000/svg";
class Element extends FakeElement {
  get lastElementChild() {
    return this.children.at(-1) ?? null;
  }

  get parentElement() {
    return this.parentNode;
  }

  override get id() {
    return super.id;
  }

  override set id(value: string) {
    this.setAttribute("id", value);
  }
}

class Document extends FakeDocument {
  override createElement(name: string) {
    return new Element(this, name);
  }

  override createElementNS(ns: string, name: string) {
    return new Element(this, name, ns);
  }
}

function prepared<O, S, P>(driver: ChartDriver<O, S, P>, options: O, previous?: S): S {
  const result = driver.prepare(options, { report() {} }, previous);
  if (!result.ok) throw new Error("Rejected test fixture");
  return result.state;
}

const viewport = (width: number, height: number): RenderEnv => ({
  width,
  height,
  locale: "en",
  theme: { values: {}, forcedColors: false },
});
const newSvg = () => new Document().createElementNS(SVG_NS, "svg");
const asSvg = (svg: FakeElement) => svg as unknown as SVGSVGElement;
const byClass = (root: FakeElement, name: string) =>
  root.all((el) => el.getAttribute("class")?.split(" ").includes(name) === true);
const byIndex = (root: FakeElement, index: number) =>
  root.find((el) => el.getAttribute("data-index") === String(index))!;
const number = (el: FakeElement, key: string) => Number(el.getAttribute(key));
const xy = (el: FakeElement, x = "x", y = "y") => [number(el, x), number(el, y)] as const;
const points = (el: FakeElement) =>
  el
    .getAttribute("points")!
    .split(" ")
    .map((pair) => pair.split(",").map(Number));
const names = ["North", "East", "South", "West"];
const radarOptions: RadarOptions = {
  axes: names.map((name) => ({ name, max: 100 })),
  series: [
    { name: "Actual", values: new Float64Array([50, 75, 25, 100]) },
    { name: "Planned", values: new Float64Array([20, NaN, 130, 50]) },
  ],
};

describe("Wave 4C niche chart geometry", () => {
  it("keeps Radar outlines, dots, focus and lookup in the same coordinate system across a resize", () => {
    const state = prepared(radarDriver, radarOptions),
      svg = newSvg();
    radarDriver.measureAndRender(state, viewport(640, 300), asSvg(svg), DIRTY_ALL);
    const firstHit = radarDriver.createLookup!(state);

    for (const [width, height] of [
      [640, 300],
      [480, 240],
    ] as const) {
      radarDriver.measureAndRender(state, viewport(width, height), asSvg(svg), DIRTY_SIZE);
      const cx = width / 2,
        cy = height / 2,
        radius = cy - 28;
      const outlines = byClass(svg, "axylo-area"),
        dots = byClass(svg, "axylo-point");
      const at = (turns: number, share: number) => {
        const angle = turns * (2 * Math.PI),
          r = share * radius;
        return [cx + Math.sin(angle) * r, cy - Math.cos(angle) * r] as const;
      };
      const expected = [at(0, 0.5), at(0.25, 0.75), at(0.5, 0.25), at(0.75, 1)];
      expect(outlines.map((el) => [el.tagName, el.getAttribute("data-series")])).toEqual([
        ["polygon", "0"],
        ["path", "1"],
      ]);
      expect(points(outlines[0]!)).toEqual(expected);
      expect(outlines[1]!.getAttribute("d")).toBe(
        `M${at(0, 0.2).join(",")}M${at(0.5, 1).join(",")}L${at(0.75, 0.5).join(",")}`,
      );
      expect(dots.map((el) => Number(el.getAttribute("data-index")))).toEqual([0, 1, 2, 3, 4, 7]);

      const lookup = radarDriver.createLookup!(state);
      for (const [i, [x, y]] of expected.entries()) {
        expect(xy(byIndex(svg, i), "cx", "cy")).toEqual([x, y]);
        expect(radarDriver.focusCoords!(state, i)).toEqual({ x, y, r: 5 });
        expect(lookup.hit(x, y)).toEqual({ index: i, distance: 0 });
      }
      expect(radarDriver.focusCoords!(state, 5)).toBeNull();
      expect(radarDriver.focusCoords!(state, 6)).toEqual({ x: cx, y: cy + radius, r: 5 });
      expect(lookup.hit(cx, cy + radius)).toBeNull();
      const labels = byClass(svg, "axylo-axis-label");
      expect(labels.map((label) => label.textContent)).toEqual(names);
      expect(labels.map((label) => label.getAttribute("text-anchor"))).toEqual([
        "middle",
        "start",
        "middle",
        "end",
      ]);
      expect(xy(labels[0]!)).toEqual([cx, 14]);
      expect(xy(labels[2]!)).toEqual([cx, height - 14]);
    }
    expect(firstHit.hit(320, 89)).toEqual({ index: 0, distance: 0 });
    expect(radarDriver.createLookup!(state).hit(320, 89)).toBeNull();
  });

  it("keeps the Funnel group centered and leaders attached to the tapered stages after resizing", () => {
    const state = prepared(funnelDriver, {
      stages: [
        { name: "Lead", value: 80, color: "#125" },
        { name: "Sale", value: 40, color: "#951" },
      ],
    });
    const svg = newSvg();
    for (const [width, height, dirty] of [
      [640, 300, DIRTY_ALL],
      [580, 240, DIRTY_SIZE],
    ] as const) {
      funnelDriver.measureAndRender(state, viewport(width, height), asSvg(svg), dirty);
      const { left, top, width: w, height: h } = state.plot!;
      const cx = left + w / 2;
      expect(left * 2 + w + 16 + (16 * 6.8 + 16)).toBeCloseTo(width);
      const lookup = funnelDriver.createLookup!(state);
      for (const [i, topFraction, bottomFraction] of [
        [0, 1, 0.5],
        [1, 0.5, 0.275],
      ] as const) {
        const [stage, leader, anchor, label] = svg.all(
          (el) => el.getAttribute("data-series") === String(i),
        );
        expect([stage!.tagName, leader!.tagName, anchor!.tagName, label!.tagName]).toEqual([
          "polygon",
          "line",
          "circle",
          "text",
        ]);
        const a = top + (h * i) / 2,
          b = a + h / 2,
          y = (a + b) / 2;
        expect(points(stage!)).toEqual([
          [cx - (w * topFraction) / 2, a],
          [cx + (w * topFraction) / 2, a],
          [cx + (w * bottomFraction) / 2, b],
          [cx - (w * bottomFraction) / 2, b],
        ]);
        expect(stage!.getAttribute("stroke-width")).toBe("1.5");
        expect(leader!.getAttribute("stroke")).toBe(stage!.getAttribute("fill"));
        expect(anchor!.getAttribute("fill")).toBe(stage!.getAttribute("fill"));
        const x = cx + (w * (topFraction + bottomFraction)) / 4 + 2;
        expect(number(leader!, "x1")).toBeCloseTo(x);
        expect(xy(anchor!, "cx", "cy")).toEqual(xy(leader!, "x1", "y1"));
        expect(xy(leader!, "x2", "y2")).toEqual([number(label!, "x") - 5, y]);
        expect(funnelDriver.focusCoords!(state, i)).toEqual({ x: cx, y, r: 5 });
        expect(lookup.hit(cx, y)).toEqual({ index: i, distance: 0 });
      }
    }
  });

  it("follows accepted Funnel text paint and keeps the literal WCAG ink when contrast-color is unavailable", () => {
    const svg = newSvg();
    const state = prepared(funnelDriver, {
      stages: [{ name: "Sale", value: 100, color: "#767676" }],
      labelMode: "inside",
    });
    vi.stubGlobal("CSS", { supports: () => false });
    try {
      funnelDriver.measureAndRender(state, viewport(640, 300), asSvg(svg), DIRTY_ALL);
      // #767676 has contrast just above 4.5:1 against white.
      expect(byClass(svg, "axylo-slice-label")[0]!.getAttribute("fill")).toBe("#ffffff");
      vi.stubGlobal("CSS", {
        supports: (property: string, value: string) =>
          property === "color" && value === "contrast-color(#767676)",
      });
      funnelDriver.measureAndRender(state, viewport(650, 310), asSvg(svg), DIRTY_SIZE);
      expect(byClass(svg, "axylo-slice-label")[0]!.getAttribute("fill")).toBe(
        "contrast-color(#767676)",
      );
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("keeps the studio Gauge marks and counterweight hit after resizing a narrow sweep", () => {
    const state = prepared(gaugeDriver, {
      value: 50,
      unit: "%",
      target: 80,
      startAngle: -Math.PI / 12,
      endAngle: Math.PI / 12,
    });
    const svg = newSvg();
    for (const [size, labels, majorCount, dirty] of [
      [120, ["0"], 3, DIRTY_ALL],
      [200, ["0", "100"], 5, DIRTY_SIZE],
    ] as const) {
      gaugeDriver.measureAndRender(state, viewport(size, size), asSvg(svg), dirty);
      expect(byClass(svg, "axylo-track")[0]!.getAttribute("stroke-linecap")).toBe("round");
      expect(byClass(svg, "axylo-arc")[0]!.getAttribute("stroke-linecap")).toBe("round");
      expect(byClass(svg, "axylo-tick").map((el) => el.textContent)).toEqual(labels);
      const major = byClass(svg, "axylo-gauge-ticks-major"),
        minor = byClass(svg, "axylo-gauge-ticks-minor");
      expect(major).toHaveLength(1);
      expect(minor).toHaveLength(1);
      expect(major[0]!.getAttribute("d")!.match(/M/g)).toHaveLength(majorCount);
      expect(minor[0]!.getAttribute("d")).toBe("");
      // A ±15° sweep inks only the top of the circle, so the depth below the hub is the readout's
      // reserve −cos(2.42) ≈ 0.75R. A square box is then width-bound (R = size/2 − 14, as before) and
      // the spare height centres the dial, dropping the hub (1 + cos 2.42)R/2 = cos²(1.21)·R below the box centre.
      const c = size / 2,
        r = c - 14,
        cy = c + Math.cos(2.42 / 2) ** 2 * r;
      const [tip, shoulder, tail] = points(byClass(svg, "axylo-needle")[0]!);
      expect(tip).toEqual([c, cy - (r - Math.max(5, r * 0.14) - 6)]);
      expect(shoulder).toEqual([c + Math.max(2.5, r * 0.032), cy]);
      expect(tail).toEqual([c, cy + r * 0.12]);
      expect(xy(byClass(svg, "axylo-gauge-hub")[0]!, "cx", "cy")).toEqual([c, cy]);
      expect(byClass(svg, "axylo-value")[0]!.textContent).toBe(size < 200 ? "50 %" : "50");
      expect(gaugeDriver.createLookup!(state).hit(tail![0]!, tail![1]!)).toMatchObject({
        index: 0,
      });
    }
  });
});

async function resize(
  chart: {
    resize(w: number, h: number): void;
    on(event: ShellEvent, listener: () => void): () => void;
  },
  width: number,
  height: number,
) {
  await new Promise<void>((resolve) => {
    const off = chart.on("render", () => {
      off();
      resolve();
    });
    chart.resize(width, height);
  });
}

describe("Wave 4C legend visibility", () => {
  const setups = [
    {
      name: "Radar",
      mount: (target: HTMLElement) =>
        radar(target, radarOptions, { size: { width: 640, height: 300 }, features: [legend()] }),
      hiddenTags: ["polygon", "circle", "circle", "circle", "circle"],
      nextIndex: 4,
    },
    {
      name: "Funnel",
      mount: (target: HTMLElement) =>
        funnel(
          target,
          {
            stages: [
              { name: "Lead", value: 80 },
              { name: "Sale", value: 40 },
            ],
          },
          { size: { width: 640, height: 300 }, features: [legend()] },
        ),
      hiddenTags: ["polygon", "line", "circle", "text"],
      nextIndex: 1,
    },
  ] as const;

  it.each(setups)(
    "$name reapplies display and keyboard visibility after a real shell resize",
    async ({ mount, hiddenTags, nextIndex }) => {
      const host = new Document().createElement("div");
      const chart = mount(host as unknown as HTMLElement);
      try {
        await chart.ready;
        const svg = byClass(host, "axylo-svg")[0]!;
        const hidden = () => svg.all((el) => el.getAttribute("data-series") === "0");
        chart.legend.setVisible(0, false);
        expect(hidden().map((el) => el.getAttribute("display"))).toEqual(
          hiddenTags.map(() => "none"),
        );
        await resize(chart, 500, 250);
        expect(svg.getAttribute("viewBox")).toBe("0 0 500 250");
        expect(hidden().map((el) => el.tagName)).toEqual(hiddenTags);
        expect(hidden().map((el) => el.getAttribute("display"))).toEqual(
          hiddenTags.map(() => "none"),
        );
        expect(
          svg
            .all((el) => el.getAttribute("data-series") === "1")
            .every((el) => !el.hasAttribute("display")),
        ).toBe(true);
        chart.focus(0);
        expect(chart.readout()!.index).toBe(nextIndex);
        chart.legend.setVisible(0, true);
        expect(hidden().every((el) => !el.hasAttribute("display"))).toBe(true);
      } finally {
        chart.destroy();
      }
    },
  );
});

describe("Wave 4C hierarchy labels", () => {
  it("keeps Treemap branch headers, leaf centers and per-root colors across resize and drill", () => {
    const state = prepared(treemapDriver, {
      data: {
        label: "Root",
        children: [
          { label: "First group", children: [{ label: "First leaf", value: 1 }] },
          { label: "Second group", children: [{ label: "Second leaf", value: 1 }] },
        ],
      },
    });
    const svg = newSvg();
    const fill = (i: number) => byIndex(svg, i).getAttribute("fill");
    for (const [w, h, dirty] of [
      [640, 360, DIRTY_ALL],
      [400, 440, DIRTY_SIZE],
    ] as const) {
      treemapDriver.measureAndRender(state, viewport(w, h), asSvg(svg), dirty);
      const labels = byClass(svg, "axylo-tile-label");
      expect(labels.map((el) => el.textContent)).toEqual([
        "First group",
        "First leaf",
        "Second group",
        "Second leaf",
      ]);
      const [header, leaf] = labels,
        branch = byIndex(svg, 1),
        tile = byIndex(svg, 2);
      expect([header!.getAttribute("text-anchor"), header!.getAttribute("font-weight")]).toEqual([
        "start",
        "600",
      ]);
      expect(xy(header!)).toEqual([number(branch, "x") + 4, number(branch, "y") + 8.5]);
      expect(leaf!.getAttribute("text-anchor")).toBe("middle");
      const x = number(tile, "x") + number(tile, "width") / 2,
        y = number(tile, "y") + number(tile, "height") / 2;
      expect(xy(leaf!)).toEqual([x, y]);
      expect(treemapDriver.createLookup!(state).hit(x, y)?.index).toBe(2);
      expect(fill(4)).toContain("--axylo-series-2");
    }
    expect(treemapDriver.navigate(state, 3, "Enter")).toMatchObject({ rootChanged: true });
    treemapDriver.measureAndRender(state, viewport(400, 440), asSvg(svg), DIRTY_DATA);
    expect(byClass(svg, "axylo-tile-label").map((el) => el.textContent)).toEqual(["Second leaf"]);
    expect(fill(4)).toContain("--axylo-series-1");
    expect(treemapDriver.focusCoords!(state, 2)).toBeNull();
    expect(treemapDriver.createLookup!(state).hit(200, 220)?.index).toBe(4);
    expect(treemapDriver.navigate(state, 4, "Escape")).toMatchObject({ rootChanged: true });
    treemapDriver.measureAndRender(state, viewport(400, 440), asSvg(svg), DIRTY_DATA);
    expect(fill(4)).toContain("--axylo-series-2");
  });

  it("keeps Sunburst root, tangent and spoke labels upright and aligned with hits after resizing", () => {
    const state = prepared(sunburstDriver, {
      data: {
        label: "Root",
        children: [
          { label: "Wide", value: 9 },
          { label: "Narrow", value: 1 },
        ],
      },
    });
    const svg = newSvg();
    for (const [w, h, dirty] of [
      [600, 400, DIRTY_ALL],
      [500, 260, DIRTY_SIZE],
    ] as const) {
      sunburstDriver.measureAndRender(state, viewport(w, h), asSvg(svg), dirty);
      const cx = w / 2,
        cy = h / 2;
      const labels = byClass(svg, "axylo-arc-label");
      expect(labels.map((el) => el.textContent)).toEqual(["Root", "Wide", "Narrow"]);
      expect(xy(labels[0]!)).toEqual([cx, cy]);
      expect(labels[0]!.getAttribute("transform")).toBeNull();
      const lookup = sunburstDriver.createLookup!(state);
      for (const [i, angle, rotation] of [
        [1, 0.9 * Math.PI, -18],
        [2, 1.9 * Math.PI, 72],
      ] as const) {
        const [x, y] = xy(labels[i]!);
        expect(x).toBeCloseTo(cx + Math.sin(angle) * cy * 0.75);
        expect(y).toBeCloseTo(cy - Math.cos(angle) * cy * 0.75);
        expect(labels[i]!.getAttribute("transform")).toBe(
          `rotate(${rotation} ${+x.toFixed(2)} ${+y.toFixed(2)})`,
        );
        expect(sunburstDriver.focusCoords!(state, i)).toEqual({ x, y, r: 6 });
        expect(lookup.hit(x, y)).toEqual({ index: i, distance: 0 });
      }
    }
  });

  it("drops Sunburst focus geometry when a resized sector falls below the drawable arc length", () => {
    const state = prepared(sunburstDriver, {
      data: {
        label: "Root",
        children: [
          { label: "Large", value: 1000 },
          { label: "Small", value: 1 },
        ],
      },
    });
    const svg = newSvg();
    sunburstDriver.measureAndRender(state, viewport(200, 200), asSvg(svg), DIRTY_ALL);
    const focus = sunburstDriver.focusCoords!(state, 2)!;
    expect(focus).not.toBeNull();
    expect(sunburstDriver.createLookup!(state).hit(focus.x, focus.y)?.index).toBe(2);

    // Its angle is 2π / 1001. The outside edge spans 0.63 px at radius 100 and 0.38 px at radius 60.
    sunburstDriver.measureAndRender(state, viewport(120, 120), asSvg(svg), DIRTY_SIZE);
    expect(svg.find((el) => el.getAttribute("data-index") === "2")).toBeNull();
    expect(sunburstDriver.focusCoords!(state, 2)).toBeNull();
    expect(sunburstDriver.createLookup!(state).hit(focus.x * 0.6, focus.y * 0.6)).toBeNull();
  });

  it.each([treemapDriver, sunburstDriver])(
    "$kind switches to label-free compound paths only above 200 nodes",
    (driver) => {
      const options = (count: number) => ({
        data: {
          label: "Root",
          children: Array.from({ length: count - 1 }, (_, i) => ({
            label: `Leaf ${i + 1}`,
            value: 1,
          })),
        },
      });
      const svg = newSvg(),
        env = viewport(1600, 1600);
      const sparse = prepared(driver, options(200));
      driver.measureAndRender(sparse, env, asSvg(svg), DIRTY_ALL);
      expect(svg.all((el) => el.hasAttribute("data-index"))).toHaveLength(200);
      expect(byClass(svg, "axylo-slice-label").length).toBeGreaterThan(0);

      const dense = prepared(driver, options(201), sparse);
      driver.measureAndRender(dense, env, asSvg(svg), DIRTY_DATA);
      expect(svg.all((el) => el.tagName === "path")).toHaveLength(7);
      expect(svg.all((el) => el.hasAttribute("data-index") || el.tagName === "text")).toHaveLength(
        0,
      );
    },
  );
});
