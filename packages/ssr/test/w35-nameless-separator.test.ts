// A slice or stage with no name (a SQL NULL group arrives as JSON null, or a blank string) is read by its value
// alone. The " · " separator joins a name to its value; with no name before it, an orphan dot at the start of
// the row reads as a rendering glitch, and in a callout it points at nothing.
import { describe, expect, it } from "vitest";
import type { ChartDriver } from "axylo/shell";
import * as axylo from "axylo";
import { renderToString } from "../src/index.js";

type AnyDriver = ChartDriver<unknown, unknown, unknown, never>;
const driver = (name: keyof typeof axylo): AnyDriver => axylo[name] as unknown as AnyDriver;
const drawnText = (html: string): string[] =>
  [...html.matchAll(/<text\b[^>]*>([^<]*)<\/text>/g)].map((m) => m[1]!);

describe("a nameless slice or stage draws no orphan separator", () => {
  for (const name of [null, ""]) {
    it(`donut callout, name ${JSON.stringify(name)}`, () => {
      const { svg } = renderToString(
        driver("donutDriver"),
        {
          label: "L",
          labels: "callout",
          data: [
            { label: name, value: 25 },
            { label: "Beta", value: 75 },
          ],
        },
        { width: 640, height: 360, idPrefix: "t" },
      );
      const text = drawnText(svg);
      // 25 of 100 is 25%, 75 of 100 is 75%.
      expect(text).toContain("25%");
      expect(text).toContain("Beta · 75%");
      expect(text.filter((t) => /^\s*·/.test(t))).toEqual([]);
    });

    it(`funnel stage, name ${JSON.stringify(name)}`, () => {
      const { svg } = renderToString(
        driver("funnelDriver"),
        {
          label: "L",
          stages: [
            { name, value: 800 },
            { name: "Paid", value: 200 },
          ],
        },
        { width: 640, height: 360, idPrefix: "t" },
      );
      const text = drawnText(svg);
      // 200 of 800 is 25%.
      expect(text).toContain("800 (100%)");
      expect(text).toContain("Paid · 200 (25%)");
      expect(text.filter((t) => /^\s*·/.test(t))).toEqual([]);
    });
  }
});
