// C98: hoisted fast-y check in the line encoder; editorial keeps only its strings.
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { encodeLinePath } from "../src/charts/cartesian-core.js";
import { line } from "../src/charts/line.js";
import { editorial } from "../src/features/editorial.js";
import { FakeDocument, FakeElement } from "./hierarchy/fake-dom.js";

const plot = { left: 0, top: 0, width: 400, height: 200 };
const numbers = (d: string) => (d.match(/-?[\d.]+(?:e[-+]?\d+)?/g) ?? []).map(Number);

describe("C98 encodeLinePath y projection", () => {
  it("maps the y domain ends to the plot bottom and top for any finite domain", () => {
    fc.assert(
      fc.property(
        fc.double({ min: -1e6, max: 1e6, noNaN: true }),
        fc.double({ min: 1e-3, max: 1e6, noNaN: true }),
        (y0, span) => {
          const y1 = y0 + span;
          const d = encodeLinePath([0, 1], [y0, y1], null, 2, 0, 1, y0, y1, plot);
          const ys = numbers(d).filter((_, i) => i % 2 === 1);
          expect(ys[0]).toBeCloseTo(plot.height, 1);
          expect(ys[1]).toBeCloseTo(0, 1);
        },
      ),
    );
  });

  it("stays finite across both ends of the double range and below the 1e-306 span", () => {
    for (const [y0, y1] of [
      [-1e308, 1e308],
      [1e-308, 2e-308],
    ] as const) {
      const d = encodeLinePath(
        [0, 1, 2],
        [y0, (y0 + y1) / 2 || 0, y1],
        null,
        3,
        0,
        2,
        y0,
        y1,
        plot,
      );
      expect(d).not.toMatch(/NaN|Infinity/);
      const ys = numbers(d).filter((_, i) => i % 2 === 1);
      expect(ys[0]).toBeCloseTo(plot.height, 1);
      expect(ys[2]).toBeCloseTo(0, 1);
    }
  });

  it("encodes shuffled x through the order identically to sorted x", () => {
    const x = [3, 0, 2, 1];
    const y = [30, 0, 20, 10];
    const order = Uint32Array.from([1, 3, 2, 0]);
    expect(encodeLinePath(x, y, order, 4, 0, 3, 0, 30, plot)).toBe(
      encodeLinePath([0, 1, 2, 3], [0, 10, 20, 30], null, 4, 0, 3, 0, 30, plot),
    );
  });
});

describe("C98 editorial", () => {
  it("keeps the strings it was given, not the options object", async () => {
    const options: { title?: string; data?: unknown } = { title: "Original" };
    const feature = editorial(options);
    options.title = "Changed later";
    const doc = new FakeDocument();
    const host = doc.createElement("div");
    doc.body.appendChild(host);
    const chart = line(
      host as unknown as HTMLElement,
      { data: { x: [0, 1, 2], series: [{ values: [1, 2, 3] }] } },
      { size: { width: 640, height: 320 }, features: [feature] } as unknown as NonNullable<
        Parameters<typeof line>[2]
      >,
    );
    await chart.ready;
    const texts = host.all((e: FakeElement) => e.tagName === "P").map((e) => e.textContent);
    expect(texts).toContain("Original");
    expect(texts).not.toContain("Changed later");
    chart.destroy();
  });
});
