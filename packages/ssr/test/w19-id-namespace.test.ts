// Spec A1: "Element ids are unique per chart … a 24-chart page has no duplicate ids."
// A page routinely holds charts drawn by two copies of the library: the server's and the browser's. Each copy
// numbers its SVG fragments (clipPath, gradient, marker) from its own module counter, so both start at 1.
// `url(#id)` resolves to the first match in the document, so a shared id clips or fills one chart with the
// other chart's fragment. These tests hold the server to ids the browser's copy can never issue.
import fc from "fast-check";
import { describe, expect, it, vi } from "vitest";
import { areaDriver, barDriver, lineDriver, scatterDriver, treeDriver } from "axylo";
import type { ChartDriver } from "axylo/shell";
import { renderToString } from "../src/index.js";
import { SVG_NS, type VirtualElement } from "../src/vdom.js";
import { DocumentFixture, loadFixture, type Parsed } from "./hydration-dom.js";

const series = { x: [1, 2, 3, 4], series: [{ name: "A", values: [1, 3, 2, 4] }] };
const hierarchy = {
  id: "root",
  label: "Company",
  children: [
    { id: "eng", label: "Engineering", children: [{ id: "core", label: "Core", value: 45 }] },
    { id: "ops", label: "Operations", value: 30 },
  ],
};
type AnyDriver = ChartDriver<unknown, unknown, unknown, unknown>;
interface Case {
  readonly key: "lineDriver" | "areaDriver" | "barDriver" | "scatterDriver" | "treeDriver";
  readonly driver: AnyDriver;
  readonly options: unknown;
}
const CASES: readonly Case[] = [
  { key: "lineDriver", driver: lineDriver as AnyDriver, options: { label: "Line", data: series } },
  { key: "areaDriver", driver: areaDriver as AnyDriver, options: { label: "Area", data: series } },
  {
    key: "barDriver",
    driver: barDriver as AnyDriver,
    options: { label: "Bar", categories: ["Q1", "Q2"], series: [{ name: "S", values: [3, 5] }] },
  },
  {
    key: "scatterDriver",
    driver: scatterDriver as AnyDriver,
    options: { label: "Scatter", series: [{ name: "G", x: [1, 2, 3], y: [3, 6, 4] }] },
  },
  {
    key: "treeDriver",
    driver: treeDriver as AnyDriver,
    options: { label: "Icicle", data: hierarchy, layout: "icicle" },
  },
];

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', "#39": "'" };
const decode = (value: string) =>
  value.replace(/&(amp|lt|gt|quot|#39);/g, (_, e: string) => ENTITIES[e]!);
const attrValues = (html: string, name: string) =>
  [...html.matchAll(new RegExp(`\\s${name}="([^"]*)"`, "g"))].map((m) => decode(m[1]!));
const urlRefs = (html: string) => [...html.matchAll(/url\(#([^)]*)\)/g)].map((m) => decode(m[1]!));

function walk(root: VirtualElement, visit: (el: VirtualElement) => void): void {
  visit(root);
  for (const child of root.children) walk(child, visit);
}
function idsIn(root: VirtualElement): string[] {
  const ids: string[] = [];
  walk(root, (el) => {
    const id = el.getAttribute("id");
    if (id) ids.push(id);
  });
  return ids;
}
function refsIn(root: VirtualElement): string[] {
  const refs: string[] = [];
  walk(root, (el) => {
    for (const [key, value] of el.attrEntries())
      if (key !== "id") for (const m of value.matchAll(/url\(#([^)]*)\)/g)) refs.push(m[1]!);
  });
  return refs;
}
const duplicates = (ids: readonly string[]) => ids.filter((id, i) => ids.indexOf(id) !== i);

/** A second copy of the library, with every module counter back at zero, as the browser loads it. */
async function browserCopy() {
  vi.resetModules();
  const [charts, shell, client] = await Promise.all([
    import("axylo"),
    import("axylo/shell"),
    import("../src/client.js"),
  ]);
  return { charts, mount: shell.mount, hydrate: client.hydrate };
}

async function mountIn(
  doc: DocumentFixture,
  mount: Awaited<ReturnType<typeof browserCopy>>["mount"],
  driver: AnyDriver,
  options: unknown,
  width: number,
  height: number,
) {
  const host = doc.createElement("div");
  host.clientWidth = width;
  host.clientHeight = height;
  doc.body.append(host);
  const chart = mount(host as unknown as HTMLElement, driver, { options, size: { width, height } });
  doc.flush();
  await chart.ready;
  doc.flush();
  return { host, chart };
}

describe("@axylo/ssr ids stay out of the client's id namespace", () => {
  it("rewrites references that occur before the referenced node", () => {
    const driver: typeof lineDriver = {
      ...lineDriver,
      measureAndRender(_state, _env, element) {
        const svg = element as unknown as VirtualElement;
        const doc = svg.ownerDocument;
        svg.setAttribute("xmlns:xlink", "http://www.w3.org/1999/xlink");
        const use = doc.createElementNS(SVG_NS, "use");
        use.setAttribute("href", "#shape");
        use.setAttribute("xlink:href", "#shape");
        use.setAttribute("clip-path", "url(#clip)");
        const defs = doc.createElementNS(SVG_NS, "defs");
        const shape = doc.createElementNS(SVG_NS, "path");
        shape.setAttribute("id", "shape");
        const clip = doc.createElementNS(SVG_NS, "clipPath");
        clip.setAttribute("id", "clip");
        defs.append(shape, clip);
        svg.append(use, defs);
      },
    };
    const { html, svg } = renderToString(driver, { data: series }, { idPrefix: "tile" });
    expect(svg).toContain(
      '<use href="#tile-id-0" xlink:href="#tile-id-0" clip-path="url(#tile-id-1)"/>' +
      '<defs><path id="tile-id-0"/><clipPath id="tile-id-1"/></defs>',
    );
    expect(html).toContain(svg);
  });

  it("a chart mounted by the browser's copy never reissues an id the server sent", async () => {
    const serverIds = CASES.flatMap((c) =>
      attrValues(renderToString(c.driver, c.options, { width: 640, height: 360 }).html, "id"),
    );
    // Every case contributes a summary id; the cartesian and icicle cases also contribute fragment ids.
    expect(serverIds.length).toBeGreaterThan(CASES.length);

    const { charts, mount } = await browserCopy();
    const doc = new DocumentFixture();
    const fragmentIds: string[] = [];
    for (const c of CASES) {
      const { host } = await mountIn(doc, mount, charts[c.key] as AnyDriver, c.options, 300, 200);
      const svg = host.firstElementChild!.children[1]!.firstElementChild!;
      fragmentIds.push(...idsIn(svg));
    }
    // The collision needs the client to name fragments at all; without this the test would pass vacuously.
    expect(fragmentIds.length).toBeGreaterThan(0);
    const clientIds = idsIn(doc.body);
    expect(clientIds.filter((id) => serverIds.includes(id))).toEqual([]);
  });

  it("a hydrated server chart and a chart mounted beside it keep separate clip paths", async () => {
    const options = { label: "Trace", data: series };
    // A server process that has just started: its counters are where the browser's will be on page load.
    vi.resetModules();
    const server = await import("../src/index.js");
    const serverLine = (await import("axylo")).lineDriver;
    let serverSvg!: VirtualElement;
    const rendered = server.renderToString(
      {
        ...serverLine,
        measureAndRender(s, e, el, mask) {
          serverLine.measureAndRender(s, e, el, mask);
          serverSvg = el as unknown as VirtualElement;
        },
      },
      options,
      { width: 640, height: 360 },
    );
    const summaryId = attrValues(rendered.html, "aria-describedby")[0]!;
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
    const hidden = "axylo-sr axylo-visually-hidden";
    const { doc, host, figure, svg } = loadFixture(
      node(
        "figure",
        {
          class: "axylo axylo-figure",
          role: "figure",
          "aria-label": "Trace",
          "aria-describedby": summaryId,
          "data-axylo-ssr": "1",
          "data-axylo-driver": "line 1 en",
        },
        [
          node("p", { id: summaryId, class: hidden }, [], rendered.summary),
          node("div", { class: "axylo-stage" }, [copy(serverSvg)]),
          node("div", { class: hidden, "aria-live": "polite", "aria-atomic": "true" }),
        ],
      ),
    );

    const { charts, mount, hydrate } = await browserCopy();
    const hydrated = hydrate(host as unknown as HTMLElement, charts.lineDriver, {
      options,
      size: { width: 640, height: 360 },
    });
    doc.flush();
    await hydrated.ready;
    doc.flush();
    // The server nodes were adopted in place, so the server's fragment ids are still in the document.
    expect(host.firstElementChild).toBe(figure);
    expect(figure.children[1]!.firstElementChild).toBe(svg);

    const second = await mountIn(doc, mount, charts.lineDriver as AnyDriver, options, 300, 200);
    const secondSvg = second.host.firstElementChild!.children[1]!.firstElementChild!;

    expect(duplicates(idsIn(doc.body))).toEqual([]);
    // Each chart's clip reference resolves inside its own SVG, so neither is clipped to the other's plot.
    for (const own of [svg, secondSvg]) {
      const refs = refsIn(own);
      expect(refs.length).toBeGreaterThan(0);
      const ids = idsIn(own);
      for (const ref of refs) expect(ids).toContain(ref);
    }
    hydrated.destroy();
    second.chart.destroy();
  });

  it("for any page of charts rendered without idPrefix, ids are unique, self-contained and server-scoped", () => {
    fc.assert(
      fc.property(
        fc.array(
          fc.record({
            index: fc.nat({ max: CASES.length - 1 }),
            width: fc.integer({ min: 120, max: 900 }),
            height: fc.integer({ min: 80, max: 600 }),
            includeTable: fc.boolean(),
          }),
          { minLength: 2, maxLength: 6 },
        ),
        (page) => {
          const pageIds: string[] = [];
          for (const { index, width, height, includeTable } of page) {
            const c = CASES[index]!;
            const { html, svg } = renderToString(c.driver, c.options, {
              width,
              height,
              includeTable,
            });
            const ids = attrValues(html, "id");
            expect(attrValues(html, "aria-describedby")).toEqual([ids[0]]);
            for (const ref of urlRefs(html)) expect(ids).toContain(ref);
            // The standalone SVG carries the same fragments as the figure.
            expect(attrValues(svg, "id")).toEqual(ids.slice(1));
            for (const id of ids) expect(id.startsWith("axylo-ssr-")).toBe(true);
            pageIds.push(...ids);
          }
          expect(duplicates(pageIds)).toEqual([]);
        },
      ),
      { numRuns: 40 },
    );
  });
});

describe("@axylo/ssr idPrefix always yields ids that resolve", () => {
  // In an id, whitespace splits `aria-describedby` into several tokens. In an unquoted `url(#…)`, whitespace,
  // quotes, parentheses, a backslash or a control character end or invalidate the token.
  const UNSAFE = /[\s\x00-\x1f\x7f"'()\\]/;
  const prefixes = fc.oneof(
    fc.string(),
    fc.constantFrom(
      "Q3 revenue (EU)",
      'say "hi"',
      "it's",
      "tab\there",
      "line\nbreak",
      "back\\slash",
      "nbsp gap",
      "/reports/2026?id=7&v=<b>",
    ),
  );

  it("for any prefix, the summary is still described and every fragment reference still matches", () => {
    fc.assert(
      fc.property(prefixes, fc.constantFrom(CASES[0]!, CASES[1]!, CASES[4]!), (idPrefix, c) => {
        const { html } = renderToString(c.driver, c.options, { width: 640, height: 360, idPrefix });
        const ids = attrValues(html, "id");
        for (const id of ids) expect(UNSAFE.test(id)).toBe(false);
        expect(duplicates(ids)).toEqual([]);
        expect(attrValues(html, "aria-describedby")).toEqual([ids[0]]);
        const refs = urlRefs(html);
        expect(refs.length).toBeGreaterThan(0);
        for (const ref of refs) expect(ids).toContain(ref);
      }),
      { numRuns: 60 },
    );
  });

  it("leaves a prefix that is already a valid id untouched", () => {
    for (const idPrefix of ["rev", "chart_1.a:b", "café-été", "收入"]) {
      const { html } = renderToString(lineDriver, CASES[0]!.options as never, { idPrefix });
      const ids = attrValues(html, "id");
      expect(ids[0]).toBe(`${idPrefix}-summary`);
      expect(ids[1]).toBe(`${idPrefix}-id-0`);
    }
  });
});

describe("@axylo/ssr dpr taken from a request", () => {
  // `Number(headers["sec-ch-dpr"])` is NaN when the hint is absent, and a client may send any number at all.
  // The default ratio is 1, so a ratio that is not a positive finite number renders as 1 does.
  it("for any ratio that is not a positive finite number, renders exactly as the default ratio", () => {
    fc.assert(
      fc.property(
        fc.oneof(
          fc.constantFrom(Number.NaN, 0, -1, -2, Number.POSITIVE_INFINITY),
          fc.double({ max: 0, noNaN: true }),
        ),
        fc.nat({ max: CASES.length - 1 }),
        (dpr, index) => {
          const c = CASES[index]!;
          const size = { width: 640, height: 360, idPrefix: "d" };
          const expected = renderToString(c.driver, c.options, { ...size, dpr: 1 });
          expect(renderToString(c.driver, c.options, { ...size, dpr }).html).toBe(expected.html);
        },
      ),
      { numRuns: 60 },
    );
  });

  it("for any positive finite ratio, the hydration marker carries that ratio", () => {
    fc.assert(
      fc.property(
        fc.double({ min: 0.25, max: 8, noNaN: true }),
        fc.nat({ max: CASES.length - 1 }),
        (dpr, index) => {
          const c = CASES[index]!;
          const { html } = renderToString(c.driver, c.options, { width: 640, height: 360, dpr });
          expect(attrValues(html, "data-axylo-driver")).toEqual([`${c.driver.kind} ${dpr} en`]);
        },
      ),
      { numRuns: 40 },
    );
  });
});
