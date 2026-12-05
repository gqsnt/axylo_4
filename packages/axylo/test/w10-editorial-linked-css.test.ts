// W10: a page that links dist/axylo.css makes the root line() skip its adopted sheet, so the linked sheet must carry
// the editorial frame and end-label rules; a side legend must leave the title, subtitle and source on full lines.
import sizeCaps from "../../../scripts/size-caps.json" with { type: "json" };
import { existsSync, readFileSync } from "node:fs";
import { gzipSync } from "node:zlib";
import { describe, expect, it } from "vitest";
// @ts-expect-error The build script is plain ESM without declarations.
import { linkedBaseCss, stylesheets } from "../../../scripts/build.mjs";
import { line } from "../src/defaults/line.js";
import { EDITORIAL_CSS } from "../src/features/editorial.js";
import { AXYLO_EDITORIAL_CSS, feelCss } from "../src/theme/feel-css.js";
import { FakeDocument, FakeElement } from "./hierarchy/fake-dom.js";

const caps = sizeCaps.gzip9Bytes as Record<string, number>;
const gz = (text: string | Buffer) => gzipSync(text, { level: 9 }).length;
const dist = (file: string) => new URL(`../dist/${file}`, import.meta.url);

// The selectors the editorial feature's own elements need (features/editorial.ts creates these classes).
const EDITORIAL_SELECTORS = [
  ".axylo-ed-title{",
  ".axylo-ed-sub,",
  ".axylo-ed-source{",
  ".axylo-ed-label{",
  "[data-axylo-size=l] .axylo-ed-label{",
];
const SIDE_RULE = "&[data-legend-side]>p{flex:0 0 100%}";

describe("W10 linked axylo.css carries the editorial rules", async () => {
  const { minifiedCombined, minifiedBase } = (await stylesheets()) as {
    minifiedCombined: string;
    minifiedBase: string;
  };

  it("the combined sheet has every frame and end-label selector", () => {
    for (const selector of EDITORIAL_SELECTORS) expect(minifiedCombined).toContain(selector);
    // The adopted copy and the linked copy are the same rules, so linking changes no cascade.
    expect(minifiedCombined.endsWith(AXYLO_EDITORIAL_CSS)).toBe(true);
    expect(EDITORIAL_CSS.endsWith(AXYLO_EDITORIAL_CSS)).toBe(true);
    // feelCss() stays the interaction sheet; the build appends the editorial rules after it.
    expect(feelCss()).not.toContain(AXYLO_EDITORIAL_CSS);
  });

  it("the combined sheet keeps the side-legend rule for the frame paragraphs", () => {
    expect(minifiedCombined).toContain(SIDE_RULE);
  });

  it("stays under the axylo/axylo.css and axylo/base.css gzip-9 caps", () => {
    expect(gz(minifiedCombined)).toBeLessThan(caps["axylo/axylo.css"]!);
    // dist/base.css is the base sheet with its linked-page marker.
    expect(gz(linkedBaseCss(minifiedBase) as string)).toBeLessThanOrEqual(caps["axylo/base.css"]!);
  });

  it("joins the feel parts into one axylo layer and leaves the editorial rules after it", () => {
    expect(minifiedCombined.match(/@layer axylo\{/g)?.length).toBe(1);
    expect(minifiedCombined.indexOf(".axylo-ed-title")).toBeGreaterThan(
      minifiedCombined.lastIndexOf("@layer axylo{"),
    );
  });

  // The built file is what a page links; it only exists after `npm run build`.
  it.runIf(existsSync(dist("axylo.css")))("dist/axylo.css is the combined sheet", () => {
    const linked = readFileSync(dist("axylo.css"), "utf8");
    expect(linked).toBe(minifiedCombined);
    for (const selector of EDITORIAL_SELECTORS) expect(linked).toContain(selector);
    expect(readFileSync(dist("style.css"), "utf8")).toBe(linked);
    expect(gz(linked)).toBeLessThan(caps["axylo/axylo.css"]!);
  });
});

// The repo's fake DOM with the element members a root mount touches (as in c20-editorial-ux).
class SizedElement extends FakeElement {
  override get id(): string {
    return super.id;
  }
  override set id(v: string) {
    this.setAttribute("id", v);
  }
  get localName(): string {
    return this.tagName.toLowerCase();
  }
  get lastElementChild(): FakeElement | null {
    return this.children.at(-1) ?? null;
  }
  get className(): string {
    return this.getAttribute("class") ?? "";
  }
  set className(v: string) {
    this.setAttribute("class", v);
  }
  get parentElement(): FakeElement | null {
    return this.parentNode;
  }
  override get clientWidth(): number {
    return 960;
  }
  override get clientHeight(): number {
    return 320;
  }
}
class SizedDocument extends FakeDocument {
  override createElement(tag: string): SizedElement {
    return new SizedElement(this, tag);
  }
  override createElementNS(ns: string, tag: string): SizedElement {
    return new SizedElement(this, tag, ns);
  }
}

describe("W10 editorial frame under a side legend", () => {
  it("title, subtitle and source are <p> children of the figure that takes data-legend-side", async () => {
    const doc = new SizedDocument();
    const host = doc.createElement("div");
    doc.body.append(host);
    const x = Float64Array.from({ length: 12 }, (_, i) => i);
    const chart = line(host as unknown as HTMLElement, {
      label: "Revenue",
      data: { x, series: [{ name: "A", values: x.map((v) => v * 2) }] },
      title: "Title",
      subtitle: "Subtitle",
      source: "Source",
    });
    try {
      await chart.ready;
      const byClass = (name: string) =>
        host.all((e: FakeElement) => e.getAttribute("class") === name);
      const figure =
        host.all((e: FakeElement) =>
          (e.getAttribute("class") ?? "").split(" ").includes("axylo-figure"),
        )[0] ?? host;
      for (const name of ["axylo-ed-title", "axylo-ed-sub", "axylo-ed-source"]) {
        const [p] = byClass(name);
        expect(p?.tagName.toLowerCase()).toBe("p");
        expect(p?.parentNode).toBe(figure);
      }
      // The frame stays in reading order around the stage: title, subtitle, stage …, source last.
      const kids = figure.children.map((e: FakeElement) => e.getAttribute("class") ?? "");
      expect(kids.indexOf("axylo-ed-title")).toBe(0);
      expect(kids.indexOf("axylo-ed-sub")).toBe(1);
      expect(kids.at(-1)).toBe("axylo-ed-source");
    } finally {
      chart.destroy();
    }
  });
});
