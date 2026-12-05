import fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { ChartDriver } from "axylo/shell";
import {
  barDriver,
  donutDriver,
  funnelDriver,
  heatmapDriver,
  lineDriver,
  sankeyDriver,
  treemapDriver,
} from "axylo";
import { hydrate } from "../src/client.js";
import { renderTableHtml, renderToString } from "../src/index.js";
import { escapeAttr, escapeText, SVG_NS, type VirtualElement } from "../src/vdom.js";
import { loadFixture, type Parsed } from "./hydration-dom.js";

// XML 1.0 (fifth edition) production [2]:
//   Char ::= #x9 | #xA | #xD | [#x20-#xD7FF] | [#xE000-#xFFFD] | [#x10000-#x10FFFF]
// Anything else is a fatal well-formedness error, raw or as a character reference. In UTF-16 code units the
// excluded scalar values are the C0 controls other than tab, line feed and carriage return, and U+FFFE/U+FFFF.
// (An unpaired surrogate is not a scalar value; a UTF-8 encoder writes U+FFFD for it, which is a Char.)
const NOT_XML_CHAR = /[\0-\x08\x0B\x0C\x0E-\x1F\uFFFE\uFFFF]/;

// Labels as they arrive from a pasted spreadsheet or a database column: a soft line break stored as a
// vertical tab, a form feed, a NUL from a fixed-width export, a unit separator, and a noncharacter.
const VT = "North\x0BEast";
const FF = "South\x0CWest";
const NUL = "Padded\0\0";
const US = "Field\x1FSep";
const NONCHAR = "Edge\uFFFE\uFFFF";
const TITLE = "Revenue\x0Bby region\x01";

interface Case {
  readonly name: string;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  readonly driver: ChartDriver<any, any, any, never>;
  readonly options: unknown;
}

const CASES: readonly Case[] = [
  {
    name: "line series names",
    driver: lineDriver,
    options: {
      label: TITLE,
      data: {
        x: [1, 2, 3],
        series: [
          { name: VT, values: [1, 3, 2] },
          { name: NUL, values: [2, 1, 3] },
        ],
      },
    },
  },
  {
    name: "bar categories",
    driver: barDriver,
    options: {
      label: TITLE,
      categories: [VT, FF, NUL, US],
      series: [{ name: NONCHAR, values: [4, 3, 2, 1] }],
    },
  },
  {
    name: "donut slices",
    driver: donutDriver,
    options: {
      label: TITLE,
      data: [
        { label: VT, value: 40 },
        { label: US, value: 35 },
        { label: NONCHAR, value: 25 },
      ],
    },
  },
  {
    name: "heatmap axes",
    driver: heatmapDriver,
    options: {
      label: TITLE,
      rows: 2,
      cols: 2,
      xLabels: [VT, NUL],
      yLabels: [FF, US],
      values: [1, 2, 3, 4],
    },
  },
  {
    name: "funnel stages",
    driver: funnelDriver,
    options: {
      label: TITLE,
      stages: [
        { name: VT, value: 100 },
        { name: US, value: 40 },
      ],
    },
  },
  {
    name: "sankey nodes",
    driver: sankeyDriver,
    options: {
      label: TITLE,
      links: [
        { source: VT, target: NUL, value: 4 },
        { source: FF, target: NUL, value: 3 },
      ],
    },
  },
  {
    name: "treemap nodes",
    driver: treemapDriver,
    options: {
      label: TITLE,
      data: {
        id: "r",
        label: US,
        children: [
          { id: "a", label: VT, value: 6 },
          { id: "b", label: NONCHAR, value: 4 },
        ],
      },
    },
  },
];

describe("@axylo/ssr output is well-formed XML whatever the labels hold", () => {
  for (const c of CASES) {
    it(`${c.name}: standalone svg, figure html and table carry only XML characters`, () => {
      const out = renderToString(c.driver, c.options, { includeTable: true });
      expect(NOT_XML_CHAR.test(out.svg)).toBe(false);
      expect(NOT_XML_CHAR.test(out.html)).toBe(false);
      expect(NOT_XML_CHAR.test(renderTableHtml(c.driver, c.options))).toBe(false);
      // The accessible name is the title with its soft break read as a space and the stray control gone.
      expect(out.svg).toContain('aria-label="Revenue by region"');
      expect(out.html).toContain('aria-label="Revenue by region"');
    });
  }

  it("a soft line break keeps its two words apart in the table; other controls leave nothing behind", () => {
    const table = renderTableHtml(barDriver, {
      label: "T",
      categories: [VT, FF, NUL, US],
      series: [{ name: NONCHAR, values: [4, 3, 2, 1] }],
    });
    expect(table).toContain("<td>North East</td>");
    expect(table).toContain("<td>South West</td>");
    expect(table).toContain("<td>Padded</td>");
    expect(table).toContain("<td>FieldSep</td>");
    expect(table).toContain('<th scope="col">Edge</th>');
  });

  it("labels without such characters are written exactly as before", () => {
    expect(escapeText("Tab\there\nline\r\n<b> & \"q\" 'a' é 日本 😀 \x7F\x85")).toBe(
      "Tab\there\nline\r\n&lt;b&gt; &amp; \"q\" 'a' é 日本 😀 \x7F\x85",
    );
    expect(escapeAttr("Tab\there\n<b> & \"q\" 'a' é 😀")).toBe(
      "Tab\there\n&lt;b&gt; &amp; &quot;q&quot; &#39;a&#39; é 😀",
    );
  });
});

describe("escapeText / escapeAttr properties", () => {
  const unescape = (s: string): string =>
    s.replace(/&(amp|lt|gt|quot|#39);/g, (_m, e: string) =>
      e === "amp" ? "&" : e === "lt" ? "<" : e === "gt" ? ">" : e === "quot" ? '"' : "'",
    );
  // Units biased towards the dangerous ones, so every run mixes them with ordinary text.
  const unit = fc.oneof(
    fc.integer({ min: 0, max: 0x1f }).map((n) => String.fromCharCode(n)),
    fc.constantFrom("&", "<", ">", '"', "'", "\uFFFE", "\uFFFF", "\uFFFD", "é", "😀", " ", "a"),
    fc.string({ unit: "grapheme", maxLength: 3 }),
  );
  const text = fc.array(unit, { maxLength: 24 }).map((parts) => parts.join(""));

  it("for any string, the escaped text holds only XML characters and no markup", () => {
    fc.assert(
      fc.property(text, (s) => {
        const t = escapeText(s),
          a = escapeAttr(s);
        expect(NOT_XML_CHAR.test(t)).toBe(false);
        expect(NOT_XML_CHAR.test(a)).toBe(false);
        expect(/[<>]/.test(t)).toBe(false);
        expect(/[<>"']/.test(a)).toBe(false);
        expect(/&(?!(?:amp|lt|gt|quot|#39);)/.test(t + a)).toBe(false);
      }),
    );
  });

  it("for any string, what a parser reads back is the input with soft breaks as spaces and the rest removed", () => {
    fc.assert(
      fc.property(text, (s) => {
        const want = s.replace(/[\x0B\x0C]/g, " ").replace(/[\0-\x08\x0E-\x1F\uFFFE\uFFFF]/g, "");
        expect(unescape(escapeText(s))).toBe(want);
        expect(unescape(escapeAttr(s))).toBe(want);
      }),
    );
  });
});

// Hydration adopts server markup only when the figure's name and summary are the ones the client computes.
// A label that lost a character on the server no longer matches, so the client must draw the chart itself
// rather than adopt, and must leave exactly one figure behind.
describe("hydrating a figure whose label lost a character on the server", () => {
  const size = { width: 640, height: 360 };
  const options = {
    label: "Trace\x0Bone",
    data: { x: [1, 2, 3, 4], series: [{ name: "A", values: [1, 3, 2, 4] }] },
  };

  it("declines adoption and mounts a fresh chart in place of the server figure", async () => {
    let drawn!: VirtualElement;
    const rendered = renderToString(
      {
        ...lineDriver,
        measureAndRender(s, e, el, mask) {
          lineDriver.measureAndRender(s, e, el, mask);
          drawn = el as unknown as VirtualElement;
        },
      },
      options,
      { ...size, idPrefix: "w20" },
    );
    expect(rendered.html).toContain('aria-label="Trace one"');
    const node = (
      tag: string,
      attributes: Record<string, string>,
      children: Parsed[] = [],
      text = "",
    ): Parsed => ({ tag, attributes, children, text, ns: null });
    const copy = (el: VirtualElement): Parsed => ({
      ...node(
        el.localName,
        Object.fromEntries([...el.attrEntries()].map(([k, v]) => [k, escapeAttr(v)])),
        el.children.map(copy),
        el.children.length ? "" : escapeText(el.textContent),
      ),
      ns: SVG_NS,
    });
    // The tree a browser builds from `rendered.html`: every name and text as the server wrote it.
    const { host, figure } = loadFixture(
      node(
        "figure",
        {
          class: "axylo axylo-figure",
          role: "figure",
          "aria-label": "Trace one",
          "aria-describedby": "w20-summary",
          "data-axylo-ssr": "1",
          "data-axylo-driver": "line 1 en",
        },
        [
          node(
            "p",
            { id: "w20-summary", class: "axylo-sr axylo-visually-hidden" },
            [],
            escapeText(rendered.summary),
          ),
          node("div", { class: "axylo-stage" }, [copy(drawn)]),
          node("div", {
            class: "axylo-sr axylo-visually-hidden",
            "aria-live": "polite",
            "aria-atomic": "true",
          }),
        ],
      ),
    );
    const chart = hydrate(host as unknown as HTMLElement, lineDriver, { options, size });
    await chart.ready;
    const figures = host.children.filter((c) => c.localName === "figure");
    expect(figures).toHaveLength(1);
    expect(figures[0]).not.toBe(figure);
    expect(figures[0]!.hasAttribute("data-axylo-ssr")).toBe(false);
    expect(figure.parentNode).toBeNull();
    chart.destroy();
  });
});
