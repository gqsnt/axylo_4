// A numeric option that is not a finite number cannot be drawn as given. AGENTS.md "never guess silently":
// it is reported (AX150, the code every driver uses for an option value it cannot honour) and the documented
// default is drawn instead. Before this, `nodeWidth: NaN` put NaN in every Sankey x and said nothing, and a
// BigInt threw a TypeError from the middle of the draw.
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { radarDriver } from "../src/charts/radar";
import { sankeyDriver } from "../src/charts/sankey";
import type { Diagnostic, RenderEnv } from "../src/shell/contracts";
import { FakeDocument, FakeElement } from "./hierarchy/fake-dom";

const ENV: RenderEnv = {
  width: 480,
  height: 300,
  locale: "en",
  theme: { values: {}, forcedColors: false },
};

interface Drawn {
  readonly heard: Diagnostic[];
  /** Every attribute of every element, in document order; null when the options were refused. */
  readonly marks: string[] | null;
}

function draw(driver: typeof sankeyDriver | typeof radarDriver, options: unknown): Drawn {
  const heard: Diagnostic[] = [];
  const prepare = driver.prepare as (
    o: unknown,
    sink: { report(d: Diagnostic): void },
  ) => { ok: boolean; state?: unknown };
  const result = prepare(options, { report: (d) => heard.push(d) });
  if (!result.ok) return { heard, marks: null };
  const svg = new FakeDocument().createElementNS("http://www.w3.org/2000/svg", "svg");
  (driver.measureAndRender as (s: unknown, e: RenderEnv, svg: SVGSVGElement, dp: number) => void)(
    result.state,
    ENV,
    svg as unknown as SVGSVGElement,
    3,
  );
  const marks: string[] = [];
  const walk = (e: FakeElement): void => {
    for (const [name, value] of e.attributes) marks.push(`${e.tagName} ${name}=${value}`);
    e.children.forEach(walk);
  };
  walk(svg as FakeElement);
  return { heard, marks };
}

const FLOW = {
  links: [
    { source: "a", target: "b", value: 3 },
    { source: "a", target: "c", value: 2 },
    { source: "b", target: "d", value: 3 },
  ],
};
const SANKEY_SCALARS = ["nodeWidth", "nodePadding", "iterations"] as const;
// What arrives from a form field, a failed parse, a JSON column of the wrong type, or a database driver.
const NOT_A_FINITE_NUMBER: readonly unknown[] = [
  NaN,
  Infinity,
  -Infinity,
  "x",
  "12",
  {},
  [],
  true,
  1n,
];

describe("sankey: a scalar option that is not a finite number", () => {
  const plain = draw(sankeyDriver, FLOW);

  it("draws the fixture without a diagnostic when the options are omitted", () => {
    expect(plain.heard).toEqual([]);
    expect(plain.marks!.length).toBeGreaterThan(0);
  });

  for (const field of SANKEY_SCALARS)
    for (const bad of NOT_A_FINITE_NUMBER)
      it(`${field}: ${typeof bad === "object" ? JSON.stringify(bad) : String(bad)} (${typeof bad}) reports AX150 and draws the default`, () => {
        const got = draw(sankeyDriver, { ...FLOW, [field]: bad });
        expect(got.heard.map((d) => [d.code, d.severity, d.field])).toEqual([
          ["AX150", "warning", field],
        ]);
        expect(got.marks).toEqual(plain.marks);
        expect(got.marks!.filter((m) => /NaN|Infinity|undefined/.test(m))).toEqual([]);
      });

  it("keeps null as 'not given': the default, and nothing to report", () => {
    for (const field of SANKEY_SCALARS) {
      const got = draw(sankeyDriver, { ...FLOW, [field]: null });
      expect(got.heard).toEqual([]);
      expect(got.marks).toEqual(plain.marks);
    }
  });

  it("for any finite numbers, draws without a diagnostic about the option and without NaN", () => {
    fc.assert(
      fc.property(
        fc.record(
          {
            nodeWidth: fc.double({ noNaN: true, noDefaultInfinity: true }),
            nodePadding: fc.double({ noNaN: true, noDefaultInfinity: true }),
            iterations: fc.double({ noNaN: true, noDefaultInfinity: true }),
          },
          { requiredKeys: [] },
        ),
        (scalars) => {
          const got = draw(sankeyDriver, { ...FLOW, ...scalars });
          expect(got.heard.filter((d) => d.code === "AX150")).toEqual([]);
          expect(got.marks!.filter((m) => /NaN|Infinity|undefined/.test(m))).toEqual([]);
        },
      ),
    );
  });
});

const WEB = {
  axes: ["speed", "range", "comfort", "price"],
  series: [{ name: "s", values: [1, 2, 3, 2] }],
};

describe("radar: BigInt scalars", () => {
  it("levels: a BigInt whole number draws that many rings, as the same number does", () => {
    for (const levels of [1, 3, 6, 10]) {
      const asNumber = draw(radarDriver, { ...WEB, levels });
      const asBigInt = draw(radarDriver, { ...WEB, levels: BigInt(levels) });
      expect(asBigInt.heard).toEqual([]);
      expect(asBigInt.marks).toEqual(asNumber.marks);
    }
    // The ring count is visible in the drawing: 3 and 6 levels are not the same marks.
    expect(draw(radarDriver, { ...WEB, levels: 3n }).marks).not.toEqual(
      draw(radarDriver, { ...WEB, levels: 6n }).marks,
    );
  });

  for (const bound of ["min", "max"] as const)
    for (const value of [1n, 5n, -5n])
      it(`axes[1].${bound}: ${value}n is refused with AX150 on that axis, not thrown`, () => {
        const axes = ["speed", { name: "range", [bound]: value }, "comfort", "price"];
        const got = draw(radarDriver, { ...WEB, axes });
        expect(got.marks).toBeNull();
        expect(got.heard.map((d) => [d.code, d.severity, d.field, d.index])).toEqual([
          ["AX150", "error", "axes", 1],
        ]);
      });
});
