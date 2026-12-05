// A preset mount is a base driver plus options the caller never wrote: icicle() and dendrogram() are tree() with
// a layout, pyramid() is funnel() with a mode, rose() is polarBar() with a mode, themeRiver() is area() stacked
// on a wiggle baseline. `chart.update(options)` replaces the options whole (contract), so an update that leaves
// the preset's option out redraws the base chart: an icicle silently becomes a tidy tree. Spec 3.5: never guess
// silently. Development builds report that once, as an AX199 hint naming the option, through the chart's own
// diagnostics; an update that states the option (any value) is the caller's decision and reports nothing.
import { describe, expect, it } from "vitest";
import fc from "fast-check";
import * as root from "../src/index.js";
import type { Diagnostic } from "../src/shell/contracts.js";
import { dendrogram, icicle, tree } from "../src/charts/tree.js";
import { funnel, pyramid } from "../src/charts/funnel.js";
import { polarBar, rose } from "../src/charts/polar-bar.js";
import { area, themeRiver } from "../src/charts/area.js";
import { internalsOf } from "../src/shell/runtime.js";
import { FakeDocument, FakeElement } from "./hierarchy/fake-dom.js";

class ChartElement extends FakeElement {
  override get id(): string { return super.id; }
  override set id(value: string) { this.setAttribute("id", value); }
  get className(): string { return this.getAttribute("class") ?? ""; }
  set className(value: string) { this.setAttribute("class", value); }
  // As created: an SVG local name keeps its case (`clipPath`), and the frame matches its retained slots on it.
  get localName(): string { return this.tagName; }
  get parentElement(): FakeElement | null { return this.parentNode; }
  get lastElementChild(): FakeElement | null { return this.children.at(-1) ?? null; }
  override get clientWidth(): number { return 800; }
  override get clientHeight(): number { return 500; }
}
class ChartDocument extends FakeDocument {
  override createElement(tag: string): ChartElement { return new ChartElement(this, tag); }
  override createElementNS(ns: string, tag: string): ChartElement { return new ChartElement(this, tag, ns); }
}

type Options = Record<string, unknown>;
type Handle = {
  readonly ready: Promise<void>;
  update(options: never): void;
  destroy(): void;
  diagnostics(): readonly Diagnostic[];
  on(event: "diagnostic", listener: (d: Diagnostic) => void): () => void;
};
type Mount = (element: HTMLElement, options: never, extra?: never) => Handle;

const hierarchy = (scale: number) => ({
  label: "root",
  children: [
    { label: "a", value: 3 * scale },
    { label: "b", children: [{ label: "b1", value: 2 }, { label: "b2", value: 5 * scale }] },
  ],
});

interface Preset {
  readonly name: "icicle" | "dendrogram" | "pyramid" | "rose" | "themeRiver";
  readonly lean: Mount;
  readonly base: Mount;
  /** The options the preset writes at mount, in the order it writes them. */
  readonly pinned: Options;
  readonly options: (scale: number) => Options;
}
const PRESETS: readonly Preset[] = [
  { name: "icicle", lean: icicle as Mount, base: tree as Mount, pinned: { layout: "icicle" }, options: (k) => ({ label: "Disk use", data: hierarchy(k) }) },
  { name: "dendrogram", lean: dendrogram as Mount, base: tree as Mount, pinned: { layout: "dendrogram" }, options: (k) => ({ label: "Taxonomy", data: hierarchy(k) }) },
  { name: "pyramid", lean: pyramid as Mount, base: funnel as Mount, pinned: { mode: "pyramid" }, options: (k) => ({ label: "Conversion", stages: [{ name: "Visits", value: 100 * k }, { name: "Carts", value: 60 }, { name: "Orders", value: 20 }] }) },
  { name: "rose", lean: rose as Mount, base: polarBar as Mount, pinned: { mode: "rose" }, options: (k) => ({ label: "Causes", categories: ["Jan", "Feb", "Mar"], values: [3, 5 * k, 2] }) },
  { name: "themeRiver", lean: themeRiver as Mount, base: area as Mount, pinned: { stacked: true, baseline: "wiggle" }, options: (k) => ({ label: "Topics", data: { x: [1, 2, 3], series: [{ name: "North", values: [3, 5 * k, 2] }, { name: "South", values: [1, 4, 6] }] } }) },
];

const settle = () => new Promise((done) => setTimeout(done, 40));

async function mounted(mount: Mount, options: Options) {
  const doc = new ChartDocument();
  const host = doc.createElement("div");
  doc.body.append(host);
  const chart = mount(host as unknown as HTMLElement, options as never);
  const heard: Diagnostic[] = [];
  chart.on("diagnostic", (d) => heard.push(d));
  await chart.ready;
  await settle();
  // The stylesheet hint of a first paint is not about presets.
  const presetHints = () => heard.filter((d) => d.code === "AX199" && d.severity === "hint" && d.message?.includes("update()"));
  return { chart, presetHints, adopted: () => internalsOf(chart)!.host.options() as Options };
}

for (const entry of ["lean", "default"] as const)
  for (const preset of PRESETS) {
    const mount = entry === "lean" ? preset.lean : (root as unknown as Record<string, Mount>)[preset.name]!;
    const first = Object.keys(preset.pinned)[0]!;

    describe(`${preset.name}() (${entry} entry): an update that drops what the preset wrote`, () => {
      it("mounts with the preset's options and reports nothing about them", async () => {
        const { chart, presetHints, adopted } = await mounted(mount, preset.options(1));
        expect(adopted()).toMatchObject(preset.pinned);
        expect(presetHints()).toEqual([]);
        chart.destroy();
      });

      it("is reported once as an AX199 hint that names the preset and the option", async () => {
        const { chart, presetHints } = await mounted(mount, preset.options(1));
        chart.update(preset.options(2) as never);
        await settle();
        const hints = presetHints();
        expect(hints).toHaveLength(1);
        expect(hints[0]!.field).toBe(first);
        expect(hints[0]!.message).toContain(`${preset.name}()`);
        expect(hints[0]!.message).toContain(`${first}: ${JSON.stringify(preset.pinned[first])}`);
        // The same hint is in the handle's own log, for a caller who never subscribed.
        expect(chart.diagnostics()).toContainEqual(hints[0]);
        chart.destroy();
      });

      it("is not reported when the update states the options, and the chart keeps them", async () => {
        const { chart, presetHints, adopted } = await mounted(mount, preset.options(1));
        chart.update({ ...preset.options(2), ...preset.pinned } as never);
        await settle();
        expect(presetHints()).toEqual([]);
        expect(adopted()).toMatchObject(preset.pinned);
        chart.destroy();
      });

      it("reports at most once, and exactly when some update left an option out (any update sequence)", async () => {
        await fc.assert(
          fc.asyncProperty(
            fc.array(fc.record({ scale: fc.integer({ min: 1, max: 5 }), keeps: fc.boolean() }), { minLength: 1, maxLength: 5 }),
            async (updates) => {
              const { chart, presetHints } = await mounted(mount, preset.options(1));
              for (const { scale, keeps } of updates) chart.update({ ...preset.options(scale), ...(keeps ? preset.pinned : {}) } as never);
              await settle();
              expect(presetHints()).toHaveLength(updates.some((u) => !u.keeps) ? 1 : 0);
              chart.destroy();
            },
          ),
          { numRuns: 10 },
        );
      });

      it("stays quiet after destroy() and never throws there", async () => {
        const { chart, presetHints } = await mounted(mount, preset.options(1));
        chart.destroy();
        expect(() => chart.update(preset.options(2) as never)).not.toThrow();
        expect(presetHints()).toEqual([]);
      });
    });
  }

describe("a base chart has no preset to lose", () => {
  for (const preset of PRESETS)
    it(`${preset.name}'s base chart updates without a preset hint`, async () => {
      const { chart, presetHints } = await mounted(preset.base, preset.options(1));
      chart.update(preset.options(2) as never);
      await settle();
      expect(presetHints()).toEqual([]);
      chart.destroy();
    });
});
