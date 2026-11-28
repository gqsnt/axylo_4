import fc from "fast-check";
import { expect, it } from "vitest";
import { paintedMap } from "../../../src/spatial/bubble/paint";
import { expectedOwner, flatten, geometryOf, winding, type Disc } from "./oracle";

function compareWithIsolatedSeries(discs: Disc[]) {
  const g = geometryOf(discs);
  const map = paintedMap(g, 3);
  // The isolated mark changes the broad phase, but no point of the original
  // picture can change owner. This also checks winding, joins and path order.
  const isolated = { x: 3000, y: 10, r: 1, row: discs.length, series: 3 };
  const full = paintedMap(geometryOf([...discs, isolated], 3100), 4);
  expect(map.series).toEqual(full.series.slice(0, 3));
  expect(map.culled).toBe(full.culled);
  expect(map.series.map((s) => s.open)).toEqual([0, 0, 0]);
  return { g, map };
}

it("reconstructs interleaved series from visible vertices on either side of tile boundaries", () => {
  fc.assert(
    fc.property(fc.integer({ min: 1, max: 1000000 }), (seed) => {
      const discs: Disc[] = [];
      let state = seed;
      const next = () => (state = (Math.imul(1664525, state) + 1013904223) >>> 0) / 4294967296;
      for (let row = 0; row < 128; row++) {
        discs.push({
          x: Math.fround(40 * next()),
          y: Math.fround(40 * next()),
          r: 1 + 6 * next(),
          row,
          series: row % 3,
        });
      }
      // An exact duplicate in a different series belongs to the latest row.
      discs.push({ ...discs[17]!, row: 128, series: 0 });
      const { g, map } = compareWithIsolatedSeries(discs);
      const paths = map.series.map((s) => flatten(s.d));
      for (let i = 0; i < 24; i++) {
        const x = 48 * next() - 4,
          y = 48 * next() - 4,
          owner = expectedOwner(discs, g, x, y, 0.1);
        if (owner !== null)
          expect(paths.map((p) => winding(p, x, y) !== 0)).toEqual(
            paths.map((_, s) => s === owner),
          );
      }
    }),
    { numRuns: 32, seed: 72941 },
  );
});

it("keeps a lower colour edge at a tangent and at a shared vertex", () => {
  // The two small occupied discs touch at (32,32), on the coloured edge of
  // the larger lower disc. Axial tangencies and three curves meeting at one
  // vertex need the explicit lower cuts. Nearby configurations straddle EPS.
  for (const delta of [0, 5e-7, 2e-6]) {
    const discs: Disc[] = [
      { x: 32, y: 40, r: 8 + delta, series: 0, row: 0 },
      { x: 28, y: 32, r: 3, series: 1, row: 1 },
      { x: 36, y: 32, r: 3, series: 2, row: 2 },
    ];
    for (let i = 0; i < 72; i++)
      discs.push({
        x: 90 + 4 * (i % 9),
        y: 90 + 4 * Math.floor(i / 9),
        r: 2.25,
        series: i % 3,
        row: i + 3,
      });
    const { g, map } = compareWithIsolatedSeries(discs);
    const paths = map.series.map((s) => flatten(s.d));
    for (const [x, y] of [
      [32, 33],
      [32, 30],
      [28, 32],
      [36, 32],
      [31.6, 31.5],
      [32.4, 32.5],
    ] as const) {
      const expected = expectedOwner(discs, g, x, y, 0.02);
      expect(expected).not.toBeNull();
      expect(paths.map((p) => winding(p, x, y) !== 0)).toEqual(paths.map((_, s) => s === expected));
    }
  }
});
