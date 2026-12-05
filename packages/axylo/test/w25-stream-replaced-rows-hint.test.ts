// axylo/features/stream: the window is the stream's own and starts empty (docs/api/examples.ts: "seed it with
// the mounted points first, or the first append replaces them"). A chart mounted with an hour of history and
// then fed one tick therefore drops the hour, and nothing said so: both streaming examples in the docs did
// exactly that. The development build now names it once per chart; production is unchanged.
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { line, type LineOptions, type LineState } from "../src/charts/line.js";
import { stream } from "../src/features/stream.js";
import { zoom } from "../src/features/zoom.js";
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
const history = (rows: number): LineOptions["data"] => ({
  x: Array.from({ length: rows }, (_, i) => i * 10),
  series: [{ name: "Requests/s", values: Array.from({ length: rows }, (_, i) => 100 + (i % 7)) }],
});

async function live(data: LineOptions["data"], keep: number, withZoom = false) {
  const doc = new DocumentFixture();
  const node = doc.createElement("div");
  node.clientWidth = size.width;
  node.clientHeight = size.height;
  doc.body.append(node);
  const heard: Diagnostic[] = [];
  const sink = { report: (d: Diagnostic) => heard.push(d) };
  const chart = withZoom
    ? line(
        node as unknown as HTMLElement,
        { data },
        { size, sink, features: [stream({ keep }), zoom()] },
      )
    : line(node as unknown as HTMLElement, { data }, { size, sink, features: [stream({ keep })] });
  doc.flush();
  await chart.ready;
  // The first mount in a process is told about the missing stylesheet; only what appends report is read here.
  heard.length = 0;
  // A declined patch falls back to a full update, and each of those paints on its own frame.
  const settle = async (): Promise<void> => {
    for (let round = 0; round < 8; round++) {
      await Promise.resolve();
      doc.flush();
    }
  };
  /** The x of every row the chart draws now. */
  const drawn = (): number[] => {
    const state = mountOf(chart)!.state() as LineState;
    return Array.from(state.x).slice(0, state.n);
  };
  const hints = () => heard.filter((d) => d.code === "AX199" && d.field === "data");
  return { chart, settle, drawn, heard, hints };
}

describe("stream(): appends that replace rows the chart was given", () => {
  it("names the mounted rows an unseeded append replaces, once", async () => {
    // The shape of the docs' streaming example: one minute mounted, a 60-point window, one tick a second.
    const data = history(60);
    const { chart, settle, drawn, heard, hints } = await live(data, 60);
    expect(drawn()).toHaveLength(60);

    chart.stream.append(600, 104);
    await settle();
    // The documented behaviour: the window held nothing, so the tick is all the chart draws.
    expect(drawn()).toEqual([600]);
    expect(hints()).toHaveLength(1);
    const hint = hints()[0]!;
    expect(hint.severity).toBe("hint");
    expect(hint.count).toBe(60);
    expect(hint.message).toContain("starts empty, without the 60 rows");
    expect(hint.message).toContain("stream.appendBatch()");

    chart.stream.append(610, 105);
    chart.stream.appendBatch([620, 630], [[106, 107]]);
    await settle();
    expect(drawn()).toEqual([600, 610, 620, 630]);
    expect(hints()).toHaveLength(1);
    // A hint is advice, never a rejection: nothing else was reported.
    expect(heard).toHaveLength(1);
    chart.destroy();
  });

  it("says nothing when the window is seeded with the mounted rows, and keeps them", async () => {
    const data = history(60);
    const { chart, settle, drawn, heard } = await live(data, 60);
    chart.stream.appendBatch(data.x, [data.series[0]!.values]);
    chart.stream.append(600, 104);
    await settle();
    // 61 rows through a 60-row window: the oldest leaves, the mounted minute stays.
    expect(drawn()).toEqual([...Array.from(data.x).slice(1), 600]);
    expect(heard).toEqual([]);
    chart.destroy();
  });

  it("for any history and window, hints exactly when the mounted rows are lost", async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.integer({ min: 0, max: 40 }),
        fc.integer({ min: 2, max: 50 }),
        fc.boolean(),
        fc.integer({ min: 1, max: 5 }),
        async (rows, keep, seeded, ticks) => {
          const data = history(rows);
          const { chart, settle, drawn, hints } = await live(data, keep);
          if (seeded && rows) chart.stream.appendBatch(data.x, [data.series[0]!.values]);
          for (let i = 0; i < ticks; i++) chart.stream.append(1000 + i, i);
          await settle();
          const lost = rows > 0 && !seeded;
          expect(hints()).toHaveLength(lost ? 1 : 0);
          if (lost) expect(hints()[0]!.count).toBe(rows);
          // The window is what the stream was fed, newest `keep` rows of it, whatever the chart was mounted with.
          const fed = [
            ...(seeded ? Array.from(data.x) : []),
            ...Array.from({ length: ticks }, (_, i) => 1000 + i),
          ];
          expect(drawn()).toEqual(fed.slice(-keep));
          chart.destroy();
        },
      ),
      { numRuns: 60 },
    );
  });

  it("names rows given through update() when the mount had none", async () => {
    const { chart, settle, drawn, hints } = await live(history(0), 8);
    chart.stream.append(1, 5);
    chart.stream.append(2, 6);
    await settle();
    expect(hints()).toEqual([]);

    chart.update({ data: history(4) });
    await settle();
    expect(drawn()).toEqual([0, 10, 20, 30]);
    chart.stream.append(40, 7);
    await settle();
    // The window still holds its own two rows, not the four the update drew.
    expect(drawn()).toEqual([1, 2, 40]);
    expect(hints()).toHaveLength(1);
    expect(hints()[0]!.count).toBe(4);
    expect(hints()[0]!.message).toContain("does not hold the 4 rows");
    chart.destroy();
  });

  it("does not mistake the stream's own rows, handed back by an update, for rows it would lose", async () => {
    const { chart, settle, drawn, heard } = await live(history(0), 8, true);
    chart.stream.appendBatch([1, 2, 3, 4], [[5, 6, 7, 8]]);
    await settle();
    // zoom's fallback and a page restyling the chart both pass the committed window back through update().
    (
      chart as unknown as { zoom: { setDomain(d: readonly [number, number]): void } }
    ).zoom.setDomain([2, 4]);
    await settle();
    chart.update({
      data: { x: [1, 2, 3, 4], series: [{ name: "Restyled", values: [5, 6, 7, 8] }] },
    });
    await settle();
    chart.stream.append(5, 9);
    await settle();
    expect(drawn()).toEqual([1, 2, 3, 4, 5]);
    expect(heard).toEqual([]);
    chart.destroy();
  });
});
