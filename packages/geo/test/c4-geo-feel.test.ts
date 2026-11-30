import type { ChartDriver, RenderEnv } from "axylo/shell";
import { expect, it } from "vitest";
import { geoBubbleDriver } from "../src/bubble.js";
import { choroplethDriver } from "../src/choropleth.js";
import { geoFlowDriver } from "../src/flow.js";
import type { GeoJSONFeatureCollection } from "../src/topology.js";

const env: RenderEnv = {
  width: 616,
  height: 316,
  locale: "en",
  theme: { values: {}, forcedColors: false },
};
const topology: GeoJSONFeatureCollection = {
  type: "FeatureCollection",
  features: ["West", "East"].map((name, i) => ({
    type: "Feature",
    id: name[0]!,
    properties: { name },
    geometry: {
      type: "Polygon",
      coordinates: [
        [
          [i * 10, 0],
          [i * 10 + 10, 0],
          [i * 10 + 10, 10],
          [i * 10, 10],
          [i * 10, 0],
        ],
      ],
    },
  })),
};

class Element {
  readonly children: Element[] = [];
  readonly attrs = new Map<string, string>();
  parent: Element | null = null;
  constructor(readonly ownerDocument: Document) {}
  get lastElementChild(): Element | null {
    return this.children.at(-1) ?? null;
  }
  setAttribute(name: string, value: string) {
    this.attrs.set(name, value);
  }
  getAttribute(name: string) {
    return this.attrs.get(name) ?? null;
  }
  appendChild(node: Element) {
    node.parent = this;
    this.children.push(node);
  }
  remove() {
    const { parent } = this;
    if (parent) parent.children.splice(parent.children.indexOf(this), 1);
    this.parent = null;
  }
}
class Document {
  readonly defaultView = null;
  createElementNS() {
    return new Element(this);
  }
}

function draw<O, S, P>(driver: ChartDriver<O, S, P>, options: O) {
  const svg = new Document().createElementNS();
  const prepared = driver.prepare(options, { report() {} });
  if (!prepared.ok) throw new Error("Map rejected fixture");
  driver.measureAndRender(prepared.state, env, svg as unknown as SVGSVGElement, prepared.dirty);
  return { svg, state: prepared.state, lookup: driver.createLookup!(prepared.state) };
}

function ids(svg: Element, mark: string): (string | null)[] {
  return svg.children.flatMap((node) =>
    node.getAttribute("class") === mark ? [node.getAttribute("data-index")] : ids(node, mark),
  );
}

it("maps choropleth hover and keyboard focus to the same feature, including missing data", () => {
  const driver = choroplethDriver;
  const { svg, state, lookup } = draw(driver, {
    topology,
    projection: "identity",
    values: [34, null],
  });
  expect(ids(svg, "axylo-geo-bin")).toEqual(["0"]);
  expect(ids(svg, "axylo-geo-missing")).toEqual(["1"]);
  // The inner plot is 600x300. Each 10x10 degree region occupies one 300x300 half.
  expect(lookup.hit(158, 158)?.index).toBe(0);
  expect(lookup.hit(458, 158)?.index).toBe(1);
  expect(driver.navigate(state, 0, "ArrowRight")).toBe(1);
  expect(driver.focusCoords!(state, 0)).toEqual({ x: 8, y: 8, width: 300, height: 300 });
  expect(driver.focusCoords!(state, 1)).toEqual({ x: 308, y: 8, width: 300, height: 300 });
  expect(driver.readPoint(state, 0)?.text).toBe("West (W): 34.");
  expect(driver.readPoint(state, 1)?.text).toBe("East (E): No data.");
  expect(driver.focusCoords!(state, -1)).toBeNull();

  const batched = draw(driver, { topology, projection: "identity", values: [1, 2], bins: 1 });
  expect(ids(batched.svg, "axylo-geo-bin")).toEqual([null]);
  expect(batched.lookup.hit(458, 158)?.index).toBe(1);
});

it("outlines an irregular region and its hole inside a batched fill path", () => {
  const [west, east] = topology.features;
  const { svg, state, lookup } = draw(choroplethDriver, {
    topology: {
      type: "FeatureCollection",
      features: [
        {
          ...west!,
          geometry: {
            type: "Polygon",
            coordinates: [
              [
                [0, 0],
                [10, 0],
                [10, 10],
                [0, 0],
              ],
              [
                [5, 2],
                [6, 3],
                [7, 2],
                [5, 2],
              ],
            ],
          },
        },
        east!,
      ],
    },
    projection: "identity",
    simplifyTolerance: 0,
    values: [34, 20],
    bins: 1,
  });
  const path = svg.children[0]!.children.find(
    (node) => node.getAttribute("class") === "axylo-geo-bin",
  )!;
  expect(lookup.hit(248, 248)).toEqual({ index: 0, distance: 0 });
  const westOutline = choroplethDriver.hoverPath(state, 0);
  expect(westOutline?.match(/M/g)).toHaveLength(2);
  expect(path.getAttribute("d")).toBe(westOutline + choroplethDriver.hoverPath(state, 1)!);
  expect(choroplethDriver.hoverPath(state, -1)).toBeNull();
});

it("picks the topmost geo bubble and fits the ring to the painted disk", () => {
  const driver = geoBubbleDriver;
  const { svg, state, lookup } = draw(driver, {
    topology,
    projection: "identity",
    radiusRange: [2, 20],
    data: [
      { id: "L", name: "Large", lon: 5, lat: 5, value: 100 },
      { id: "S", name: "Small", lon: 5.1, lat: 5, value: 25 },
    ],
  });
  expect(ids(svg, "axylo-geo-bubble")).toEqual(["0", "1"]);
  expect(lookup.hit(158, 158)?.index).toBe(1);
  expect(driver.focusCoords!(state, 1)).toEqual({ x: 161, y: 158, r: 13 });
  expect(driver.readPoint(state, 1)?.text).toBe("Small (S): 25.");
  expect(driver.navigate(state, 0, "ArrowRight")).toBe(1);
  expect(driver.keyOf!(state, 1)).toBe("S");
  expect(driver.focusCoords!(state, 0.5)).toBeNull();
});

it("anchors a geo flow's hover and keyboard ring at the visible curve midpoint", () => {
  const driver = geoFlowDriver;
  const { svg, state, lookup } = draw(driver, {
    topology,
    projection: "identity",
    widthRange: [8, 8],
    curvature: 0.25,
    flows: [{ from: "W", to: "E", value: 15 }],
  });
  expect(ids(svg, "axylo-geo-flow")).toEqual(["0"]);
  // The centroids are (158,158) and (458,158). The control point is (308,233).
  const mid = { x: 308, y: 195.5, r: 7 };
  expect(driver.focusCoords!(state, 0)).toEqual(mid);
  expect(lookup.hit(mid.x, mid.y)).toEqual({ index: 0, distance: 0 });
  expect(driver.readPoint(state, 0)?.text).toBe("West to East (W->E): 15.");
  expect(driver.navigate(state, -1, "Home")).toBe(0);
  expect(driver.focusCoords!(state, 1)).toBeNull();
});
