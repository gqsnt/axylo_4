import fc from "fast-check";
import { expect, it, vi } from "vitest";
import { sunburstDriver } from "../../src/charts/sunburst";
import { treemapDriver } from "../../src/charts/treemap";
import { layoutRings, pickSunburst } from "../../src/hierarchy/sunburst/layout";
import { buildHierarchy, subtreeEnd } from "../../src/hierarchy/tree";
import { layoutTiles, pickTreemap } from "../../src/hierarchy/treemap/layout";
import type { RenderEnv } from "../../src/shell/contracts";
import { DiagnosticCollector } from "./collector";
import { FakeDocument } from "./fake-dom";
import { arbTree } from "./fixtures";

const model = (data: unknown) => buildHierarchy(data, "", new DiagnosticCollector());
const tileOptions = { header: 16, padding: 2 };

it("a drilled branch fills the same viewport as that branch alone, with picks in model coordinates", () => {
  fc.assert(
    fc.property(
      arbTree(3),
      fc.integer({ min: 1, max: 40 }),
      fc.integer({ min: 1, max: 800 }),
      fc.integer({ min: 1, max: 600 }),
      fc.double({ min: 0, max: 1, noNaN: true }),
      fc.double({ min: 0, max: 1, noNaN: true }),
      (branch, before, width, height, u, v) => {
        const leaf = { label: "Sibling", value: 1 };
        const full = model({ children: [...Array(before).fill(leaf), branch, leaf] });
        const alone = model(branch);
        const root = before + 1;
        const end = subtreeEnd(full, root);
        const rect = { x: 0, y: 0, width, height };
        const cx = width / 2,
          cy = height / 2,
          radius = Math.min(cx, cy);
        const tiles = layoutTiles(full, root, end, rect, tileOptions);
        const singleTiles = layoutTiles(alone, 0, alone.count, rect, tileOptions);
        for (const key of ["x", "y", "w", "h", "header"] as const) {
          expect(tiles[key]).toHaveLength(alone.count);
          expect(tiles[key]).toEqual(singleTiles[key]);
        }
        const rings = layoutRings(full, root, end, cx, cy, radius);
        const singleRings = layoutRings(alone, 0, alone.count, cx, cy, radius);
        for (const key of ["a0", "a1", "r0", "r1"] as const) {
          expect(rings[key]).toHaveLength(alone.count);
          expect(rings[key]).toEqual(singleRings[key]);
        }
        const x = u * width,
          y = v * height;
        const tile = pickTreemap(alone, singleTiles, x, y);
        const ring = pickSunburst(alone, singleRings, x, y);
        expect(pickTreemap(full, tiles, x, y)).toBe(tile < 0 ? -1 : root + tile);
        expect(pickSunburst(full, rings, x, y)).toBe(ring < 0 ? -1 : root + ring);
      },
    ),
  );
});

for (const driver of [treemapDriver, sunburstDriver]) {
  it(`${driver.kind}: hidden siblings do not increase layout allocation after Enter or on resize`, () => {
    const render = (siblings: number) => {
      const branch = {
        label: "Branch",
        children: [
          { label: "A", value: 1 },
          { label: "B", value: 3 },
        ],
      };
      const other = Array.from({ length: siblings }, (_, i) => ({ label: String(i), value: 1 }));
      const prepared = driver.prepare({ data: { children: [...other, branch] } }, { report() {} });
      if (!prepared.ok) throw new Error("Valid hierarchy was rejected");
      const s = prepared.state;
      const root = siblings + 1;
      const svg = new FakeDocument().createElementNS(
        "http://www.w3.org/2000/svg",
        "svg",
      ) as unknown as SVGSVGElement;
      const env: RenderEnv = {
        width: 400,
        height: 300,
        locale: "en",
        theme: { values: {}, forcedColors: false },
      };
      driver.measureAndRender(s, env, svg, 31);
      driver.navigate(s, root, "Enter");
      expect(s.rootIndex).toBe(root);

      let bytes = 0;
      vi.stubGlobal(
        "Float64Array",
        new Proxy(Float64Array, {
          construct(target, args) {
            const result = Reflect.construct(target, args) as Float64Array;
            bytes += result.byteLength;
            return result;
          },
        }),
      );
      try {
        driver.measureAndRender(s, env, svg, 1);
        driver.measureAndRender(s, { ...env, width: 720 }, svg, 2);
      } finally {
        vi.unstubAllGlobals();
      }
      expect(driver.focusCoords!(s, root - 1)).toBeNull();
      expect(driver.focusCoords!(s, root + 2)).toBeTruthy();
      return bytes;
    };
    expect(render(2048)).toBe(render(1));
  });
}
