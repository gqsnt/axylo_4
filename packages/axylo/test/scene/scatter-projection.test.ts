import { expect, it } from "vitest";
import { linearScale, timeScale } from "../../src/scale";
import { logScale } from "../../src/scale/log";
import { position } from "../../src/scene/geometry";
import { scatterPoints } from "../../src/scene/lines";
import { frame, scatter } from "../lookup/fixtures";

it("matches scalar Float32 positions across interior runs, exact endpoints and fallbacks", () => {
  const x = Float64Array.of(-2, -1, 0, 0.01, 1, 2, 3, 4, 5, 9.999, 10, 11, 12);
  const y = Float64Array.of(4, 10, 0, 1.5, 10.25, 9, 10, -1, 2.75, 0.25, 10, 8, 3);
  const data = frame("scatter", { x: "x", y: "y", data: { columns: { x, y } } });
  const view = scatter(data, {
    visiblePoints: [{ start: 1, end: x.length - 1 }],
    cues: [{ marker: "circle", dash: { normal: [], contrast: [] } }],
  });
  // At the right domain endpoint, origin + extent rounds to zero while the scale returns one.
  const offset = linearScale([0, 10], [2 ** 55, 1]);
  const time = timeScale([0, 10], [91.125, -27.25]);
  const log = logScale([0.1, 10], [250.25, -80.5]);
  const wide = linearScale([-1e308, 1e308], [-1e308, 1e308]);
  for (const [sx, sy] of [
    [time, offset],
    [offset, time],
    [log, time],
    [time, log],
    [wide, offset],
  ] as const) {
    const expected = Float32Array.from(
      Array.from(x.subarray(1, -1)).flatMap((v, i) => [position(sx, v), position(sy, y[i + 1]!)]),
    );
    const [mark] = scatterPoints(view, { kind: "xy", x: sx, y: sy });
    expect(new Uint32Array(mark!.xy.buffer)).toEqual(new Uint32Array(expected.buffer));
  }
});
