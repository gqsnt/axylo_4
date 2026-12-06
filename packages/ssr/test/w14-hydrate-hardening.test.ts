// W14: hydrate() on an element that holds more than one server figure.
// The fixture is the one adoption.test.ts builds, copied because that file exports nothing.
import { describe, expect, it } from "vitest";
import { lineDriver } from "axylo/charts/line";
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

type Listening = { listeners: Map<string, Set<unknown>> };
const focusinCount = (el: unknown) => (el as Listening).listeners.get("focusin")?.size ?? 0;

// client.ts: "Adopts a compatible server frame, or mounts a replacement and transfers focus at first paint."
describe("hydrate() with a stale server figure ahead of the compatible one", () => {
  const withStaleFirst = () => {
    const result = fixture(lineDriver, options);
    // A figure left by an earlier render: it carries the marker and nothing a driver could adopt.
    const stale = result.doc.createElement("figure");
    stale.setAttribute("data-axylo-ssr", "1");
    const input = result.doc.createElement("button");
    stale.append(input);
    result.host.insertBefore(stale, result.figure);
    result.doc.created = result.doc.svgCreated = 0;
    return { ...result, stale, input };
  };

  it("adopts the compatible frame: no SVG node is created, the stale figure goes, focus stays on the SVG", async () => {
    const { doc, element, host, figure, svg, stale } = withStaleFirst();
    svg.focus();
    const chart = hydrate(element, lineDriver, { options, size });
    await chart.ready;
    doc.flush();

    expect(host.children).toEqual([figure]);
    expect(stale.parentNode).toBeNull();
    expect(figure.children[1]!.firstElementChild).toBe(svg);
    expect(doc.svgCreated).toBe(0);
    expect(doc.activeElement).toBe(svg);
    expect(focusinCount(figure)).toBe(0);
    expect(focusinCount(stale)).toBe(0);
    chart.destroy();
  });

  it("focus held by the stale figure moves to the chart when first paint removes that figure", async () => {
    const { doc, element, host, figure, stale, input } = withStaleFirst();
    input.focus();
    const chart = hydrate(element, lineDriver, { options, size });
    await chart.ready;
    doc.flush();

    expect(stale.parentNode).toBeNull();
    expect(host.children).toEqual([figure]);
    // The fixture hands focus to <body> when the focused node is removed, as a browser does.
    expect(doc.activeElement).not.toBe(doc.body);
    expect(figure.contains(doc.activeElement)).toBe(true);
    chart.destroy();
  });

  it("no figure is compatible: focus in the second figure still reaches the replacement chart", async () => {
    const { doc, element, host, figure, svg, stale } = withStaleFirst();
    svg.focus();
    // A size the server frame was not rendered for, so neither figure can be adopted.
    const chart = hydrate(element, lineDriver, { options, size: { width: 500, height: 300 } });
    await chart.ready;
    doc.flush();

    expect(stale.parentNode).toBeNull();
    expect(figure.parentNode).toBeNull();
    expect(host.children).toHaveLength(1);
    expect(doc.activeElement).not.toBe(doc.body);
    const replacement = host.children[0] as typeof figure;
    expect(replacement.contains(doc.activeElement)).toBe(true);
    expect(focusinCount(figure)).toBe(0);
    expect(focusinCount(stale)).toBe(0);
    chart.destroy();
  });

  it("a single compatible figure is adopted as before, and focus on <body> is left alone", async () => {
    const { doc, element, host, figure, svg } = fixture(lineDriver, options);
    const chart = hydrate(element, lineDriver, { options, size });
    await chart.ready;
    doc.flush();
    expect(host.children).toEqual([figure]);
    expect(figure.children[1]!.firstElementChild).toBe(svg);
    expect(doc.svgCreated).toBe(0);
    expect(doc.activeElement).toBe(doc.body);
    chart.destroy();
  });
});
