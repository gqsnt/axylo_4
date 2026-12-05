// Round 21 DX/SRE: a draw that throws. Spec 3.5 registers AX199 for "an error was thrown while Axylo was
// building the chart" and says "the error is passed to onDiagnostic". `prepare` already ends that way (round 7),
// but `prepare` accepts rows the draw cannot read: one `label: null` in a JSON payload passes validation in the
// polar, grid and ring-label drivers and throws in `measureAndRender`. The mount then emptied the host and
// rejected `ready` with a bare TypeError, and an update kept a stale paint, while the sink heard nothing.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  donutDriver,
  heatmapDriver,
  pieDriver,
  polarBarDriver,
  radarDriver,
} from "../src/index.js";
import type { ChartDriver, Diagnostic } from "../src/shell/contracts.js";
import { mount } from "../src/shell/index.js";

// A runtime specifier keeps @axylo/ssr sources out of this package's tsc program (rootDir is packages/axylo).
const fixturePath = "../../ssr/test/hydration-dom";
interface Node {
  clientWidth: number;
  clientHeight: number;
  readonly children: ArrayLike<unknown>;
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

type AnyDriver = ChartDriver<unknown, unknown, unknown, never>;
const size = { width: 640, height: 360 };
const errorsOf = (heard: readonly Diagnostic[]) => heard.filter((d) => d.severity === "error");

function host(): { doc: Fixture; node: Node } {
  const doc = new DocumentFixture();
  const node = doc.createElement("div");
  node.clientWidth = size.width;
  node.clientHeight = size.height;
  doc.body.append(node);
  return { doc, node };
}

// A later frame that fails is rethrown from a microtask so the page's own error handler sees it.
const ignore = (): void => {};
beforeEach(() => void process.on("uncaughtException", ignore));
afterEach(() => void process.off("uncaughtException", ignore));

const good = {
  label: "Plans",
  data: [
    { label: "Free", value: 3 },
    { label: "Team", value: 2 },
  ],
};

describe("a driver that throws while drawing reports AX199 to the sink", () => {
  it("on the first frame: the sink hears the error, then ready rejects with that same error", async () => {
    const { doc, node } = host();
    const boom = new TypeError("Cannot read properties of null (reading 'length')");
    const driver = {
      ...donutDriver,
      measureAndRender() {
        throw boom;
      },
    } as unknown as AnyDriver;
    const heard: Diagnostic[] = [];
    const chart = mount(node as unknown as HTMLElement, driver, {
      options: good,
      size,
      sink: { report: (d) => heard.push(d) },
    });
    doc.flush();
    await expect(chart.ready).rejects.toBe(boom);
    expect(errorsOf(heard)).toEqual([{ code: "AX199", severity: "error", message: String(boom) }]);
    // Unchanged: a first frame that fails removes the partial mount.
    expect(node.children).toHaveLength(0);
  });

  it("on a later frame: an accepted update whose draw throws is reported once, and the chart stays mounted", async () => {
    const { doc, node } = host();
    let broken = false;
    const draw = donutDriver.measureAndRender;
    const driver = {
      ...donutDriver,
      measureAndRender(...args: Parameters<typeof draw>) {
        if (broken) throw new Error("draw failed");
        return draw(...args);
      },
    } as unknown as AnyDriver;
    const heard: Diagnostic[] = [];
    const chart = mount(node as unknown as HTMLElement, driver, {
      options: good,
      size,
      sink: { report: (d) => heard.push(d) },
    });
    doc.flush();
    await chart.ready;
    expect(errorsOf(heard)).toEqual([]);
    broken = true;
    chart.update({
      label: "Plans",
      data: [
        { label: "Free", value: 5 },
        { label: "Team", value: 1 },
      ],
    });
    doc.flush();
    expect(errorsOf(heard)).toEqual([
      { code: "AX199", severity: "error", message: "Error: draw failed" },
    ]);
    expect(node.children).toHaveLength(1);
    await Promise.resolve();
    chart.destroy();
  });

  // One null label among valid rows, as a JSON payload with a missing name delivers it. Whether a driver draws
  // such a row or not is its own business; what may not happen is a failed chart the diagnostics never mention.
  const nullLabel: readonly (readonly [string, AnyDriver, unknown])[] = [
    [
      "donut",
      donutDriver as unknown as AnyDriver,
      {
        data: [
          { label: null, value: 1 },
          { label: "B", value: 2 },
        ],
      },
    ],
    [
      "pie",
      pieDriver as unknown as AnyDriver,
      {
        data: [
          { label: null, value: 1 },
          { label: "B", value: 2 },
        ],
      },
    ],
    [
      "heatmap",
      heatmapDriver as unknown as AnyDriver,
      { xLabels: [null, "b"], yLabels: [null, "d"], values: new Float64Array([1, 2, 3, 4]) },
    ],
    [
      "radar",
      radarDriver as unknown as AnyDriver,
      {
        axes: [
          { name: null, max: 10 },
          { name: "B", max: 10 },
          { name: "C", max: 10 },
        ],
        series: [{ name: "a", values: [1, 2, 3] }],
      },
    ],
    [
      "polarBar",
      polarBarDriver as unknown as AnyDriver,
      { categories: [null, "B", "C"], values: [1, 2, 3] },
    ],
  ];
  for (const [name, driver, options] of nullLabel)
    it(`${name} with a null label: a chart that fails to mount has told the sink why`, async () => {
      const { doc, node } = host();
      const heard: Diagnostic[] = [];
      let failure: unknown;
      try {
        const chart = mount(node as unknown as HTMLElement, driver, {
          options,
          size,
          sink: { report: (d) => heard.push(d) },
        });
        doc.flush();
        await chart.ready;
      } catch (error) {
        failure = error;
      }
      if (failure !== undefined) expect(errorsOf(heard).map((d) => d.code)).not.toEqual([]);
    });
});
