import { expect, it } from "vitest";
import type { PointMark, Rect } from "../../src/core/contracts";
import { createSvgRenderer } from "../../src/render/svg";
import { TOKEN_BINDINGS } from "../../src/theme";
import { fakeDocument, type FakeElement } from "../finance/fixtures";

type Centre = readonly [number, number];
const tenth = (n: number) => Math.round(n * 10) / 10;
const identity = ([x, y]: Centre) => `${tenth(x)},${tenth(y)}`;

function drawnCentres(xy: Float32Array, clip: Rect): Centre[] {
  const renderer = createSvgRenderer(fakeDocument());
  const mark: PointMark = {
    type: "points",
    series: 0,
    xy,
    shape: "circle",
    size: 6,
    fill: { kind: "series", index: 0 },
  };
  const bindings = { series: ["#103060"], tokens: TOKEN_BINDINGS };
  renderer.draw(
    { width: 160, height: 120, clip, marks: [mark] },
    bindings,
    { paints: bindings, scheme: "light", forcedColors: false, moreContrast: false },
    1,
  );
  const path = (renderer.element as unknown as FakeElement)
    .all()
    .find((el) => el.tagName === "path")!
    .getAttribute("d")!;
  const circle = /M(-?[\d.]+) (-?[\d.]+)a3 3 0 11-6 0a3 3 0 116 0/gy;
  const points: Centre[] = [];
  let end = 0;
  for (let m; (m = circle.exec(path));) {
    points.push([(Math.round(Number(m[1]) * 10) - 30) / 10, Number(m[2])]);
    end = circle.lastIndex;
  }
  expect(end).toBe(path.length);
  return points;
}

function checkDisks(kept: Centre[], omitted: Centre[], clip: Rect) {
  const left = Math.floor(clip.x) - 4,
    top = Math.floor(clip.y) - 4;
  const width = Math.ceil(clip.width) + 10,
    height = Math.ceil(clip.height) + 10;
  const tiles = new Uint8Array(width * height);
  const probes = new Uint8Array(16 * width * height);
  // At each quarter-pixel sample, paint the true disk of each survivor.
  // Record unit squares separately: all four corners must belong to the same disk.
  for (const [x, y] of kept) {
    for (let r = Math.ceil(4 * (y - 3)); r <= 4 * (y + 3); r++) {
      for (let c = Math.ceil(4 * (x - 3)); c <= 4 * (x + 3); c++) {
        if ((c / 4 - x) ** 2 + (r / 4 - y) ** 2 <= 9)
          probes[(r - 4 * top) * (4 * width) + c - 4 * left] = 1;
      }
    }
    for (let r = Math.floor(y - 3); r < y + 3; r++) {
      for (let c = Math.floor(x - 3); c < x + 3; c++) {
        if ([c, c + 1].every((a) => [r, r + 1].every((b) => (a - x) ** 2 + (b - y) ** 2 <= 9))) {
          tiles[(r - top) * width + c - left] = 1;
        }
      }
    }
  }
  let probeHoles = 0,
    unwitnessed = 0;
  for (const [x, y] of omitted) {
    for (let r = Math.ceil(4 * (y - 3)); r <= 4 * (y + 3); r++) {
      for (let c = Math.ceil(4 * (x - 3)); c <= 4 * (x + 3); c++) {
        if ((c / 4 - x) ** 2 + (r / 4 - y) ** 2 <= 9)
          probeHoles += 1 - probes[(r - 4 * top) * (4 * width) + c - 4 * left]!;
      }
    }
    for (let r = Math.floor(y - 3); r < y + 3; r++) {
      for (let c = Math.floor(x - 3); c < x + 3; c++)
        unwitnessed += 1 - tiles[(r - top) * width + c - left]!;
    }
  }
  expect({ probeHoles, unwitnessed }).toEqual({ probeHoles: 0, unwitnessed: 0 });
}

it("proves source and encoded disks across word edges and all 64 phases in a fractional clip", () => {
  const clip = { x: -41.375, y: -29.625, width: 131.75, height: 101.25 };
  const source: Centre[] = [];
  const phases = new Set<number>();
  for (let col = -41; col < 90; col++)
    for (let row = -29; row < 71; row++) {
      // Leave a stepped silhouette and narrow holes inside the cloud.
      if ((col > 17 && row > 42 - col / 3) || (col % 31 === 0 && Math.abs(row) < 6)) continue;
      const fx = ((col + 41) & 7) / 8,
        fy = ((row + 29) & 7) / 8;
      const x = col + fx + (row & 1 ? 0 : 1 / 16);
      const y = row + fy + (col & 1 ? 0 : 1 / 16);
      phases.add((Math.floor(x * 8) & 7) + (Math.floor(y * 8) & 7) * 8);
      source.push([x, y]);
    }
  expect(phases.size).toBe(64);
  const xy = Float32Array.from(source.flat());
  const drawn = drawnCentres(xy, clip);
  const ids = new Set(drawn.map(identity));
  const kept = source.filter((p) => ids.has(identity(p)));
  const omitted = source.filter((p) => !ids.has(identity(p)));
  expect(drawn).toEqual(kept.map(([x, y]) => [tenth(x), tenth(y)]));
  expect(kept.length).toBeGreaterThanOrEqual(2000);
  expect(omitted.length).toBeGreaterThan(2000);
  expect(
    omitted.every(
      ([x, y]) =>
        x >= clip.x + 4 &&
        x < clip.x + clip.width - 4 &&
        y >= clip.y + 4 &&
        y < clip.y + clip.height - 4,
    ),
  ).toBe(true);
  checkDisks(kept, omitted, clip);
  checkDisks(
    drawn,
    omitted.map(([x, y]) => [tenth(x), tenth(y)]),
    clip,
  );
});
