// axylo/features/stream: a y value that is not a finite number is a gap (spec 3.5, AX103), and C76 made a bigint
// cell from an untyped caller (a JSON reviver, a database driver's int64) that same gap for mounted data. The
// stream window is a Float64Array, and storing a bigint into one throws, as does the unary plus the non-strict
// check coerces with; so the same cell appended live was an uncaught TypeError out of the caller's tick handler.
import { describe, expect, it } from "vitest";
import { line, type LineOptions, type LineState } from "../src/charts/line.js";
import { stream } from "../src/features/stream.js";
import type { Diagnostic } from "../src/shell/contracts.js";
import { mountOf } from "../src/shell/runtime.js";

// A runtime specifier keeps @axylo/ssr sources out of this package's tsc program (rootDir is packages/axylo).
const fixturePath = "../../ssr/test/hydration-dom";
interface Node {
  clientWidth: number;
  clientHeight: number;
  append(child: Node): void;
}
interface Fixture {
  readonly body: Node;
  createElement(tag: string): Node;
  /** Runs the frames the charts scheduled. */
  flush(): void;
}
const { DocumentFixture } = (await import(/* @vite-ignore */ fixturePath)) as {
  DocumentFixture: new () => Fixture;
};

const size = { width: 640, height: 360 };
// What an untyped caller hands over: the signature says number, the runtime value is a bigint.
const big = (value: bigint): number => value as unknown as number;

async function live(strict: boolean) {
  const doc = new DocumentFixture();
  const node = doc.createElement("div");
  node.clientWidth = size.width;
  node.clientHeight = size.height;
  doc.body.append(node);
  const heard: Diagnostic[] = [];
  const sink = { report: (d: Diagnostic) => heard.push(d) };
  const options: LineOptions = {
    strict,
    data: {
      x: [0, 1],
      series: [
        { name: "A", values: [1, 2] },
        { name: "B", values: [3, 4] },
      ],
    },
  };
  const chart = line(node as unknown as HTMLElement, options, {
    size,
    sink,
    features: [stream({ keep: 8 })],
  });
  doc.flush();
  await chart.ready;
  heard.length = 0;
  // A declined patch falls back to a full update, and each of those paints on its own frame.
  const settle = async (): Promise<void> => {
    for (let round = 0; round < 8; round++) {
      await Promise.resolve();
      doc.flush();
    }
  };
  /** The rows the chart draws now: x, then one y per series. */
  const drawn = (): number[][] => {
    const state = mountOf(chart)!.state() as LineState;
    const x = Array.from(state.x as ArrayLike<number>).slice(0, state.n);
    return [x, ...state.ys.map((y) => Array.from(y).slice(0, state.n))];
  };
  const rejected = () => heard.filter((d) => d.code === "AX103");
  return { chart, settle, drawn, heard, rejected };
}

describe("stream(): a bigint y is a gap, not a TypeError", () => {
  it("append() stores the bigint cell as a gap and keeps the rest of the row", async () => {
    const { chart, settle, drawn } = await live(false);
    chart.stream.append(10, 5, 6);
    expect(() => chart.stream.append(11, big(7n), 8)).not.toThrow();
    chart.stream.append(12, 9, 10);
    await settle();
    expect(drawn()).toEqual([
      [10, 11, 12],
      [5, NaN, 9],
      [6, 8, 10],
    ]);
    expect(chart.stream.length()).toBe(3);
    chart.destroy();
  });

  it("appendBatch() stores bigint cells as gaps, whole column or mixed with numbers", async () => {
    const { chart, settle, drawn } = await live(false);
    expect(() =>
      chart.stream.appendBatch(
        [10, 11],
        [
          [big(1n), big(2n)],
          [3, 4],
        ],
      ),
    ).not.toThrow();
    expect(() =>
      chart.stream.appendBatch(
        [12, 13],
        [
          [5, big(6n)],
          [7, 8],
        ],
      ),
    ).not.toThrow();
    await settle();
    expect(drawn()).toEqual([
      [10, 11, 12, 13],
      [NaN, NaN, 5, NaN],
      [3, 4, 7, 8],
    ]);
    chart.destroy();
  });

  it("strict charts reject the bigint row with AX103, as they do NaN, and keep the window", async () => {
    const { chart, settle, drawn, rejected } = await live(true);
    chart.stream.appendBatch(
      [10, 11],
      [
        [1, 2],
        [3, 4],
      ],
    );
    expect(() => chart.stream.append(12, big(5n), 6)).not.toThrow();
    expect(rejected()).toHaveLength(1);
    expect(rejected()[0]).toMatchObject({ severity: "warning", field: "series", count: 1 });
    expect(() =>
      chart.stream.appendBatch(
        [12, 13],
        [
          [big(5n), big(6n)],
          [7, 8],
        ],
      ),
    ).not.toThrow();
    expect(rejected()).toHaveLength(2);
    expect(rejected()[1]).toMatchObject({ severity: "warning", field: "series", count: 2 });
    await settle();
    expect(drawn()).toEqual([
      [10, 11],
      [1, 2],
      [3, 4],
    ]);
    chart.destroy();
  });

  it("a bigint x is still the AX103 x error: positions cannot have gaps", async () => {
    const { chart, heard } = await live(false);
    expect(() => chart.stream.append(big(10n), 1, 2)).not.toThrow();
    expect(() => chart.stream.appendBatch([big(10n)], [[1], [2]])).not.toThrow();
    expect(heard.map((d) => [d.code, d.severity, d.field])).toEqual([
      ["AX103", "error", "x"],
      ["AX103", "error", "x"],
    ]);
    expect(chart.stream.length()).toBe(0);
    chart.destroy();
  });
});
