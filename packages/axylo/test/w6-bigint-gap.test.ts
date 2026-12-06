import fc from "fast-check";
import { expect, it } from "vitest";
import { cartesianDriver, type CartesianOptions } from "../src/charts/cartesian";
import { waterfallDriver, type WaterfallOptions } from "../src/charts/waterfall";
import type { Diagnostic, RenderEnv } from "../src/shell/contracts";
import { FakeDocument, FakeElement } from "./hierarchy/fake-dom";

// Spec 3.5 AX103: a value that is not a finite number is a gap, reported once per column. A bigint cell (an
// untyped caller passing a BigInt64Array row or a database id) is such a value, so a chart holding one must draw
// exactly what it draws for NaN in the same cell. Before this fix the float arithmetic threw a TypeError instead:
// cartesian() mid-render (after it had already reported the gap), waterfall() inside prepare.

class Node extends FakeElement {
  get localName(): string {
    return this.tagName;
  }
  get parentElement(): FakeElement | null {
    return this.parentNode;
  }
  override get id(): string {
    return super.id;
  }
  override set id(value: string) {
    this.setAttribute("id", value);
  }
  get lastElementChild(): FakeElement | null {
    return this.children.at(-1) ?? null;
  }
}
class Document extends FakeDocument {
  override createElement(tag: string): Node {
    return new Node(this, tag);
  }
  override createElementNS(ns: string, tag: string): Node {
    return new Node(this, tag, ns);
  }
}
const env: RenderEnv = {
  width: 640,
  height: 300,
  locale: "en-US",
  theme: { values: {}, forcedColors: false },
};

interface Driver<O, S> {
  prepare(
    options: O,
    sink: { report(d: Diagnostic): void },
  ): { ok: true; state: S } | { ok: false };
  measureAndRender(state: S, env: RenderEnv, svg: SVGSVGElement, dirty: number): unknown;
  summary?(state: S, locale: string): string;
}

/** Everything a reader gets from one chart: its diagnostics, every drawn path, and its summary. */
function drawn<O, S>(driver: Driver<O, S>, options: O) {
  const notes: Diagnostic[] = [];
  const result = driver.prepare(options, { report: (d) => notes.push(d) });
  if (!result.ok) return { accepted: false, notes };
  const svg = new Document().createElement("svg");
  driver.measureAndRender(result.state, env, svg as unknown as SVGSVGElement, 31);
  return {
    accepted: true,
    notes,
    paths: svg.all((e) => e.getAttribute("d") !== null).map((e) => e.getAttribute("d")),
    summary: driver.summary?.(result.state, "en-US"),
  };
}

/** The column as an untyped caller would pass it: `cell` replaces the value at `at`. */
const withCell = (column: readonly number[], at: number, cell: unknown): ArrayLike<number> =>
  column.map((v, i) => (i === at ? cell : v)) as ArrayLike<number>;

const cartesianOptions = (
  kind: "line" | "area" | "bar" | "scatter" | "band" | "errorBar",
  field: "x" | "y" | "low" | "high",
  cell: unknown,
): CartesianOptions => {
  const columns: Record<string, ArrayLike<number>> = { x: [1, 2, 3, 4] };
  if (kind !== "band") columns.y = [4, 6, 5, 7];
  if (kind === "band" || kind === "errorBar") {
    columns.low = [3, 5, 4, 6];
    columns.high = [5, 7, 6, 8];
  }
  columns[field] = withCell(columns[field] as number[], 1, cell);
  return { layers: [{ kind, ...columns }] } as unknown as CartesianOptions;
};

const cases = (["line", "area", "bar", "scatter", "band", "errorBar"] as const).flatMap((kind) =>
  (["x", "y", "low", "high"] as const)
    .filter((field) =>
      field === "x"
        ? true
        : field === "y"
          ? kind !== "band"
          : kind === "band" || kind === "errorBar",
    )
    .map((field) => [kind, field] as const),
);

it.each(cases)("cartesian %s layer draws a bigint %s cell as the gap it reports", (kind, field) => {
  const big = drawn(cartesianDriver, cartesianOptions(kind, field, 2n));
  expect(big.accepted).toBe(true);
  expect(big.notes).toContainEqual(
    expect.objectContaining({
      code: "AX103",
      severity: "warning",
      field: `layers[0].${field}`,
      count: 1,
      index: 1,
    }),
  );
  expect(big).toEqual(drawn(cartesianDriver, cartesianOptions(kind, field, NaN)));
  // The other three rows still draw: the gap must not blank the layer.
  expect(big.paths!.some((d) => /\d/.test(d ?? ""))).toBe(true);
});

it("cartesian treats a bigint cell like NaN for any column and position", () => {
  fc.assert(
    fc.property(
      fc.constantFrom(...cases),
      fc.array(fc.double({ min: -1e6, max: 1e6, noNaN: true }), { minLength: 4, maxLength: 4 }),
      fc.integer({ min: 0, max: 3 }),
      fc.bigInt({ min: -(2n ** 70n), max: 2n ** 70n }),
      ([kind, field], values, at, cell) => {
        const build = (v: unknown): CartesianOptions => {
          const options = cartesianOptions(kind, field, 0);
          const layer = options.layers[0] as unknown as Record<string, ArrayLike<number>>;
          layer[field] = withCell(field === "x" ? [1, 2, 3, 4] : values, at, v);
          return options;
        };
        expect(drawn(cartesianDriver, build(cell))).toEqual(drawn(cartesianDriver, build(NaN)));
      },
    ),
    { numRuns: 60 },
  );
});

const steps = (cell: unknown): WaterfallOptions =>
  ({
    categories: ["Open", "Sales", "Costs", "Tax"],
    values: withCell([10, 5, -3, -2], 1, cell),
  }) as WaterfallOptions;

it("waterfall draws a bigint step as the gap it reports and keeps the running total", () => {
  const big = drawn(waterfallDriver, steps(5n));
  expect(big.accepted).toBe(true);
  expect(big.notes).toContainEqual(
    expect.objectContaining({ code: "AX103", severity: "warning", field: "values" }),
  );
  // 10 − 3 − 2: the unreadable step contributes nothing, exactly as a NaN step does.
  expect(big.summary).toContain("ending at 5");
  expect(big).toEqual(drawn(waterfallDriver, steps(NaN)));
});

it("waterfall draws a BigInt64Array column as gaps", () => {
  const big = drawn(waterfallDriver, {
    categories: ["a", "b"],
    values: BigInt64Array.of(1n, 2n) as unknown as ArrayLike<number>,
  });
  expect(big).toEqual(drawn(waterfallDriver, { categories: ["a", "b"], values: [NaN, NaN] }));
});

it("waterfall reports a bigint stated total as differing from the running total", () => {
  const stated = (value: unknown): WaterfallOptions =>
    ({
      steps: [
        { label: "Open", value: 10 },
        { label: "Total", kind: "total", value },
      ],
    }) as WaterfallOptions;
  const big = drawn(waterfallDriver, stated(10n));
  expect(big.accepted).toBe(true);
  expect(big.notes).toContainEqual(
    expect.objectContaining({ code: "AX199", severity: "warning", field: "value", index: 1 }),
  );
  expect(big).toEqual(drawn(waterfallDriver, stated(NaN)));
});
