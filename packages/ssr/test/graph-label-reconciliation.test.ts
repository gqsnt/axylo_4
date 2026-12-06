import { afterEach, expect, it, vi } from "vitest";
import { graph, graphDriver, type GraphOptions } from "axylo/charts/graph";
import { hydrate } from "../src/client.js";
import { renderToString } from "../src/index.js";
import { VirtualElement } from "../src/vdom.js";
import { DocumentFixture, loadFixture, type Parsed } from "./hydration-dom.js";

const size = { width: 960, height: 540 };
const options: GraphOptions = {
  label: "Routes",
  layout: "grid",
  nodes: Array.from({ length: 48 }, (_, i) => ({ id: String(i), label: "Station " + i })),
  edges: Array.from({ length: 384 }, (_, i) => ({
    source: i % 48,
    target: ((i % 48) + Math.floor(i / 48) + 1) % 48,
    label: "Route " + i,
  })),
};
const changed = {
  ...options,
  nodes: options.nodes.map((node, i) => (i === 14 ? { ...node, color: "#912333" } : node)),
};

afterEach(() => vi.restoreAllMocks());

// The server estimates 7 px per character. A browser measures its own font, which is what `advance` stands for.
function positionedGlyphs(advance = 7) {
  return vi.spyOn(VirtualElement.prototype, "getBBox").mockImplementation(function (
    this: VirtualElement,
  ) {
    const width = this.textContent.length * advance;
    return {
      x: Number(this.getAttribute("x")) - (this.getAttribute("text-anchor") === "end" ? width : 0),
      y: Number(this.getAttribute("y")) - 10,
      width,
      height: 12,
    };
  });
}

async function mount(input: GraphOptions, frame = size) {
  const doc = new DocumentFixture(),
    host = doc.createElement("div");
  doc.body.append(host);
  const chart = graph(host as unknown as HTMLElement, input, { size: frame });
  await chart.ready;
  return { chart, doc, svg: host.children[0]!.children[1]!.children[0]! };
}

async function freshSvg(input: GraphOptions, frame = size) {
  const { chart, svg } = await mount(input, frame);
  const html = svg.toHTML();
  chart.destroy();
  return html;
}

it("reconciles only visible graph labels on a data edit and a resize", async () => {
  const glyphs = positionedGlyphs();
  const { chart, doc, svg } = await mount(options);
  const marks = [...svg.children];
  expect(marks.filter((node) => node.localName === "text").length).toBeLessThan(
    options.edges.length,
  );
  const write = vi.spyOn(VirtualElement.prototype, "setAttribute");
  const remove = vi.spyOn(VirtualElement.prototype, "remove");
  doc.svgCreated = 0;
  glyphs.mockClear();
  chart.update(changed);
  doc.flush();
  expect(doc.svgCreated).toBe(0);
  expect(remove).not.toHaveBeenCalled();
  expect(write.mock.calls).toEqual([["fill", "#912333"]]);
  expect(glyphs).not.toHaveBeenCalled();
  expect(svg.children.every((node, i) => node === marks[i])).toBe(true);
  expect(svg.toHTML()).toBe(await freshSvg(changed));

  const wide = { width: 1020, height: 560 };
  remove.mockClear();
  doc.svgCreated = 0;
  chart.resize(wide.width, wide.height);
  doc.flush();
  const growth = svg.children.length - marks.length;
  expect(doc.svgCreated).toBe(Math.max(0, growth));
  expect(remove).toHaveBeenCalledTimes(Math.max(0, -growth));
  expect(svg.toHTML()).toBe(await freshSvg(changed, wide));

  const renamed = {
    ...changed,
    edges: changed.edges.map((edge, i) => (i === 1 ? { ...edge, label: "New service" } : edge)),
  };
  glyphs.mockClear();
  chart.update(renamed);
  doc.flush();
  expect(glyphs).toHaveBeenCalledTimes(1);
  expect(svg.toHTML()).toBe(await freshSvg(renamed, wide));
  chart.destroy();
});

it("keeps the server geometry while reconciling labels with the client font", async () => {
  let drawn!: VirtualElement;
  const rendered = renderToString(
    {
      ...graphDriver,
      measureAndRender(s, env, svg, mask) {
        graphDriver.measureAndRender(s, env, svg, mask);
        drawn = svg as unknown as VirtualElement;
      },
    },
    options,
    { ...size, idPrefix: "routes" },
  );
  const copy = (el: VirtualElement): Parsed => ({
    tag: el.localName,
    attributes: Object.fromEntries(el.attrEntries()),
    ns: el.namespaceURI,
    text: el.children.length ? "" : el.textContent,
    children: el.children.map(copy),
  });
  const el = (
    tag: string,
    attributes: Record<string, string>,
    children: Parsed[] = [],
    text = "",
  ): Parsed => ({ tag, attributes, children, text, ns: null });
  const { host, figure, svg, doc } = loadFixture(
    el(
      "figure",
      {
        class: "axylo axylo-figure",
        role: "figure",
        "aria-describedby": "routes-summary",
        "aria-label": "Routes",
        "data-axylo-driver": "graph 1 en",
        "data-axylo-ssr": "1",
      },
      [
        el("p", { id: "routes-summary" }, [], rendered.summary),
        el("div", { class: "axylo-stage" }, [copy(drawn)]),
        el("div", { "aria-live": "polite", "aria-atomic": "true" }),
      ],
    ),
  );
  const marks = [...svg.children];
  // Narrower than the server's estimate, so the browser finds room for labels the server had to leave out.
  positionedGlyphs(5);
  const chart = hydrate(host as unknown as HTMLElement, graphDriver, { options, size });
  await chart.ready;
  expect(host.firstElementChild).toBe(figure);
  expect(figure.children[1]!.firstElementChild).toBe(svg);
  expect(marks.every((node, i) => node === svg.children[i])).toBe(true);
  expect(svg.children.length).toBeGreaterThan(marks.length);
  chart.update(changed);
  doc.flush();
  const fresh = await mount(changed);
  expect(svg.children.map((node) => node.toHTML())).toEqual(
    fresh.svg.children.map((node) => node.toHTML()),
  );
  fresh.chart.destroy();
  chart.destroy();
});
