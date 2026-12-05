import fc from "fast-check";
import { describe, expect, it, vi } from "vitest";
import { graphDriver } from "../src/charts/graph.js";
import { sunburstDriver } from "../src/charts/sunburst.js";
import { treeDriver } from "../src/charts/tree.js";
import { treemapDriver } from "../src/charts/treemap.js";
import { bar } from "../src/charts/bar.js";
import { line } from "../src/charts/line.js";
import { zoom } from "../src/features/zoom.js";
import { mount, type ChartDriver } from "../src/shell/index.js";
import { internalsOf } from "../src/shell/runtime.js";
import { syncCharts } from "../src/sync.js";

// A runtime specifier keeps @axylo/ssr sources out of this package's tsc program (rootDir is packages/axylo).
const fixturePath = "../../ssr/test/hydration-dom";
interface Node {
  readonly localName: string;
  readonly children: Node[];
  readonly textContent: string;
  clientWidth: number;
  clientHeight: number;
  append(child: Node): void;
  getAttribute(name: string): string | null;
  attrEntries(): Iterable<[string, string]>;
}
interface Fixture {
  readonly body: Node;
  createElement(tag: string): Node;
  /** Runs the frames the charts scheduled. */
  flush(): void;
}
const { DocumentFixture } = (await import(/* @vite-ignore */ fixturePath)) as {
  DocumentFixture: new () => Fixture;
};

const size = { width: 640, height: 360 };
function hostIn(doc: Fixture): { node: Node; element: HTMLElement } {
  const node = doc.createElement("div");
  node.clientWidth = size.width;
  node.clientHeight = size.height;
  doc.body.append(node);
  return { node, element: node as unknown as HTMLElement };
}
const xDomainOf = (chart: object) => internalsOf(chart)!.host.geometry!()!.xDomain;

describe("axylo/sync: a follower without zoom() follows the leader's reset", () => {
  // x runs from 0 to 40, so the full x range of every chart below is [0, 40].
  const data = { x: [0, 10, 20, 30, 40], series: [{ name: "A", values: [1, 3, 2, 5, 4] }] };

  it("returns to its full x range, and says so with a 'view' event of null", async () => {
    const doc = new DocumentFixture();
    const leader = line(hostIn(doc).element, { data }, { size, features: [zoom()] });
    const follower = line(hostIn(doc).element, { data }, { size });
    doc.flush();
    await Promise.all([leader.ready, follower.ready]);
    const group = syncCharts([leader, follower]);
    const views: unknown[] = [];
    follower.on("view", (detail) => views.push(detail));

    leader.zoom.setDomain([10, 30]);
    doc.flush();
    expect(xDomainOf(follower)).toEqual([10, 30]);

    leader.zoom.reset();
    doc.flush();
    expect(xDomainOf(leader)).toEqual([0, 40]);
    expect(xDomainOf(follower)).toEqual([0, 40]);
    expect(views).toEqual([[10, 30], null]);

    group.destroy();
    leader.destroy();
    follower.destroy();
  });

  it("returns to the xDomain it was mounted with, not to the leader's", async () => {
    const doc = new DocumentFixture();
    const leader = line(hostIn(doc).element, { data }, { size, features: [zoom()] });
    const follower = line(hostIn(doc).element, { data, xDomain: [5, 35] }, { size });
    doc.flush();
    await Promise.all([leader.ready, follower.ready]);
    const group = syncCharts([leader, follower]);

    leader.zoom.setDomain([10, 30]);
    leader.zoom.reset();
    doc.flush();
    expect(xDomainOf(follower)).toEqual([5, 35]);

    group.destroy();
    leader.destroy();
    follower.destroy();
  });

  it("zooms again after a reset", async () => {
    const doc = new DocumentFixture();
    const leader = line(hostIn(doc).element, { data }, { size, features: [zoom()] });
    const follower = line(hostIn(doc).element, { data }, { size });
    doc.flush();
    await Promise.all([leader.ready, follower.ready]);
    const group = syncCharts([leader, follower]);

    leader.zoom.setDomain([10, 30]);
    leader.zoom.reset();
    doc.flush();
    leader.zoom.setDomain([20, 40]);
    doc.flush();
    expect(xDomainOf(follower)).toEqual([20, 40]);

    group.destroy();
    leader.destroy();
    follower.destroy();
  });

  it("leaves alone a follower whose view the group never moved", async () => {
    const doc = new DocumentFixture();
    const leader = line(hostIn(doc).element, { data }, { size, features: [zoom()] });
    const still = line(hostIn(doc).element, { data }, { size });
    // A bar chart has no x view to move, so neither the zoom nor the reset may redraw it.
    const bars = bar(
      hostIn(doc).element,
      { categories: ["a", "b", "c"], series: [{ name: "S", values: [1, 2, 3] }] },
      { size },
    );
    doc.flush();
    await Promise.all([leader.ready, still.ready, bars.ready]);
    const group = syncCharts([leader, still, bars]);
    const stillRenders = vi.fn();
    const barRenders = vi.fn();
    still.on("render", stillRenders);
    bars.on("render", barRenders);

    leader.zoom.reset();
    doc.flush();
    expect(stillRenders).not.toHaveBeenCalled();

    leader.zoom.setDomain([10, 30]);
    leader.zoom.reset();
    doc.flush();
    expect(barRenders).not.toHaveBeenCalled();

    group.destroy();
    leader.destroy();
    still.destroy();
    bars.destroy();
  });
});

const HIERARCHY = {
  id: "root",
  label: "Company",
  children: [
    {
      id: "eng",
      label: "Engineering",
      children: [
        { id: "core", label: "Core", value: 45 },
        { id: "infra", label: "Infra", value: 30 },
      ],
    },
    { id: "prod", label: "Product", children: [{ id: "design", label: "Design", value: 25 }] },
  ],
};
const GRAPH = {
  nodes: [
    { id: "gw", label: "Gateway" },
    { id: "auth", label: "Auth" },
    { id: "db", label: "Database" },
  ],
  edges: [
    { source: "gw", target: "auth", weight: 2 },
    { source: "auth", target: "db", weight: 1 },
  ],
};
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyDriver = ChartDriver<any, any, any, never>;
const CHARTS: readonly (readonly [string, AnyDriver, unknown])[] = [
  ["treemap", treemapDriver, { data: HIERARCHY }],
  ["sunburst", sunburstDriver, { data: HIERARCHY }],
  // A hierarchy with no value takes the empty-state path, which positions its message from the same size.
  ["treemap (empty)", treemapDriver, { data: { id: "root", label: "Nothing", children: [] } }],
  ["sunburst (empty)", sunburstDriver, { data: { id: "root", label: "Nothing", children: [] } }],
];
// Tree, dendrogram, icicle and graph ship in `axylo/network` and publish their frame through the same
// `prepareSvg` as treemap and sunburst, which is where the guard lives, so one rule covers all six.
const NETWORK: typeof CHARTS = [
  ["tree", treeDriver, { data: HIERARCHY, layout: "tree" }],
  ["dendrogram", treeDriver, { data: HIERARCHY, layout: "dendrogram" }],
  ["icicle", treeDriver, { data: HIERARCHY, layout: "icicle" }],
  ["graph", graphDriver, GRAPH],
  // The empty-state message of a valueless icicle is centred from the same size.
  [
    "icicle (empty)",
    treeDriver,
    { data: { id: "root", label: "Nothing", children: [] }, layout: "icicle" },
  ],
];

const markup = (el: Node): string => {
  let out = `<${el.localName}`;
  for (const [name, value] of el.attrEntries()) out += ` ${name}="${value}"`;
  out += ">";
  for (const child of el.children) out += markup(child);
  return el.children.length ? out : out + el.textContent;
};
const svgOf = (el: Node): Node | null => {
  if (el.localName === "svg") return el;
  for (const child of el.children) {
    const found = svgOf(child);
    if (found) return found;
  }
  return null;
};
/** SVG 2: width, height and the viewBox size are non-negative numbers; anything else is an error in the console. */
function expectValidFrame(host: Node): void {
  expect(markup(host)).not.toMatch(/="[^"]*(NaN|Infinity|undefined)[^"]*"/);
  const svg = svgOf(host)!;
  for (const name of ["width", "height"]) {
    const value = svg.getAttribute(name);
    if (value !== null) expect(Number(value)).toBeGreaterThanOrEqual(0);
  }
  const box = svg.getAttribute("viewBox")!.split(" ").map(Number);
  expect(box).toHaveLength(4);
  for (const part of box) {
    expect(Number.isFinite(part)).toBe(true);
    expect(part).toBeGreaterThanOrEqual(0);
  }
}

describe("chart.resize() with a size that is not a drawable length", () => {
  const SIZES: readonly (readonly [number, number])[] = [
    [NaN, NaN],
    [-100, -50],
    [Infinity, 300],
    [640, -1],
  ];
  const resizes = async (driver: AnyDriver, options: unknown, w: number, h: number) => {
    const doc = new DocumentFixture();
    const { node, element } = hostIn(doc);
    const chart = mount(element, driver, { options, size });
    doc.flush();
    await chart.ready;
    const drawn = markup(node);
    expect(svgOf(node)!.getAttribute("viewBox")).toBe("0 0 640 360");

    chart.resize(w, h);
    doc.flush();
    expectValidFrame(node);

    chart.resize(size.width, size.height);
    doc.flush();
    expect(markup(node)).toBe(drawn);
    chart.destroy();
  };
  for (const [w, h] of SIZES) {
    const title = `resize(${w}, ${h}) keeps the <svg> frame valid, and the next good size draws again`;
    for (const [name, driver, options] of [...CHARTS, ...NETWORK])
      it(`${name}: ${title}`, () => resizes(driver, options, w, h));
  }

  const ANY_SIZE: typeof CHARTS = [CHARTS[0]!, NETWORK[0]!, NETWORK[2]!, NETWORK[3]!];
  it.each(ANY_SIZE)(
    "for any width and height, a %s never writes an invalid <svg> frame",
    async (_name, driver, options) => {
      const doc = new DocumentFixture();
      const { node, element } = hostIn(doc);
      const chart = mount(element, driver, { options, size });
      doc.flush();
      await chart.ready;
      // Whole pixel boxes a page can hand over, plus what a caller's arithmetic adds to them: a NaN, an
      // infinity, a negative or a fraction. Extreme magnitudes are left out on purpose (see the lab report).
      const length = fc.oneof(
        fc.integer({ min: -4096, max: 4096 }),
        fc.constantFrom(NaN, Infinity, -Infinity, -0, -0.5, 0.5),
      );
      fc.assert(
        fc.property(length, length, (w, h) => {
          chart.resize(w, h);
          doc.flush();
          expectValidFrame(node);
        }),
      );
      chart.destroy();
    },
  );
});
