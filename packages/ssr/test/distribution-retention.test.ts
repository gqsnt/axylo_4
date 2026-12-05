import fc from "fast-check";
import { expect, it, vi } from "vitest";
import { boxplotDriver } from "axylo/charts/boxplot";
import { violinDriver } from "axylo/charts/violin";
import type { ChartDriver } from "axylo/shell";
import { hydrate } from "../src/client.js";
import { renderToString } from "../src/index.js";
import { SVG_NS, VirtualDocument, VirtualElement } from "../src/vdom.js";
import { loadFixture, type Parsed } from "./hydration-dom.js";

const size = { width: 640, height: 360 };
const fresh = () => new VirtualDocument().createElementNS(SVG_NS, "svg");
const sample = [1, 2, 3, 4, 5];
const outlier = [1, 2, 3, 4, 50];
const options = (categories: readonly number[], inner = true) => ({
  label: "Distributions",
  inner,
  points: 16,
  series: categories.map((v, i) => ({ name: "Group " + i, values: [[], sample, outlier][v]! })),
});
type Options = ReturnType<typeof options>;

function draw<S, P>(
  driver: ChartDriver<Options, S, P>,
  svg: VirtualElement,
  opts: Options,
  width: number,
) {
  const prepared = driver.prepare(opts, { report() {} });
  if (!prepared.ok) throw new Error("Valid fixture was rejected");
  driver.measureAndRender(
    prepared.state,
    { ...size, width, locale: "en", theme: { values: {}, forcedColors: false } },
    svg as unknown as SVGSVGElement,
    prepared.dirty,
  );
  return prepared.state;
}

function checkTransition<S, P>(
  driver: ChartDriver<Options, S, P>,
  before: Options,
  after: Options,
) {
  const svg = fresh();
  draw(driver, svg, before, size.width);
  const group = svg.children[4]!;
  const key = (node: VirtualElement) =>
    node.getAttribute("data-index") + "/" + node.getAttribute("class");
  const original = new Map(group.children.map((node) => [key(node), node]));
  for (const width of [size.width, 420]) {
    const state = draw(driver, svg, after, width);
    const lookup = driver.createLookup!(state);
    const expected: string[] = [];
    for (const [i, series] of after.series.entries()) {
      if (!series.values.length) {
        expect(driver.focusCoords!(state, i)).toBeNull();
        continue;
      }
      const roles =
        driver.kind === "boxplot"
          ? ["whiskers", "iqr", "median", ...(series.values === outlier ? ["outliers"] : [])]
          : ["density", ...(after.inner ? ["iqr", "median"] : [])];
      expected.push(...roles.map((role) => i + "/axylo-" + driver.kind + "-" + role));
      const focus = driver.focusCoords!(state, i)!;
      expect(lookup.hit(focus.x, focus.y)?.index).toBe(i);
      expect(driver.readPoint(state, i)?.text).toContain(series.name + ": median 3");
    }
    expect(group.children.map(key)).toEqual(expected);
    for (const node of group.children) {
      const prior = original.get(key(node));
      if (prior) expect(node).toBe(prior);
      else original.set(key(node), node);
    }
    const clean = fresh();
    draw(driver, clean, after, width);
    // Independently mounted charts must have distinct fragment IDs; compare the full referenced trees.
    const normalized = (root: VirtualElement) => root.toHTML().replace(/axylo-clip-\d+/g, "clip");
    expect(normalized(svg)).toBe(normalized(clean));
  }
}

it("retains each surviving category and role across sparse updates and resize", () => {
  const categories = fc.array(fc.integer({ min: 0, max: 2 }), { minLength: 1, maxLength: 8 });
  fc.assert(
    fc.property(categories, categories, fc.boolean(), fc.boolean(), (a, b, x, y) => {
      checkTransition(boxplotDriver, options(a, x), options(b, y));
      checkTransition(violinDriver, options(a, x), options(b, y));
    }),
    {
      numRuns: 40,
      examples: [
        [[1, 1, 2], [2, 1, 2], true, true],
        [[1, 1, 2], [0, 1, 2], true, false],
      ],
    },
  );
});

it("adds an outlier or clears a violin without moving or repainting later categories", () => {
  const box = fresh(),
    violin = fresh();
  // A second outlier anchors the y domain, so every surviving mark has exactly the same geometry.
  const categories: number[] = Array.from({ length: 64 }, (_, i) => (i === 1 ? 2 : 1));
  const initial = options(categories);
  // Replacing the duplicate 4 with 50 preserves both hinges, the median and the high whisker.
  initial.series[0]!.values = [1, 2, 3, 4, 4];
  draw(boxplotDriver, box, initial, size.width);
  draw(violinDriver, violin, initial, size.width);
  const boxGroup = box.children[4]!,
    violinGroup = violin.children[4]!;
  const surviving = new Set<unknown>([
    ...boxGroup.children,
    ...violinGroup.children.filter((node) => node.getAttribute("data-index") !== "0"),
  ]);
  const writes = vi.spyOn(VirtualElement.prototype, "setAttribute");
  const erases = vi.spyOn(VirtualElement.prototype, "removeAttribute");
  const removes = vi.spyOn(VirtualElement.prototype, "remove");
  const inserts = vi.spyOn(VirtualElement.prototype, "insertBefore");
  try {
    categories[0] = 2;
    draw(boxplotDriver, box, options(categories), size.width);
    categories[0] = 0;
    draw(violinDriver, violin, options(categories), size.width);
    expect(inserts.mock.contexts.filter((parent) => parent === boxGroup)).toHaveLength(1);
    expect(inserts.mock.contexts).not.toContain(violinGroup);
    expect(removes.mock.contexts).toHaveLength(3);
    for (const node of [...writes.mock.contexts, ...erases.mock.contexts, ...removes.mock.contexts])
      expect(surviving.has(node)).toBe(false);
  } finally {
    vi.restoreAllMocks();
  }
});

function parsed(el: VirtualElement): Parsed {
  return {
    tag: el.localName,
    attributes: Object.fromEntries(el.attrEntries()),
    text: el.children.length ? "" : el.textContent,
    children: el.children.map(parsed),
    ns: el.namespaceURI,
  };
}

function boxFixture(opts: Options) {
  let root!: VirtualElement;
  const frame = renderToString(
    {
      ...boxplotDriver,
      measureAndRender(s, env, svg, dirty) {
        boxplotDriver.measureAndRender(s, env, svg, dirty);
        root = svg as unknown as VirtualElement;
      },
    },
    opts,
    { ...size, idPrefix: "boxes" },
  );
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
        "aria-describedby": "boxes-summary",
        "data-axylo-ssr": "1",
        "data-axylo-driver": "boxplot 1 en",
      },
      [
        html(
          "p",
          { id: "boxes-summary", class: "axylo-sr axylo-visually-hidden" },
          [],
          frame.summary,
        ),
        html("div", { class: "axylo-stage" }, [parsed(root)]),
        html("div", {
          class: "axylo-sr axylo-visually-hidden",
          "aria-live": "polite",
          "aria-atomic": "true",
        }),
      ],
    ),
  );
}

it("adopts parsed category marks and retains the focused SVG on an outlier update", async () => {
  const opts = options([1, 1, 2]);
  const { doc, svg, host } = boxFixture(opts);
  const group = svg.children[4]!,
    existing = [...group.children];
  svg.focus();
  const chart = hydrate(host as unknown as HTMLElement, boxplotDriver, { options: opts, size });
  await chart.ready;
  expect(doc.created).toBe(0);
  existing.forEach((node, i) => expect(group.children[i]).toBe(node));
  chart.update(options([2, 1, 2]));
  doc.flush();
  expect(group.children).toHaveLength(existing.length + 1);
  existing.forEach((node, i) => expect(group.children[i + (i >= 3 ? 1 : 0)]).toBe(node));
  expect(doc.activeElement).toBe(svg);
  svg.dispatch("keydown", "End");
  expect(chart.readout()?.point.seriesIndex).toBe(2);
  chart.destroy();
});

it("repairs mismatched server marks without replacing their matching siblings", async () => {
  const opts = options([1, 1, 2]);
  const { doc, svg, host } = boxFixture(opts);
  const group = svg.children[4]!,
    existing = [...group.children];
  const clean = group.toHTML();
  existing[0]!.setAttribute("data-stale", "true");
  existing[1]!.append(doc.createElementNS(SVG_NS, "title"));
  existing[2]!.textContent = "stale";
  group.append(doc.createElementNS(SVG_NS, "path"));
  const chart = hydrate(host as unknown as HTMLElement, boxplotDriver, { options: opts, size });
  await chart.ready;
  expect(group.toHTML()).toBe(clean);
  for (const [i, node] of existing.entries()) {
    if (i < 3) expect(node.parentNode).toBeNull();
    else expect(group.children[i]).toBe(node);
  }
  chart.destroy();
});
