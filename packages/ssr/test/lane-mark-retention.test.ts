import fc from "fast-check";
import { expect, it, vi } from "vitest";
import { horizonDriver } from "axylo/charts/horizon";
import { ridgelineDriver } from "axylo/charts/ridgeline";
import type { ChartDriver } from "axylo/shell";
import { hydrate } from "../src/client.js";
import { renderToString } from "../src/index.js";
import { SVG_NS, VirtualDocument, VirtualElement } from "../src/vdom.js";
import { loadFixture, type Parsed } from "./hydration-dom.js";

const size = { width: 960, height: 600 };
const fresh = () => new VirtualDocument().createElementNS(SVG_NS, "svg");
const normalized = (svg: VirtualElement) => svg.toHTML().replace(/axylo-clip-\d+/g, "clip");
const options = (values: number[][], bands: number) => ({
  label: "Signals",
  x: [0, 1, 2, 3],
  series: values.map((column, i) => ({ name: "Signal " + i, values: column })),
  bands,
});
type Options = ReturnType<typeof options>;

function draw<S, P>(
  driver: ChartDriver<Options, S, P>,
  svg: VirtualElement,
  opts: Options,
  width: number,
) {
  const result = driver.prepare(opts, { report() {} });
  if (!result.ok) throw new Error("Lane fixture rejected");
  driver.measureAndRender(
    result.state,
    { ...size, width, locale: "en", theme: { values: {}, forcedColors: false } },
    svg as unknown as SVGSVGElement,
    result.dirty,
  );
}

// These attributes identify a paint operation independently of its position in the SVG.
const key = (node: VirtualElement) =>
  ["data-series", "class", "data-band", "data-polarity"].map((k) => node.getAttribute(k)).join("/");

function transition<S, P>(driver: ChartDriver<Options, S, P>, before: Options, after: Options) {
  const svg = fresh();
  draw(driver, svg, before, size.width);
  for (const width of [size.width, 420]) {
    const prior = new Map(svg.children[4]!.children.map((node) => [key(node), node]));
    draw(driver, svg, after, width);
    const clean = fresh();
    draw(driver, clean, after, width);
    expect(normalized(svg)).toBe(normalized(clean));
    for (const node of svg.children[4]!.children) {
      const match = prior.get(key(node));
      if (match) expect(node).toBe(match);
    }
  }
}

it("keeps paint order and each surviving role when bands, signs, gaps and lane counts change", () => {
  const column = fc.array(fc.constantFrom(-4, -1, 0, 1, 3, NaN), { minLength: 4, maxLength: 4 });
  const chart = fc.tuple(fc.array(column, { maxLength: 5 }), fc.integer({ min: 1, max: 32 }));
  fc.assert(
    fc.property(chart, chart, (a, b) => {
      transition(horizonDriver, options(...a), options(...b));
      transition(ridgelineDriver, options(...a), options(...b));
    }),
    {
      numRuns: 32,
      examples: [
        [
          [
            [
              [0, -4, 3, 0],
              [1, 1, 0, 0],
            ],
            32,
          ],
          [
            [
              [0, -4, 3, 0],
              [1, 1, 0, 0],
            ],
            1,
          ],
        ],
        [
          [
            [
              [2, 1, 1, 0],
              [2, 1, 1, 0],
            ],
            3,
          ],
          [
            [
              [2, NaN, 1, 0],
              [2, 1, 1, 0],
            ],
            3,
          ],
        ],
      ],
    },
  );
});

function serverTree<S, P>(driver: ChartDriver<Options, S, P>, opts: Options) {
  let root!: VirtualElement;
  const frame = renderToString(
    {
      ...driver,
      measureAndRender(s, env, svg, mask) {
        driver.measureAndRender(s, env, svg, mask);
        root = svg as unknown as VirtualElement;
      },
    },
    opts,
    { ...size, idPrefix: "lanes" },
  );
  const copy = (el: VirtualElement): Parsed => ({
    tag: el.localName,
    attributes: Object.fromEntries(el.attrEntries()),
    ns: el.namespaceURI,
    text: el.children.length ? "" : el.textContent,
    children: el.children.map(copy),
  });
  const html = (
    tag: string,
    attributes: Record<string, string>,
    children: Parsed[] = [],
    text = "",
  ): Parsed => ({ tag, attributes, children, text, ns: null });
  return loadFixture(
    html(
      "figure",
      {
        class: "axylo axylo-figure",
        role: "figure",
        "aria-label": opts.label,
        "aria-describedby": "lanes-summary",
        "data-axylo-ssr": "1",
        "data-axylo-driver": driver.kind + " 1 en",
      },
      [
        html(
          "p",
          { id: "lanes-summary", class: "axylo-sr axylo-visually-hidden" },
          [],
          frame.summary,
        ),
        html("div", { class: "axylo-stage" }, [copy(root)]),
        html("div", {
          class: "axylo-sr axylo-visually-hidden",
          "aria-live": "polite",
          "aria-atomic": "true",
        }),
      ],
    ),
  );
}

async function checkAdoption<S, P>(
  driver: ChartDriver<Options, S, P>,
  first: number[],
  changed: number[],
  writes: number,
) {
  const columns = Array.from({ length: 96 }, () => first);
  const a = options(columns, 6);
  const b = options([changed, ...columns.slice(1)], 6);
  const { doc, host, svg } = serverTree(driver, a);
  const group = svg.children[4]!;
  const original = [...group.children];
  const clean = group.toHTML();
  svg.focus();
  const chart = hydrate(host as unknown as HTMLElement, driver, { options: a, size });
  await chart.ready;
  try {
    expect(doc.created).toBe(0);
    expect(doc.activeElement).toBe(svg);
    expect(group.toHTML()).toBe(clean);
    original.forEach((node, i) => expect(group.children[i]).toBe(node));
    const set = vi.spyOn(VirtualElement.prototype, "setAttribute");
    const erase = vi.spyOn(VirtualElement.prototype, "removeAttribute");
    const insert = vi.spyOn(VirtualElement.prototype, "insertBefore");
    const remove = vi.spyOn(VirtualElement.prototype, "remove");
    chart.update(b);
    doc.flush();
    const painted = [...set.mock.contexts, ...erase.mock.contexts].filter(
      (node): node is VirtualElement => node instanceof VirtualElement && node.parentNode === group,
    );
    expect(painted).toHaveLength(writes);
    for (const node of painted) expect(node.getAttribute("data-series")).toBe("0");
    expect(insert.mock.contexts.filter((parent) => parent === group)).toHaveLength(1);
    expect(remove.mock.contexts).toHaveLength(0);
    expect(doc.svgCreated).toBe(1);
    expect(group.children).toHaveLength(original.length + 1);
    const at = new Map(group.children.map((node) => [key(node), node]));
    for (const node of original) expect(at.get(key(node))).toBe(node);

    chart.resize(size.width - 1, size.height);
    doc.flush();
    const expected = fresh();
    draw(driver, expected, b, size.width - 1);
    expect(group.children.map((n) => n.toHTML())).toEqual(
      expected.children[4]!.children.map((n) => n.toHTML()),
    );
    for (const node of group.children) expect(node).toBe(at.get(key(node)));
    chart.update(a);
    doc.flush();
    expect(group.children).toHaveLength(original.length);
    original.forEach((node, i) => expect(group.children[i]).toBe(node));
    expect(doc.activeElement).toBe(svg);
  } finally {
    vi.restoreAllMocks();
    chart.destroy();
  }
}

it("adopts horizon paths and adds one negative band without repainting later lanes", async () => {
  // Eight existing band outlines change. The new band receives its seven drawing attributes.
  await checkAdoption(horizonDriver, [6, -1.5, 2, 1], [6, -2.5, 2, 1], 8 + 7);
});

it("adopts ridge paths and adds one isolated point without repainting later lanes", async () => {
  // The shortened fill and stroke each get a new d. The new point path has four attributes.
  await checkAdoption(ridgelineDriver, [2, 1, 1, 0], [2, NaN, 1, 0], 2 + 4);
});
