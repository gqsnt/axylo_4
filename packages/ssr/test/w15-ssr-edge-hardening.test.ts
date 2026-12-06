// Two server-only edge cases, each held to what the browser does with the same input.
//
// 1. A server locale is often the POSIX or ICU spelling, with underscores: `de_DE`, and with a script subtag
//    `zh_Hans_CN`, `sr_Latn_RS`. BCP 47 spells the same tags with hyphens, and the hyphen spelling is what the
//    browser's copy formats with. Every underscore is a separator, not only the first one.
// 2. `url("#id")` and `url('#id')` are the same reference as `url(#id)` (CSS Values: a url() may be quoted; the
//    core SVG export already reads all three). The server renames every fragment id, so a reference it does not
//    follow points at nothing and the clip, mask or fill is dropped without an error.
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { lineDriver } from "axylo";
import type { ChartDriver } from "axylo/shell";
import { renderToString } from "../src/index.js";
import { SVG_NS } from "../src/vdom.js";

type AnyDriver = ChartDriver<unknown, unknown, unknown, unknown>;
const TREND = {
  label: "Trend",
  data: { x: [1, 2, 3], series: [{ name: "A", values: [1234.5, 2345.5, 3456.5] }] },
};
const render = (locale: string) =>
  renderToString(lineDriver, TREND, { locale, idPrefix: "t", includeTable: true });
// The marker repeats the locale as given, which is the one place the two spellings may differ.
const withoutMarker = (html: string) => html.replace(/ data-axylo-driver="[^"]*"/, "");

describe("W15 locale: every underscore separates subtags", () => {
  it("formats de_Latn_DE as German, as it formats de_DE", () => {
    // German groups thousands with a period and marks decimals with a comma: 1234.5 is 1.234,5.
    for (const locale of ["de_DE", "de_Latn_DE"]) {
      const { html } = render(locale);
      expect(html, locale).toContain("<td>1.234,5</td>");
      expect(html, locale).not.toContain("<td>1,234.5</td>");
    }
  });

  it("renders any language_Script_REGION tag exactly as its hyphen spelling", () => {
    fc.assert(
      fc.property(
        fc.constantFrom("de", "fr", "es", "pt", "sr", "uz", "zh", "hi", "ar", "sv"),
        fc.constantFrom("Latn", "Cyrl", "Hans", "Hant", "Arab", "Deva"),
        fc.constantFrom("DE", "FR", "CH", "BR", "RS", "CN", "TW", "IN", "EG", "SE"),
        (language, script, region) => {
          const posix = render(`${language}_${script}_${region}`);
          const bcp47 = render(`${language}-${script}-${region}`);
          expect(posix.summary).toBe(bcp47.summary);
          expect(posix.svg).toBe(bcp47.svg);
          expect(withoutMarker(posix.html)).toBe(withoutMarker(bcp47.html));
        },
      ),
      { numRuns: 40 },
    );
  });

  it("still falls back to English for a value that is not a locale", () => {
    expect(render("not_a_locale_at_all!").html).toContain("<td>1,234.5</td>");
  });
});

type Quote = "" | '"' | "'";
/** A driver that clips, masks and fills one rect through fragments it names itself, as a custom driver may. */
function fragmentDriver(id: string, quotes: readonly [Quote, Quote, Quote]): AnyDriver {
  return {
    ...(lineDriver as AnyDriver),
    measureAndRender(_state: unknown, _env: unknown, svg: SVGSVGElement) {
      const make = (tag: string, attrs: Record<string, string>) => {
        const el = svg.ownerDocument.createElementNS(SVG_NS, tag);
        for (const name in attrs) el.setAttribute(name, attrs[name]!);
        return svg.appendChild(el);
      };
      const ref = (q: Quote) => `url(${q}#${id}${q})`;
      make("clipPath", { id });
      make("rect", { "clip-path": ref(quotes[0]), mask: ref(quotes[1]), fill: ref(quotes[2]) });
    },
  } as AnyDriver;
}
const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', "#39": "'" };
const decode = (value: string) =>
  value.replace(/&(amp|lt|gt|quot|#39);/g, (_, e: string) => ENTITIES[e]!);
const attr = (svg: string, name: string) =>
  decode(new RegExp(`\\s${name}="([^"]*)"`).exec(svg)?.[1] ?? "(absent)");
const target = (value: string) => /^url\(["']?#(.*?)["']?\)$/.exec(value)?.[1];

describe("W15 fragment ids: a quoted url() reference follows the renamed id", () => {
  it.each([['"'], ["'"], [""]] as const)("rewrites a url() written with the quote [%s]", (q) => {
    const { svg } = renderToString(fragmentDriver("clip", [q, q, q]), TREND, { idPrefix: "p" });
    // The option documents the name: the first fragment of prefix `p` is `p-id-0`.
    expect(svg).toContain('<clipPath id="p-id-0"/>');
    for (const name of ["clip-path", "mask", "fill"])
      expect(attr(svg, name), name).toBe("url(#p-id-0)");
  });

  it("leaves no reference to an id that is not in the output, for any id, prefix and quoting", () => {
    const quote = fc.constantFrom<Quote>("", '"', "'");
    fc.assert(
      fc.property(
        fc.stringMatching(/^[A-Za-z][A-Za-z0-9_.-]{0,12}$/),
        fc.option(fc.stringMatching(/^[A-Za-z][A-Za-z0-9_-]{0,8}$/), { nil: undefined }),
        fc.tuple(quote, quote, quote),
        (id, idPrefix, quotes) => {
          const { svg } = renderToString(fragmentDriver(id, quotes), TREND, { idPrefix });
          const renamed = attr(svg, "id");
          expect(renamed).not.toBe("(absent)");
          for (const name of ["clip-path", "mask", "fill"])
            expect(target(attr(svg, name)), name).toBe(renamed);
        },
      ),
      { numRuns: 60 },
    );
  });

  it("keeps a reference to an id the chart does not define as it was written", () => {
    const driver = fragmentDriver("clip", ["", "", ""]);
    const outside: AnyDriver = {
      ...driver,
      measureAndRender(state: unknown, env: unknown, svg: SVGSVGElement, dirty: number) {
        driver.measureAndRender(state, env as never, svg, dirty);
        svg.lastElementChild!.setAttribute("filter", 'url("#page-shadow")');
      },
    } as AnyDriver;
    const { svg } = renderToString(outside, TREND, { idPrefix: "p" });
    expect(attr(svg, "filter")).toBe('url("#page-shadow")');
  });
});
