import fc from "fast-check";
import { expect, it, vi } from "vitest";
import { cartesianDriver, type CartesianOptions } from "../src/charts/cartesian";
import type { LookupHit, RenderEnv } from "../src/shell/contracts";
import { FakeDocument, FakeElement } from "./hierarchy/fake-dom";

class SvgElement extends FakeElement {
  override get id(): string {
    return super.id;
  }
  override set id(value: string) {
    this.setAttribute("id", value);
  }
  get localName(): string {
    return this.tagName;
  }
  get parentElement(): FakeElement | null {
    return this.parentNode;
  }
  get lastElementChild(): FakeElement | null {
    return this.children.at(-1) ?? null;
  }
}

class SvgDocument extends FakeDocument {
  override createElementNS(ns: string, tag: string): SvgElement {
    return new SvgElement(this, tag, ns);
  }
}

const env: RenderEnv = {
  width: 640,
  height: 300,
  locale: "en-US",
  theme: { values: {}, forcedColors: false },
};

function render(options: CartesianOptions) {
  const prepared = cartesianDriver.prepare(options, { report() {} });
  if (!prepared.ok) throw new Error("Fixture rejected");
  const svg = new SvgDocument().createElementNS("http://www.w3.org/2000/svg", "svg");
  cartesianDriver.measureAndRender(prepared.state, env, svg as unknown as SVGSVGElement, 31);
  return prepared.state;
}

it("preserves clipped-edge centers, original layer ranks and cross-axis ties", () => {
  const state = render({
    xDomain: [0, 1],
    yDomain: [0, 1],
    yRightScale: "log",
    yRightDomain: [1, 100],
    layers: [
      { kind: "scatter", x: [2, -Number.MIN_VALUE, -1, NaN, 0], y: [0.5, 0, 0, 0.5, 0.5] },
      { kind: "scatter", x: [0], y: [0.5], opacity: 0 },
      { kind: "line", x: [1, 0, -1], y: [100, 10, 10], yAxis: "right" },
    ],
  });
  const { left, top, height } = state.plot!;
  const lookup = cartesianDriver.createLookup!(state);
  // The number just below zero projects to the same pixel as the left edge.
  expect(lookup.hit(left, top + height)).toEqual({ index: 1, distance: 0 });
  // The later layer wins at the shared center, using its original global rank.
  expect(lookup.hit(left, top + height / 2)).toEqual({ index: 7, distance: 0 });
  expect(cartesianDriver.readPoint(state, 7)?.point).toMatchObject({
    layerIndex: 2,
    pointIndex: 1,
    y: 10,
  });
  expect(lookup.hit(left - 1, top + height / 2)).toBeNull();
});

it("agrees with exhaustive nearest-center picking on shuffled and incomplete layers", () => {
  const row = fc.tuple(
    fc.oneof(fc.integer({ min: -6, max: 6 }), fc.constantFrom(NaN, Infinity, -Infinity)),
    fc.oneof(fc.integer({ min: -3, max: 13 }), fc.constantFrom(NaN, Infinity)),
  );
  const scatter = fc.array(row, { maxLength: 18 });
  const probe = fc.tuple(fc.integer({ min: -1, max: 11 }), fc.integer({ min: -1, max: 11 }));
  fc.assert(
    fc.property(
      fc.tuple(scatter, scatter, scatter),
      fc.array(probe, { minLength: 5, maxLength: 8 }),
      (input, probes) => {
        // One visible center ensures a frame even when all generated rows are empty or invalid.
        const rows = [[[0, 5]], ...input];
        const state = render({
          xDomain: [-3, 3],
          yDomain: [0, 10],
          layers: rows.map((r, i) => ({
            kind: "scatter",
            x: r.map(([x]) => x!),
            y: r.map(([, y]) => y!),
            opacity: i === 2 ? 0 : 1,
          })),
        });
        const { left, top, width, height } = state.plot!;
        const bottom = top + height;
        const lookup = cartesianDriver.createLookup!(state);
        const key = (x: number) => (Number.isFinite(x) ? x : Infinity);
        const sorted = rows.map((layer) => layer.slice().sort(([a], [b]) => key(a!) - key(b!)));
        for (const [rx, ry] of probes) {
          const x = left + (rx / 10) * width,
            y = top + (ry / 10) * height;
          let expected: LookupHit | null = null,
            best = 32 ** 2,
            rank = 0;
          if (rx >= 0 && rx <= 10 && ry >= 0 && ry <= 10) {
            for (const [layer, samples] of sorted.entries()) {
              for (const [vx, vy] of samples) {
                const index = rank++;
                if (layer === 2 || !Number.isFinite(vx) || !Number.isFinite(vy)) continue;
                if (vx! < -3 || vx! > 3 || vy! < 0 || vy! > 10) continue;
                const dx = x - (left + ((vx! + 3) / 6) * width);
                const dy = y - (bottom + (vy! / 10) * -height);
                const distance = dx * dx + dy * dy;
                if (distance <= best) {
                  best = distance;
                  expected = { index, distance: Math.sqrt(distance) };
                }
              }
            }
          }
          expect(lookup.hit(x, y)).toEqual(expected);
        }
      },
    ),
    { numRuns: 1_000 },
  );
});

it("bounds first-hover reads and grid storage by visible ranks in a million-point layer", () => {
  const count = 1_000_000;
  const first = 580_000;
  const y = new Float64Array(count).fill(0.5);
  const data = Float64Array.from({ length: count }, (_, i) => i);
  let reads = 0;
  const x = new Proxy(data, {
    get(target, key) {
      if (typeof key === "string" && Number.isInteger(+key)) reads++;
      return Reflect.get(target, key, target);
    },
  });
  const state = render({
    xDomain: [first, first + 64],
    yDomain: [0, 1],
    layers: [{ kind: "line", x, y }],
  });
  const { left, top, height, width } = state.plot!;
  const U16 = Uint16Array,
    U32 = Uint32Array;
  let bytes = 0;
  vi.stubGlobal(
    "Uint16Array",
    class extends U16 {
      constructor(length: number) {
        super(length);
        bytes += this.byteLength;
      }
    },
  );
  vi.stubGlobal(
    "Uint32Array",
    class extends U32 {
      constructor(length: number) {
        super(length);
        bytes += this.byteLength;
      }
    },
  );
  reads = 0;
  try {
    const lookup = cartesianDriver.createLookup!(state);
    expect(lookup.hit(left + width / 2, top + height / 2)).toEqual({
      index: first + 32,
      distance: 0,
    });
  } finally {
    vi.unstubAllGlobals();
  }
  // Two binary searches plus the 65 in-view samples and one local pick.
  expect(reads).toBeLessThan(200);
  // The grid's heads and links fit a small visible population and use 16-bit ranks.
  expect(bytes).toBeGreaterThan(0);
  expect(bytes).toBeLessThan(512);
});
