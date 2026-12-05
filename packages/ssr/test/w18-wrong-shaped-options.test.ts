// Round 7 DX/SRE: a server renders from request bodies. Options a driver cannot even read must end as the
// same named rejection as any other (spec 3.5 AX199: an error thrown while building the chart), with the
// diagnostic delivered to the caller's sink, never as a bare TypeError from inside the driver.
import { describe, expect, it } from "vitest";
import type { ChartDriver, Diagnostic } from "axylo/shell";
import * as axylo from "axylo";
import { renderToString } from "../src/index.js";

type AnyDriver = ChartDriver<unknown, unknown, unknown, never>;
const DRIVERS = Object.entries(axylo)
  .filter(([name]) => name.endsWith("Driver"))
  .map(([name, driver]) => [name, driver as unknown as AnyDriver] as const);

describe("@axylo/ssr: options a driver cannot read", () => {
  for (const [name, driver] of DRIVERS)
    it(`${name}: null options are refused by name with AX199`, () => {
      const heard: Diagnostic[] = [];
      let thrown: unknown;
      try {
        renderToString(driver, null, { sink: { report: (d) => heard.push(d) } });
      } catch (error) {
        thrown = error;
      }
      expect(thrown).toBeInstanceOf(Error);
      const message = (thrown as Error).message;
      expect(
        message.startsWith(`@axylo/ssr: driver "${driver.kind}" rejected options (AX199 options: `),
      ).toBe(true);
      expect((thrown as Error).cause).toBeInstanceOf(TypeError);
      expect(heard.filter((d) => d.severity === "error").map((d) => d.code)).toEqual(["AX199"]);
    });

  it("keeps an ordinary rejection as it was (spec F8: AX120), without a cause", () => {
    const options = {
      data: [
        { label: "A", value: 3 },
        { label: "B", value: -2 },
      ],
    };
    let thrown: unknown;
    try {
      renderToString(axylo.donutDriver, options);
    } catch (error) {
      thrown = error;
    }
    expect((thrown as Error).message).toContain("AX120 value[1]");
    expect((thrown as Error).cause).toBeUndefined();
  });
});
