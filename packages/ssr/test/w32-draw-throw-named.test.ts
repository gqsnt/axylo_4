// Round 21 DX/SRE: a server renders from request bodies. Options the driver cannot read are refused by name
// (round 7, spec 3.5 AX199), but only when `prepare` is what throws. `prepare` accepts rows whose draw, summary
// or table then throws (one `label: null` in otherwise valid JSON), and that left `renderToString` as a bare
// TypeError naming a property deep inside a driver, with the caller's sink told nothing.
import { describe, expect, it } from "vitest";
import type { ChartDriver, Diagnostic } from "axylo/shell";
import {
  donutDriver,
  dumbbellDriver,
  funnelDriver,
  heatmapDriver,
  lollipopDriver,
  parallelDriver,
  pieDriver,
  polarBarDriver,
  radarDriver,
  slopeDriver,
} from "axylo";
import { renderTableHtml, renderToString } from "../src/index.js";

type AnyDriver = ChartDriver<unknown, unknown, unknown, never>;
const any = (driver: unknown): AnyDriver => driver as AnyDriver;
const good = {
  label: "Plans",
  data: [
    { label: "Free", value: 3 },
    { label: "Team", value: 2 },
  ],
};

function attempt(run: (sink: { report(d: Diagnostic): void }) => unknown): {
  thrown: unknown;
  heard: Diagnostic[];
} {
  const heard: Diagnostic[] = [];
  let thrown: unknown;
  try {
    run({ report: (d) => heard.push(d) });
  } catch (error) {
    thrown = error;
  }
  return { thrown, heard };
}

function expectNamed(
  kind: string,
  cause: unknown,
  { thrown, heard }: ReturnType<typeof attempt>,
): void {
  expect(thrown).toBeInstanceOf(Error);
  // The same rejection as options `prepare` could not read (round 7), so a server handles one shape of failure.
  expect((thrown as Error).message).toBe(
    `@axylo/ssr: driver "${kind}" rejected options (AX199 options: ${String(cause)})`,
  );
  expect((thrown as Error).cause).toBe(cause);
  expect(heard.filter((d) => d.severity === "error")).toEqual([
    { code: "AX199", severity: "error", field: "options", message: String(cause) },
  ]);
}

describe("@axylo/ssr: a driver that throws after prepare accepted the options", () => {
  const boom = new TypeError("Cannot read properties of null (reading 'length')");
  const fail = (): never => {
    throw boom;
  };

  for (const stage of ["measureAndRender", "summary"] as const)
    it(`${stage}: renderToString throws the named AX199 rejection and the sink hears it`, () => {
      const driver = any({ ...donutDriver, [stage]: fail });
      expectNamed(
        "donut",
        boom,
        attempt((sink) => renderToString(driver, good, { sink })),
      );
    });

  it("table: renderToString with includeTable and renderTableHtml both end the same way", () => {
    const driver = any({ ...donutDriver, table: fail });
    expectNamed(
      "donut",
      boom,
      attempt((sink) => renderToString(driver, good, { sink, includeTable: true })),
    );
    expectNamed(
      "donut",
      boom,
      attempt((sink) => renderTableHtml(driver, good, { sink })),
    );
    // The table is only read when asked for.
    expect(attempt((sink) => renderToString(driver, good, { sink })).thrown).toBeUndefined();
  });

  it("leaves a chart that draws untouched", () => {
    const { thrown, heard } = attempt((sink) =>
      renderToString(any(donutDriver), good, { sink, includeTable: true }),
    );
    expect(thrown).toBeUndefined();
    expect(heard.filter((d) => d.severity === "error")).toEqual([]);
  });

  // One null label among valid rows, as a JSON payload with a missing name delivers it. Whether a driver draws
  // such a row is its own business; a render that fails must fail by name, with an error in the diagnostics.
  const L = [null, "East", "South", "West"];
  const nullLabel: readonly (readonly [string, unknown, unknown])[] = [
    ["donut", donutDriver, { data: L.map((label, i) => ({ label, value: i + 1 })) }],
    ["pie", pieDriver, { data: L.map((label, i) => ({ label, value: i + 1 })) }],
    ["heatmap", heatmapDriver, { xLabels: L, yLabels: L, values: new Float64Array(16).fill(1) }],
    [
      "radar",
      radarDriver,
      { axes: L.map((name) => ({ name, max: 10 })), series: [{ name: "a", values: [1, 2, 3, 4] }] },
    ],
    ["polarBar", polarBarDriver, { categories: L, values: [1, 2, 3, 4] }],
    [
      "parallel",
      parallelDriver,
      {
        names: L,
        dimensions: [1, 2, 3].map((k) => ({
          label: `d${k}`,
          values: new Float64Array([k, 2 * k, 3 * k, 4 * k]),
        })),
      },
    ],
    ["lollipop", lollipopDriver, { categories: L, values: [1, 2, 3, 4] }],
    ["dumbbell", dumbbellDriver, { categories: L, start: [1, 2, 3, 4], end: [2, 3, 4, 5] }],
    [
      "slope",
      slopeDriver,
      {
        columns: [null, "2026"],
        series: [
          { name: "a", values: [1, 2] },
          { name: "b", values: [2, 1] },
        ],
      },
    ],
    ["funnel", funnelDriver, { stages: L.map((name, i) => ({ name, value: 100 - i * 10 })) }],
  ];
  for (const [name, driver, options] of nullLabel)
    it(`${name} with a null label never leaves renderToString as an unnamed error`, () => {
      const { thrown, heard } = attempt((sink) =>
        renderToString(any(driver), options, { sink, includeTable: true }),
      );
      if (thrown === undefined) return;
      expect((thrown as Error).message).toMatch(
        /^@axylo\/ssr: driver "[^"]+" rejected options \(AX\d{3}/,
      );
      expect(heard.some((d) => d.severity === "error")).toBe(true);
    });
});
