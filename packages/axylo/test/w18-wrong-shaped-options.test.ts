// Round 7 DX/SRE: options a driver cannot even read. Spec 3.5 registers AX199 for "an error was thrown while
// Axylo was building the chart": the chart is refused with that code and the error reaches the diagnostics.
// Spec DX5 adds that a rejected update leaves the last valid chart. In a development build (tests are one), for
// any options at all, the only thing `mount` and `update` may throw is the documented rejection, and the sink
// has heard an error first. The message describes what was received by shape only, never by value.
import { describe, expect, it } from "vitest";
import fc from "fast-check";
import * as axylo from "../src/index.js";
import { donut, line } from "../src/index.js";
import type { ChartDriver, Diagnostic } from "../src/shell/contracts.js";
import { mount } from "../src/shell/index.js";
import { internalsOf } from "../src/shell/runtime.js";
import { FakeDocument, FakeElement } from "./hierarchy/fake-dom.js";

type AnyDriver = ChartDriver<unknown, unknown, unknown, never>;
const DRIVERS = Object.entries(axylo)
  .filter(([name]) => name.endsWith("Driver"))
  .map(([name, driver]) => [name, driver as unknown as AnyDriver] as const);

// Shapes real callers send: a fetch that failed, JSON with a column missing, rows where columns were expected.
const WRONG: Readonly<Record<string, unknown>> = {
  "undefined options": undefined,
  "null options": null,
  "a number": 5,
  "an array of rows": [{ x: 1, y: 2 }],
  "data: null": { data: null },
  "data: a string": { data: "loading" },
  "data: [null]": { data: [null] },
  "data.series: null": { data: { x: [1, 2], series: null } },
  "data.series: [null]": { data: { x: [1, 2], series: [null] } },
  "series: [null]": { series: [null] },
  "series values: null": { series: [{ name: "a", values: null }] },
  "categories: null": { categories: null, series: [{ name: "a", values: [1] }] },
  "values: null": { values: null },
  "layers: [null]": { layers: [null] },
  "nodes and links: [null]": { nodes: [null], links: [null] },
};

const REJECTED = /^axylo\/shell: options rejected/;

/** Mounts without a host: a refused mount never reaches the element, an accepted one fails on it by name. */
function tryMount(driver: AnyDriver, options: unknown): { thrown: unknown; heard: Diagnostic[] } {
  const heard: Diagnostic[] = [];
  let thrown: unknown;
  try {
    mount(NO_HOST, driver, { options, sink: { report: (d) => heard.push(d) } });
  } catch (error) {
    thrown = error;
  }
  return { thrown, heard };
}
// Reading anything from this host throws a marker, so "the options were accepted" is told apart from a crash.
class Accepted extends Error {}
const NO_HOST = new Proxy(
  {},
  {
    get() {
      throw new Accepted();
    },
  },
) as HTMLElement;

function expectRejectionOrAcceptance(name: string, driver: AnyDriver, options: unknown): void {
  const { thrown, heard } = tryMount(driver, options);
  if (thrown instanceof Accepted) return;
  expect(thrown, name).toBeInstanceOf(Error);
  expect((thrown as Error).message, name).toMatch(REJECTED);
  expect(
    heard.some((d) => d.severity === "error"),
    `${name}: the sink heard an error`,
  ).toBe(true);
}

describe("options a driver cannot read are a named rejection (spec 3.5 AX199)", () => {
  it("covers every chart driver the package exports", () => {
    expect(DRIVERS.length).toBeGreaterThanOrEqual(30);
  });

  for (const [name, driver] of DRIVERS)
    it(`${name}: never throws anything but the documented rejection`, () => {
      for (const [shape, options] of Object.entries(WRONG))
        expectRejectionOrAcceptance(`${name} with ${shape}`, driver, options);
    });

  it("holds for any JSON-like value (property)", () => {
    fc.assert(
      fc.property(fc.constantFrom(...DRIVERS), fc.anything(), ([name, driver], options) => {
        expectRejectionOrAcceptance(name, driver, options);
      }),
      { numRuns: 400 },
    );
  });

  // Nothing can be drawn from null options, whatever the chart: this is the AX199 row itself.
  for (const [name, driver] of DRIVERS)
    it(`${name}: null options report AX199 and keep the thrown error as the cause`, () => {
      const { thrown, heard } = tryMount(driver, null);
      expect((thrown as Error).message).toMatch(REJECTED);
      const reported = heard.filter((d) => d.code === "AX199" && d.severity === "error");
      expect(reported.length).toBe(1);
      expect(reported[0]!.field).toBe("options");
      const cause = (thrown as Error).cause;
      expect(cause).toBeInstanceOf(TypeError);
      // Development builds say why and what arrived, in the message and in the diagnostic alike.
      expect(reported[0]!.message).toBe(`${String(cause)}; received null`);
      expect((thrown as Error).message).toBe(
        `axylo/shell: options rejected: AX199 options (${String(cause)}; received null)`,
      );
    });

  it("describes what was received by keys, kinds and lengths, and never prints a value", () => {
    const options = {
      label: "Secret revenue 4711",
      data: {
        x: new Float64Array(3),
        series: null,
        rows: [{ secret: 4711 }],
        nested: { deeper: { deepest: 1 } },
      },
    };
    const { thrown, heard } = tryMount(axylo.lineDriver as unknown as AnyDriver, options);
    expect((thrown as Error).message).toMatch(REJECTED);
    const message = heard.find((d) => d.code === "AX199")!.message!;
    expect(
      message.endsWith(
        "; received { label: string, data: { x: Float64Array(3), series: null, rows: Array(1), nested: {…} } }",
      ),
    ).toBe(true);
    expect(message).not.toContain("4711");
    expect(message).not.toContain("Secret");
  });

  it("explains the error even when reading the options throws again", () => {
    const options = {
      get data(): never {
        throw new RangeError("getter");
      },
    };
    const { thrown, heard } = tryMount(axylo.lineDriver as unknown as AnyDriver, options);
    expect((thrown as Error).message).toMatch(REJECTED);
    expect((thrown as Error).cause).toBeInstanceOf(RangeError);
    expect(heard.find((d) => d.code === "AX199")!.message).toBe("RangeError: getter; received ?");
  });

  it("leaves an ordinary rejection as it was: its own code, no AX199, no cause", () => {
    const negative = {
      data: [
        { label: "A", value: 3 },
        { label: "B", value: -2 },
      ],
    };
    const { thrown, heard } = tryMount(axylo.donutDriver as unknown as AnyDriver, negative);
    expect((thrown as Error).message).toContain("AX120 value[1]");
    expect(heard.some((d) => d.code === "AX199")).toBe(false);
    expect((thrown as Error).cause).toBeUndefined();
  });
});

class ChartElement extends FakeElement {
  get className(): string {
    return this.getAttribute("class") ?? "";
  }
  set className(value: string) {
    this.setAttribute("class", value);
  }
  override get id(): string {
    return super.id;
  }
  override set id(value: string) {
    this.setAttribute("id", value);
  }
  get localName(): string {
    return this.tagName.toLowerCase();
  }
  get parentElement(): FakeElement | null {
    return this.parentNode;
  }
  get lastElementChild(): FakeElement | null {
    return this.children.at(-1) ?? null;
  }
  override get clientWidth(): number {
    return 800;
  }
  override get clientHeight(): number {
    return 500;
  }
}
class ChartDocument extends FakeDocument {
  override createElement(tag: string): ChartElement {
    return new ChartElement(this, tag);
  }
  override createElementNS(ns: string, tag: string): ChartElement {
    return new ChartElement(this, tag, ns);
  }
}
const frame = () => new Promise((done) => setTimeout(done, 40));

describe("update() with options the driver cannot read (spec DX5: the last valid chart stays)", () => {
  const VALID = {
    label: "Trend",
    data: { x: [1, 2, 3], series: [{ name: "Total", values: [10, 20, 30] }] },
  };
  const mounted = async () => {
    const doc = new ChartDocument();
    const host = doc.createElement("div");
    doc.body.append(host);
    const heard: Diagnostic[] = [];
    const chart = line(host as unknown as HTMLElement, VALID);
    chart.on("diagnostic", (d) => heard.push(d as Diagnostic));
    await chart.ready;
    return { chart, heard, inner: internalsOf(chart)! };
  };
  // What each update is, by shape (keys, kinds and lengths), as the diagnostic must describe it.
  const BAD_UPDATES: readonly (readonly [unknown, string])[] = [
    [null, "null"],
    [{ data: null }, "{ data: null }"],
    [{ data: { x: [1, 2, 3], series: null } }, "{ data: { x: Array(3), series: null } }"],
    [{ data: { x: [1, 2, 3], series: [null] } }, "{ data: { x: Array(3), series: Array(1) } }"],
  ];

  for (const [bad, shape] of BAD_UPDATES)
    it(`${shape}: throws only the named rejection, reports AX199 and keeps every reading`, async () => {
      const { chart, heard, inner } = await mounted();
      try {
        const before = [0, 1, 2].map((i) => inner.readPoint(i)!.text);
        heard.length = 0;
        let thrown: unknown;
        try {
          chart.update(bad as never);
        } catch (error) {
          thrown = error;
        }
        expect((thrown as Error).message).toMatch(REJECTED);
        expect((thrown as Error).cause).toBeInstanceOf(TypeError);
        const errors = heard.filter((d) => d.severity === "error");
        expect(errors.map((d) => d.code)).toEqual(["AX199"]);
        expect(errors[0]!.message!.endsWith(`; received ${shape}`)).toBe(true);
        expect([0, 1, 2].map((i) => inner.readPoint(i)!.text)).toEqual(before);
      } finally {
        chart.destroy();
      }
    });

  it("still accepts and paints the next valid update", async () => {
    const { chart, inner } = await mounted();
    try {
      expect(() => chart.update(null as never)).toThrow(REJECTED);
      let renders = 0;
      chart.on("render", () => renders++);
      chart.update({
        ...VALID,
        data: { x: [1, 2, 3, 4], series: [{ name: "Total", values: [10, 20, 30, 40] }] },
      });
      await frame();
      expect(renders).toBe(1);
      expect(inner.readPoint(3)).not.toBeNull();
    } finally {
      chart.destroy();
    }
  });
});

// Donut and pie take slice rows (`data: [{ label, value }]`). Columns, the form most other charts take, have
// no rows to draw, so by AGENTS.md "never guess silently" and spec 3.5 they are an error the sink hears, not a
// chart that is accepted and then fails while its summary is written.
describe("donut and pie: data that is not a list of slices", () => {
  const POLAR = [
    ["donutDriver", axylo.donutDriver as unknown as AnyDriver],
    ["pieDriver", axylo.pieDriver as unknown as AnyDriver],
  ] as const;
  const NOT_ROWS: Readonly<Record<string, unknown>> = {
    columns: { labels: ["A", "B"], values: [3, 2] },
    "a keyed object": { A: 3, B: 2 },
    "a number": 5,
    "a string": "loading",
  };

  for (const [name, driver] of POLAR)
    for (const [shape, data] of Object.entries(NOT_ROWS))
      it(`${name} with ${shape}: refused as AX199 on \`data\`, by an ordinary rejection`, () => {
        const { thrown, heard } = tryMount(driver, { label: "Share", data });
        expect((thrown as Error).message).toMatch(REJECTED);
        expect((thrown as Error).message).toContain("AX199 data");
        expect(heard.filter((d) => d.severity === "error").map((d) => [d.code, d.field])).toEqual([
          ["AX199", "data"],
        ]);
        // The driver refused it itself: nothing was thrown along the way.
        expect((thrown as Error).cause).toBeUndefined();
      });

  it("refuses any data that is not an array (property)", () => {
    fc.assert(
      fc.property(
        fc.constantFrom(...POLAR),
        fc.anything().filter((v) => !Array.isArray(v)),
        ([name, driver], data) => {
          const { thrown, heard } = tryMount(driver, { data });
          expect(thrown, name).toBeInstanceOf(Error);
          expect((thrown as Error).message, name).toMatch(REJECTED);
          expect(
            heard.some((d) => d.code === "AX199" && d.severity === "error"),
            name,
          ).toBe(true);
        },
      ),
      { numRuns: 300 },
    );
  });

  it("still accepts slice rows, including none", () => {
    for (const [, driver] of POLAR)
      for (const data of [
        [],
        [
          { label: "A", value: 3 },
          { label: "B", value: 2 },
        ],
      ])
        expect(tryMount(driver, { data }).thrown).toBeInstanceOf(Accepted);
  });

  it("an update with columns leaves the mounted donut as it was (spec DX5)", async () => {
    const doc = new ChartDocument();
    const host = doc.createElement("div");
    doc.body.append(host);
    const chart = donut(host as unknown as HTMLElement, {
      label: "Share",
      data: [
        { label: "A", value: 3 },
        { label: "B", value: 2 },
      ],
    });
    try {
      await chart.ready;
      const inner = internalsOf(chart)!;
      const heard: Diagnostic[] = [];
      chart.on("diagnostic", (d) => heard.push(d as Diagnostic));
      const before = [0, 1].map((i) => inner.readPoint(i)!.text);
      expect(() =>
        chart.update({ label: "Share", data: { labels: ["A"], values: [9] } } as never),
      ).not.toThrow();
      expect(heard.filter((d) => d.severity === "error").map((d) => [d.code, d.field])).toEqual([
        ["AX199", "data"],
      ]);
      await frame();
      expect([0, 1].map((i) => inner.readPoint(i)!.text)).toEqual(before);
      expect(inner.readPoint(2)).toBeNull();
    } finally {
      chart.destroy();
    }
  });
});
