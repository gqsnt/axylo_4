import fc from "fast-check";
import { afterEach, expect, it, vi } from "vitest";
import { candlestick, candlestickDriver, type CandlestickHost } from "axylo/charts/candlestick";
import { treemap, treemapDriver, type TreemapOptions } from "axylo/charts/treemap";
import { hydrate } from "../src/client.js";
import { renderToString } from "../src/index.js";
import { VirtualElement } from "../src/vdom.js";
import { DocumentFixture, loadFixture, type Parsed } from "./hydration-dom.js";

const size = { width: 720, height: 360 };
const nextSize = { width: 510, height: 280 };

function target() {
  const doc = new DocumentFixture();
  const element = doc.body.appendChild(doc.createElement("section"));
  return { doc, element: element as unknown as HTMLElement };
}

function svgOf(element: HTMLElement): VirtualElement {
  return (element as unknown as VirtualElement).children[0]!.children[1]!.children[0]!;
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("paints shuffled candle columns in x order and keeps the hollow, volume and overlay in order", async () => {
  const rows = [
    { x: 0, open: 10, close: 13, high: 14, low: 8, volume: 4 },
    { x: 1, open: 13, close: 11, high: 14, low: 9, volume: 9 },
    { x: 2, open: 11, close: 14, high: 15, low: 10, volume: 6 },
  ];
  const options = (order: number[], withOmissions: boolean) => {
    const input = order.map((i) => rows[i]!);
    if (withOmissions) {
      // The NaN sorts after all drawable rows; the finite x at 99 has invalid OHLC.
      input.unshift({ ...rows[0]!, x: NaN });
      input.push({ ...rows[0]!, x: 99, high: 11 });
    }
    const column = (key: keyof (typeof rows)[number]) =>
      Float64Array.from(input, (row) => row[key]);
    return {
      x: column("x"),
      open: column("open"),
      close: column("close"),
      high: column("high"),
      low: column("low"),
      volume: column("volume"),
    };
  };
  const clean = options([0, 1, 2], false);
  const { doc, element } = target();
  let overlay!: VirtualElement;
  const chart = candlestick(element, clean, {
    size,
    features: [
      {
        id: "overlay-probe",
        setup(host: CandlestickHost) {
          overlay = host.overlay!() as unknown as VirtualElement;
        },
      },
    ],
  });
  const reference = target();
  const fresh = candlestick(reference.element, clean, { size: nextSize });
  await Promise.all([chart.ready, fresh.ready]);
  try {
    const svg = svgOf(element);
    const paths = (root: VirtualElement) => root.children[4]!.children;
    const paint = (root: VirtualElement) => paths(root).map((child) => child.toHTML());
    const initial = paint(svg);
    expect(paths(svg).map((node) => node.className)).toEqual([
      "axylo-wick",
      "axylo-candle-up",
      "axylo-candle-hollow",
      "axylo-candle-down",
    ]);
    expect(paths(svg)[0]!.getAttribute("d")?.match(/M/g)).toHaveLength(3);
    const remove = vi.spyOn(overlay, "remove");

    fc.assert(
      fc.property(
        fc.shuffledSubarray([0, 1, 2], { minLength: 3, maxLength: 3 }),
        fc.boolean(),
        (order, omitted) => {
          chart.update(options(order, omitted));
          doc.flush();
          expect(paint(svg)).toEqual(initial);
          expect(svg.lastElementChild).toBe(overlay);
          expect(svg.children.at(-2)?.className).toBe("axylo-volume");
          if (omitted) {
            expect(chart.diagnostics()).toEqual(
              expect.arrayContaining([
                expect.objectContaining({ code: "AX103", index: 0 }),
                expect.objectContaining({ code: "AX180", index: 4 }),
              ]),
            );
          }
        },
      ),
      { numRuns: 20 },
    );

    chart.resize(nextSize.width, nextSize.height);
    doc.flush();
    expect(paint(svg)).toEqual(paint(svgOf(reference.element)));
    chart.update({ ...clean, volume: undefined });
    doc.flush();
    expect(svg.children.some((node) => node.className === "axylo-volume")).toBe(false);
    chart.update(clean);
    doc.flush();
    expect(svg.children.at(-2)?.className).toBe("axylo-volume");
    expect(svg.lastElementChild).toBe(overlay);
    expect(remove).not.toHaveBeenCalled();
  } finally {
    chart.destroy();
    fresh.destroy();
  }
});

it("projects candles across an overflowing span and a subnormal pinned price domain", () => {
  const extreme = Number.MAX_VALUE;
  const tiny = Number.MIN_VALUE;
  for (const [low, high] of [
    [-extreme, extreme],
    [0, 2 * tiny],
  ] as const) {
    const midpoint = low / 2 + high / 2;
    const { svg } = renderToString(
      candlestickDriver,
      {
        x: [-extreme, 0, extreme],
        open: [low, midpoint, high],
        close: [high, midpoint, low],
        high: [high, high, high],
        low: [low, low, low],
        yDomain: [low, high],
      },
      size,
    );
    const wick = svg.match(/class="axylo-wick" d="([^"]+)"/)?.[1];
    expect(wick).toBeDefined();
    expect(wick).not.toMatch(/NaN|Infinity|undefined/);
    const tips = [...wick!.matchAll(/M([\d.]+),([\d.]+)V([\d.]+)/g)];
    expect(tips).toHaveLength(3);
    const [left, middle, right] = tips.map((tip) => Number(tip[1]!));
    expect(middle).toBeCloseTo((left! + right!) / 2, 1);
    for (const [, , top, bottom] of tips)
      expect(Number(bottom) - Number(top)).toBe(size.height - 40);
  }
});

function parsed(node: VirtualElement): Parsed {
  return {
    tag: node.localName,
    ns: node.namespaceURI,
    attributes: Object.fromEntries(node.attrEntries()),
    text: node.children.length ? "" : node.textContent,
    children: node.children.map(parsed),
  };
}

function serverTreemap(options: TreemapOptions) {
  let svg!: VirtualElement;
  const { summary } = renderToString(
    {
      ...treemapDriver,
      measureAndRender(state, env, root, dirty) {
        treemapDriver.measureAndRender(state, env, root, dirty);
        svg = root as unknown as VirtualElement;
      },
    },
    options,
    { ...size, idPrefix: "tiles" },
  );
  const html = (
    tag: string,
    attributes: Record<string, string>,
    children: Parsed[] = [],
    text = "",
  ): Parsed => ({ tag, ns: null, attributes, children, text });
  return loadFixture(
    html(
      "figure",
      {
        class: "axylo axylo-figure",
        role: "figure",
        "aria-label": "Portfolio",
        "aria-describedby": "tiles-summary",
        "data-axylo-ssr": "1",
        "data-axylo-driver": "treemap 1 en",
      },
      [
        html("p", { id: "tiles-summary" }, [], summary),
        html("div", { class: "axylo-stage" }, [parsed(svg)]),
        html("div", { "aria-live": "polite", "aria-atomic": "true" }),
      ],
    ),
  );
}

it("appends fresh treemap marks directly and reconciles adopted marks the same way after update and resize", async () => {
  const supports = vi.fn(() => true);
  vi.stubGlobal("CSS", { supports });
  const options: TreemapOptions = {
    label: "Portfolio",
    data: {
      label: "Portfolio",
      children: [
        { id: "a", label: "Alpha", value: 3 },
        { id: "b", label: "Beta", value: 4 },
        { id: "c", label: "Gamma", value: 5 },
      ],
    },
  };
  const { doc, element } = target();
  const read = vi.spyOn(VirtualElement.prototype, "getAttribute");
  const insert = vi.spyOn(VirtualElement.prototype, "insertBefore");
  const chart = treemap(element, options, { size });
  await chart.ready;
  const cold = svgOf(element);
  expect(cold.children.map((node) => node.localName)).toEqual([
    "rect",
    "rect",
    "text",
    "rect",
    "text",
    "rect",
    "text",
  ]);
  for (const mark of cold.children) expect(read.mock.contexts).not.toContain(mark);
  expect(insert.mock.contexts).not.toContain(cold);
  read.mockRestore();
  insert.mockRestore();

  const server = serverTreemap(options);
  const nodes = [...server.svg.children];
  const adopted = hydrate(server.host as unknown as HTMLElement, treemapDriver, { options, size });
  await adopted.ready;
  try {
    expect(server.doc.svgCreated).toBe(0);
    for (const [i, node] of nodes.entries()) expect(server.svg.children[i]).toBe(node);
    const markup = (svg: VirtualElement) => svg.children.map((node) => node.toHTML());
    expect(markup(server.svg)).toEqual(markup(cold));

    const updated = { ...options, labels: "none" as const };
    chart.update(updated);
    adopted.update(updated);
    doc.flush();
    server.doc.flush();
    expect(cold.children.every((node) => node.localName === "rect")).toBe(true);
    expect(markup(server.svg)).toEqual(markup(cold));

    chart.resize(nextSize.width, nextSize.height);
    adopted.resize(nextSize.width, nextSize.height);
    chart.update(options);
    adopted.update(options);
    doc.flush();
    server.doc.flush();
    expect(markup(server.svg)).toEqual(markup(cold));
    expect(supports).toHaveBeenCalledTimes(1);
  } finally {
    adopted.destroy();
    chart.destroy();
  }
});
