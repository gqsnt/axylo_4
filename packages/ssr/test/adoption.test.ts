import { describe, expect, it } from "vitest";
import { lineDriver, type LineHost } from "axylo/charts/line";
import { hydrate } from "../src/client.js";
import { renderToString } from "../src/index.js";
import { SVG_NS, type VirtualElement } from "../src/vdom.js";
import { loadFixture, type Parsed } from "./hydration-dom.js";

const options = {
  label: "Trace",
  data: { x: [1, 2, 3, 4], series: [{ name: "A", values: [1, 3, 2, 4] }] },
};
const size = { width: 640, height: 360 };
function fixture() {
  let svg!: VirtualElement;
  const rendered = renderToString(
    {
      ...lineDriver,
      measureAndRender(s, e, el, mask) {
        lineDriver.measureAndRender(s, e, el, mask);
        svg = el as unknown as VirtualElement;
      },
    },
    options,
    { ...size, idPrefix: "test" },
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
        "aria-label": "Trace",
        "aria-describedby": "test-summary",
        "data-axylo-ssr": "1",
        "data-axylo-driver": "line 1 en",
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
    const { doc, element, figure, svg, host } = fixture();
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

  it.each(["version", "driver", "dpr", "locale", "geometry", "summary", "focusable"] as const)(
    "atomically replaces a %s mismatch",
    async (reason) => {
      const { doc, element, figure, svg, host } = fixture();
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
    const { element, doc, figure, svg, host } = fixture();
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
