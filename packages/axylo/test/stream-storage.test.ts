import { expect, it, vi } from "vitest";
import fc from "fast-check";
import { stream } from "../src/features/stream";
import type { LineHost, LineStreamDelta } from "../src/charts/line";
import type { Diagnostic } from "../src/shell/contracts";

function receiver(keep: number, strict = true) {
  const diagnostics: Diagnostic[] = [];
  let latest: LineStreamDelta | undefined;
  const host: Pick<LineHost, "sink" | "options" | "submit"> = {
    sink: { report: (d: Diagnostic) => diagnostics.push(d) },
    options: () => ({ strict, data: { x: [], series: [{ values: [] }] } }),
    submit: (delta: LineStreamDelta) => {
      latest = delta;
    },
  };
  return { ...stream({ keep }).setup(host as LineHost), latest: () => latest, diagnostics };
}

function allocationTrace(keep: number) {
  const floats: number[] = [];
  const slots: number[] = [];
  function track<T extends typeof Float64Array | typeof Int32Array>(type: T, lengths: number[]) {
    vi.stubGlobal(
      type.name,
      new Proxy(type, {
        construct(target, args) {
          const view = Reflect.construct(target, args) as InstanceType<T>;
          if (view.length) lengths.push(view.length);
          return view;
        },
      }),
    );
  }
  track(Float64Array, floats);
  track(Int32Array, slots);
  try {
    const { capability, diagnostics, latest } = receiver(keep);
    expect([floats, slots]).toEqual([[], []]);
    for (let x = 1; x <= 128; x++) capability.append(x, x);
    // A shuffled revision needs a duplicate check over the accepted prefix.
    capability.append(0, -3);
    const accepted = latest();
    capability.appendBatch([130, 128], [[4, 5]]);
    expect(latest()).toBe(accepted);
    expect(diagnostics.at(-1)).toMatchObject({ code: "AX108", index: 0 });
    expect(accepted?.count).toBe(129);
    expect(accepted?.yMin).toBe(-3);
    return { floats, slots };
  } finally {
    vi.unstubAllGlobals();
  }
}

it("allocates by samples received while both configured windows still have room", () => {
  expect(allocationTrace(4096)).toEqual(allocationTrace(65_536));
});

it("preserves exact extrema through warm-up, expiry and reversals of monotone runs", () => {
  fc.assert(
    fc.property(
      fc.integer({ min: 17, max: 179 }),
      fc.array(fc.integer({ min: 1, max: 200 }), { minLength: 4, maxLength: 14 }),
      (keep, widths) => {
        const { capability, latest } = receiver(keep);
        let row = 0;
        const window: number[] = [];
        for (const [phase, width] of widths.entries()) {
          const xs = Array.from({ length: width }, () => row++);
          const ys = xs.map((x) => (phase % 3 === 0 ? x : phase % 3 === 1 ? -x : x % 2 ? -0 : 0));
          if (width === 1) capability.append(xs[0]!, ys[0]!);
          else capability.appendBatch(xs, [ys]);
          window.push(...ys);
          if (window.length > keep) window.splice(0, window.length - keep);
          const delta = latest()!;
          expect([...delta.series[0]!]).toEqual(window);
          expect(delta.yMin).toBe(Math.min(...window));
          expect(delta.yMax).toBe(Math.max(...window));
        }
      },
    ),
  );
});

it("commits or rejects a shuffled batch against the surviving window", () => {
  const x = fc.integer({ min: -50, max: 50 });
  const y = fc.oneof(x, fc.constantFrom(NaN, -Infinity, Infinity, -0));
  const batch = fc.array(fc.tuple(x, y), { minLength: 1, maxLength: 18 });
  fc.assert(
    fc.property(
      fc.integer({ min: 2, max: 30 }),
      fc.boolean(),
      fc.array(batch, { minLength: 8, maxLength: 20 }),
      (keep, strict, batches) => {
        const { capability, latest } = receiver(keep, strict);
        let window: [number, number][] = [];
        for (const points of batches) {
          const previous = latest();
          const expected = [...window, ...points].slice(-keep);
          if (points.length === 1) capability.append(...points[0]!);
          else
            capability.appendBatch(
              points.map((p) => p[0]),
              [points.map((p) => p[1])],
            );
          const xs = expected.map((p) => p[0]);
          if (
            new Set(xs).size < xs.length ||
            (strict && points.some((p) => !Number.isFinite(p[1])))
          ) {
            expect(latest()).toBe(previous);
            continue;
          }
          window = expected;
          const delta = latest()!;
          const ys = window.map((p) => p[1]);
          const finite = ys.filter(Number.isFinite);
          expect([...delta.x]).toEqual(xs);
          expect([...delta.series[0]!]).toEqual(ys);
          expect([delta.xMin, delta.xMax]).toEqual([Math.min(...xs), Math.max(...xs)]);
          expect([delta.yMin, delta.yMax]).toEqual([Math.min(...finite), Math.max(...finite)]);
        }
      },
    ),
  );
});
