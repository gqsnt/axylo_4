// Cross-driver conformance: a label the caller did not send.
//
// Rows built from JSON often lack a field, so a category, column or axis name arrives as `undefined` or `null`
// although the option types say `string`. Whatever a driver decides to do with that, every reader-facing
// surface must agree and none may print the JavaScript word for the hole: not the SVG text, not the summary a
// screen reader announces, not the readout behind the tooltip and the live region, not the data table (which
// is also what the CSV export writes). A driver may instead refuse the options with the documented rejection.
//
// To put another driver under the contract, add one entry to DRIVERS: how to build its options from a list of
// labels. Every surface and every pattern of holes below then applies to it.
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { ChartDriver } from "axylo/shell";
import { barDriver, dumbbellDriver, heatmapDriver, lollipopDriver, parallelDriver, slopeDriver } from "axylo";
import { renderTableHtml, renderToString } from "../src/index.js";

type Label = string | undefined | null;
interface LabelledDriver {
  readonly name: string;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  readonly driver: ChartDriver<any, any, any, never>;
  /** Options whose three labels are the given ones, in order. */
  readonly options: (labels: readonly Label[]) => unknown;
}

const PRESENT = ["Speed", "Size", "Reach"] as const;

const DRIVERS: readonly LabelledDriver[] = [
  {
    name: "bar categories",
    driver: barDriver,
    options: (categories) => ({
      label: "Ranking",
      categories,
      series: [{ name: "Score", values: [95, 88, 99] }],
    }),
  },
  {
    name: "lollipop categories",
    driver: lollipopDriver,
    options: (categories) => ({ label: "Ranking", categories, values: [95, 88, 99] }),
  },
  {
    name: "dumbbell categories",
    driver: dumbbellDriver,
    options: (categories) => ({
      label: "Ranking",
      categories,
      start: [40, 65, 50],
      end: [85, 92, 88],
    }),
  },
  {
    name: "slope columns",
    driver: slopeDriver,
    options: (columns) => ({
      label: "Ranking",
      columns,
      series: [
        { name: "North", values: [30, 52, 61] },
        { name: "South", values: [48, 41, 44] },
      ],
    }),
  },
  {
    name: "heatmap column names",
    driver: heatmapDriver,
    options: (xLabels) => ({
      label: "Ranking",
      rows: 2,
      cols: 3,
      xLabels,
      yLabels: ["First", "Second"],
      values: [1, 4, 2, 5, 3, 6],
    }),
  },
  {
    name: "heatmap row names",
    driver: heatmapDriver,
    options: (yLabels) => ({
      label: "Ranking",
      rows: 3,
      cols: 2,
      xLabels: ["First", "Second"],
      yLabels,
      values: [1, 4, 2, 5, 3, 6],
    }),
  },
  {
    name: "parallel dimension labels",
    driver: parallelDriver,
    options: (labels) => ({
      label: "Ranking",
      names: ["Alpha", "Beta"],
      dimensions: labels.map((label, i) => ({ label, values: [1 + i, 4 - i] })),
    }),
  },
];

/** What a reader can meet, by surface. `null` when the driver refused the options with the documented rejection. */
function surfaces(item: LabelledDriver, labels: readonly Label[]): Record<string, string> | null {
  const options = item.options(labels);
  let rendered;
  try {
    rendered = renderToString(item.driver, options, { width: 640, height: 360, idPrefix: "t" });
  } catch (error) {
    expect((error as Error).message).toMatch(/^@axylo\/ssr: driver "[^"]+" rejected options/);
    return null;
  }
  const prepared = item.driver.prepare(options, { report() {} });
  const readouts: string[] = [];
  if (prepared.ok)
    for (let index = 0; index < 32; index++) {
      const reading = item.driver.readPoint(prepared.state, index);
      if (reading) readouts.push(reading.text);
    }
  return {
    // Text nodes only: attribute values are geometry and class names, never a label.
    "svg text": rendered.svg.replace(/<[^>]*>/g, "\n"),
    summary: rendered.summary,
    readout: readouts.join("\n"),
    table: renderTableHtml(item.driver, options).replace(/<[^>]*>/g, "\n"),
  };
}

const HOLE = /undefined|null/;

function expectNoHolePrinted(item: LabelledDriver, labels: readonly Label[]): void {
  const shown = surfaces(item, labels);
  if (!shown) return;
  for (const [surface, text] of Object.entries(shown))
    expect(
      text,
      `${item.name}, ${surface}, labels ${JSON.stringify(labels, (_, v) => (v === undefined ? "<undefined>" : v))}`,
    ).not.toMatch(HOLE);
}

describe("a missing label is never printed as `undefined` or `null`, on any surface", () => {
  it("the surfaces under test do carry the labels (the check is not vacuous)", () => {
    for (const item of DRIVERS) {
      const shown = surfaces(item, PRESENT)!;
      for (const surface of ["svg text", "readout", "table"])
        expect(shown[surface], `${item.name}, ${surface}`).toContain("Speed");
    }
  });

  for (const item of DRIVERS)
    for (const hole of [undefined, null])
      for (const [where, labels] of [
        ["first", [hole, "Size", "Reach"]],
        ["middle", ["Speed", hole, "Reach"]],
        ["last", ["Speed", "Size", hole]],
        ["every", [hole, hole, hole]],
      ] as const)
        it(`${item.name}: ${where} label ${String(hole)}`, () => {
          expectNoHolePrinted(item, labels);
        });

  it("holds for any pattern of holes (property)", () => {
    fc.assert(
      fc.property(
        fc.constantFrom(...DRIVERS),
        fc.tuple(...PRESENT.map((label) => fc.constantFrom<Label>(label, undefined, null))),
        (item, labels) => {
          expectNoHolePrinted(item, labels);
        },
      ),
      { numRuns: 200 },
    );
  });

  it("the labels that were sent are still shown beside the hole", () => {
    for (const item of DRIVERS) {
      const shown = surfaces(item, ["Speed", undefined, "Reach"]);
      if (!shown) continue;
      for (const surface of ["svg text", "readout", "table"]) {
        expect(shown[surface], `${item.name}, ${surface}`).toContain("Speed");
        expect(shown[surface], `${item.name}, ${surface}`).toContain("Reach");
      }
    }
  });

  // Same contract, fixes queued in other clones; move each into DRIVERS when its patch lands.
  it.todo("polarBar, funnel, waterfall, radar, donut (queued: lab-w34-axis-dx-sre)");
});
