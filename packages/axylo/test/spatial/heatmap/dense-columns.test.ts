import { expect, it } from "vitest";
import { cellPath } from "../../../src/spatial/heatmap/render";
import { stage } from "./fixtures";

it("keeps maximal decimal widths and an exceptional coordinate after a full buffer", () => {
  // Every number in the regular prefix needs four whole digits and two fractional digits.
  const box = "M9999.99 9876.54h5432.19v1234.56h-5432.19z";
  const count = 1027;
  const values = new Float32Array(4 * count);
  for (let i = 0; i < count; i++) values.set([9999.99, 9876.54, 5432.19, 1234.56], i * 4);
  expect(cellPath(values)).toBe(box.repeat(count));
  values.set([-1.125, Infinity, -0, NaN], values.length - 4);
  expect(cellPath(values)).toBe(box.repeat(count - 1) + "M-1.12 Infinityh0vNaNh-0z");
});

it("places split, revisited and extended rows using the final column count", () => {
  const data = Array.from({ length: 130 }, (_, i) => ({ r: i, c: "a", v: i }));
  data.push({ r: 0, c: "b", v: 130 }, { r: 0, c: "c", v: 131 });
  data.push({ r: 1, c: "a", v: 132 }, { r: 1, c: "b", v: 133 }, { r: 1, c: "c", v: 134 });
  const { m } = stage({ data });
  expect(m.xKeys).toEqual(["a", "b", "c"]);
  expect([...m.source.slice(0, 6)]).toEqual([0, 130, 131, 1, 133, 134]);
  expect([...m.values.slice(0, 6)]).toEqual([0, 130, 131, 1, 133, 134]);
  expect(m.duplicates.get(3)).toEqual({ count: 1, values: [132] });
  for (let row = 2; row < 130; row++) {
    expect([...m.source.subarray(row * 3, row * 3 + 3)]).toEqual([row, -1, -1]);
  }
});
