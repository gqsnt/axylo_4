import { expect, it } from "vitest";
import { scatterDriver } from "axylo/charts/scatter";
import { renderToString } from "../src/index.js";

it("coalesces an opaque grid of discs and keeps every point available to the table", () => {
  const x = Float64Array.from({ length: 65536 }, (_, i) => i % 256);
  const y = Float64Array.from(x, (_, i) => i >> 8);
  const options = {
    xDomain: [0, 255] as const,
    yDomain: [0, 255] as const,
    pixelCull: true,
    series: [{ x, y, color: "#123456", radius: 3 }],
  };
  const rendered = renderToString(scatterDriver, options, { width: 316, height: 296 });
  expect(rendered.html).toMatch(/h64v-\d+Z/);
  const prepared = scatterDriver.prepare(options, { report() {} });
  expect(prepared.ok).toBe(true);
  if (!prepared.ok) throw Error("grid rejected");
  const last = scatterDriver.table(prepared.state, 255, 256);
  expect(last.total).toBe(x.length);
  expect(last.rows.at(-1)?.slice(-2)).toEqual(["255", "255"]);
  expect(
    renderToString(scatterDriver, { ...options, pixelCull: false }, { width: 316, height: 296 })
      .html,
  ).not.toMatch(/h64v-\d+Z/);
});
