import { describe, expect, it } from "vitest";
import { heatmapDriver } from "axylo/charts/heatmap";
import { lineDriver, type LineHost } from "axylo/charts/line";
import { sankeyDriver } from "axylo/charts/sankey";
import type { ChartDriver } from "axylo/shell";
import { hydrate } from "../src/client.js";
import { renderToString } from "../src/index.js";
import { SVG_NS, type VirtualElement } from "../src/vdom.js";
import { loadFixture, type Parsed } from "./hydration-dom.js";

const options = {
  label: "Trace",
  data: { x: [1, 2, 3, 4], series: [{ name: "A", values: [1, 3, 2, 4] }] },
};
const size = { width: 640, height: 360 };
function fixture<O, S, P>(
  driver: ChartDriver<O, S, P>,
  options: O & { label: string },
  frameSize = size,
) {
  let svg!: VirtualElement;
  const rendered = renderToString(
    {
      ...driver,
      measureAndRender(s, e, el, mask) {
        driver.measureAndRender(s, e, el, mask);
        svg = el as unknown as VirtualElement;
      },
    },
    options,
    { ...frameSize, idPrefix: "test" },
  );
  const node = (
    tag: string,
    attributes: Record<string, string>,
    children: Parsed[] = [],
    text = "",
  ): Parsed => ({ tag, attributes, children, text, ns: null });
  const copy = (el: VirtualElement): Parsed => ({
    ...node(
      el.localName,
      Object.fromEntries(el.attrEntries()),
      el.children.map(copy),
      el.children.length ? "" : el.textContent,
    ),
    ns: SVG_NS,
  });
  const result = loadFixture(
    node(
      "figure",
      {
        class: "axylo axylo-figure",
        role: "figure",
        "aria-label": options.label,
        "aria-describedby": "test-summary",
        "data-axylo-ssr": "1",
        "data-axylo-driver": `${driver.kind} 1 en`,
      },
      [
        node(
          "p",
          { id: "test-summary", class: "axylo-sr axylo-visually-hidden" },
          [],
          rendered.summary,
        ),
        node("div", { class: "axylo-stage" }, [copy(svg)]),
        node("div", {
          class: "axylo-sr axylo-visually-hidden",
          "aria-live": "polite",
          "aria-atomic": "true",
        }),
      ],
    ),
  );
  return { ...result, element: result.host as unknown as HTMLElement };
}

describe("SSR node adoption", () => {
  it("retains the focused SVG and line across ready, input, and an update", async () => {
    const { doc, element, figure, svg, host } = fixture(lineDriver, options);
    const path = svg.children[4]!.firstElementChild!;
    svg.focus();
    let featureSvg: SVGSVGElement | null = null;
    const chart = hydrate(element, lineDriver, {
      options,
      size,
      features: [
        {
          id: "probe",
          setup(host: LineHost) {
            featureSvg = host.svg ?? null;
          },
        },
      ],
    });
    await chart.ready;
    expect(featureSvg).toBe(svg);
    expect(host.firstElementChild).toBe(figure);
    expect(doc.created).toBe(0);
    expect(doc.activeElement).toBe(svg);
    doc.body.focus();
    svg.dispatch("pointerdown");
    expect(doc.activeElement).toBe(svg);
    const original = path.getAttribute("d");
    svg.dispatch("keydown", "End");
    expect(chart.readout()?.point.y).toBe(4);
    doc.flush();
    chart.update({
      ...options,
      data: { ...options.data, series: [{ name: "A", values: [1, 2, 3, 4] }] },
    });
    doc.flush();
    expect(svg.children[4]!.firstElementChild).toBe(path);
    expect(path.getAttribute("d")).not.toBe(original);
    chart.resize(400, 200);
    doc.flush();
    expect(svg.getAttribute("viewBox")).toBe("0 0 400 200");
    expect(svg.hasAttribute("width")).toBe(false);
    chart.destroy();
    expect(svg.listeners.get("keydown")?.size).toBe(0);
    expect(host.children).toHaveLength(0);
  });

  it("shares names among adopted ribbons and keeps the original marks on resize", async () => {
    const flow = {
      label: "Flow",
      links: [
        { source: "a", target: "b", value: 1 },
        { source: "a", target: "b", value: 2 },
        { source: "a", target: "b", value: 3 },
      ],
    };
    const { doc, element, svg } = fixture(sankeyDriver, flow);
    const ribbons = svg.children.slice(0, 3);
    const chart = hydrate(element, sankeyDriver, { options: flow, size });
    await chart.ready;
    expect(doc.created).toBe(0);

    const seed = sankeyDriver.adoptSvg;
    if (typeof seed !== "object") throw new Error("Missing cursor adoption");
    const [, keys] = seed.slots.get(svg as unknown as Element)!;
    expect(keys[0]).toEqual(ribbons[0]!.getAttributeNames());
    expect(keys[1]).toBe(keys[0]);
    expect(keys[2]).toBe(keys[0]);
    expect(keys[3]).not.toBe(keys[0]);

    const narrow = { width: 480, height: 360 };
    chart.resize(narrow.width, narrow.height);
    doc.flush();
    ribbons.forEach((ribbon, i) => expect(svg.children[i]).toBe(ribbon));
    const resized = fixture(sankeyDriver, flow, narrow);
    expect(ribbons.map((node) => node.toHTML())).toEqual(
      resized.svg.children.slice(0, 3).map((node) => node.toHTML()),
    );
    chart.destroy();
  });

  it("reconciles an adopted cursor inside a marks group", async () => {
    const grid = {
      label: "Grid",
      cols: 2,
      yLabels: ["First row", "Second row"],
      values: Float64Array.of(1, NaN, 2, 3),
    };
    const { doc, element, svg } = fixture(heatmapDriver, grid);
    const layer = svg.children[0]!;
    const labels = layer.children.find((node) => node.getAttribute("class") === "axylo-axis")!;
    const rows = [...labels.children];
    const chart = hydrate(element, heatmapDriver, { options: grid, size });
    await chart.ready;
    expect(doc.created).toBe(0);

    const narrow = { width: 280, height: 360 };
    chart.resize(narrow.width, narrow.height);
    doc.flush();
    expect(svg.children[0]).toBe(layer);
    rows.forEach((row, i) => expect(labels.children[i]).toBe(row));
    const resized = fixture(heatmapDriver, grid, narrow);
    expect(layer.toHTML()).toBe(resized.svg.children[0]!.toHTML());
    chart.destroy();
  });

  it.each(["version", "driver", "dpr", "locale", "geometry", "summary", "focusable"] as const)(
    "atomically replaces a %s mismatch",
    async (reason) => {
      const { doc, element, figure, svg, host } = fixture(lineDriver, options);
      if (reason === "version") figure.setAttribute("data-axylo-ssr", "2");
      if (reason === "dpr") Object.assign(doc.defaultView, { devicePixelRatio: 2 });
      if (reason === "locale") doc.documentElement.lang = "fr";
      if (reason === "driver") figure.setAttribute("data-axylo-driver", "other");
      if (reason === "geometry") svg.setAttribute("viewBox", "0 0 200 100");
      if (reason === "summary") figure.children[0]!.textContent = "Older revision";
      svg.focus();
      const chart = hydrate(element, lineDriver, {
        options,
        size,
        focusable: reason !== "focusable",
      });
      expect(host.firstElementChild).toBe(figure);
      await chart.ready;
      expect(host.firstElementChild).not.toBe(figure);
      expect(host.children.length).toBe(1);
      expect(doc.activeElement).toBe(
        reason === "focusable" ? doc.body : host.children[0]!.children[1]!.firstElementChild,
      );
      chart.destroy();
    },
  );

  it("releases the original figure and focus listener on cancellation or a throwing setup", async () => {
    const { element, doc, figure, svg, host } = fixture(lineDriver, options);
    const chart = hydrate(element, lineDriver, { options, size });
    chart.destroy();
    await expect(chart.ready).rejects.toThrow(/before ready/);
    expect(() =>
      hydrate(element, lineDriver, {
        options,
        size,
        features: [
          {
            id: "throw",
            setup() {
              throw Error("setup");
            },
          },
        ],
      }),
    ).toThrow("setup");
    expect(host.firstElementChild).toBe(figure);
    expect(figure.getAttribute("data-axylo-ssr")).toBe("1");
    expect(figure.listeners.get("focusin")?.size).toBe(0);
    expect(svg.listeners.get("keydown")?.size).toBe(0);
    const retry = hydrate(element, lineDriver, { options, size });
    await retry.ready;
    expect(doc.svgCreated).toBe(0);
    retry.destroy();
  });
});
