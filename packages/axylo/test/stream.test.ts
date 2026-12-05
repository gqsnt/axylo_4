import { expect, it } from "vitest";
import fc from "fast-check";
import {
  line,
  lineDriver,
  type LineHost,
  type LineState,
  type LineStreamDelta,
} from "../src/charts/line";
import { animate } from "../src/features/animate";
import { stream } from "../src/features/stream";
import { mount } from "../src/shell/index";
import { mountOf } from "../src/shell/runtime";
import { FakeDocument, FakeElement } from "./hierarchy/fake-dom";

class Node extends FakeElement {
  get localName() {
    return this.tagName;
  }
  override get id() {
    return super.id;
  }
  override set id(id: string) {
    this.setAttribute("id", id);
  }
  get lastElementChild() {
    return this.children.at(-1) ?? null;
  }
  override getAttribute(key: string) {
    if (
      key === "d" &&
      this.parentNode?.getAttribute("data-series") !== null &&
      this.parentNode?.tagName === "g"
    )
      (this.ownerDocument as Doc).chunkReads++;
    return super.getAttribute(key);
  }
  querySelectorAll(selectors: string) {
    const classes = selectors.split(",").map((selector) => selector.trim().slice(1));
    return this.all((node) =>
      classes.some((cls) => node.getAttribute("class")?.split(" ").includes(cls)),
    );
  }
}

class Doc extends FakeDocument {
  chunkReads = 0;
  override createElement(tag: string) {
    return new Node(this, tag);
  }
  override createElementNS(ns: string, tag: string) {
    return new Node(this, tag, ns);
  }
}

it("borrows successive exact windows across wraps without writing through the previous commit", async () => {
  await fc.assert(
    fc.asyncProperty(
      fc.integer({ min: 2, max: 30 }),
      fc.array(fc.integer({ min: 1, max: 30 }), { minLength: 3, maxLength: 10 }),
      async (keep, widths) => {
        const doc = new Doc();
        const seed = Array.from({ length: keep }, (_, i) => i);
        const chart = line(
          doc.createElement("div") as unknown as HTMLElement,
          {
            data: { x: seed, series: [{ values: seed }, { values: seed }] },
            yDomain: [-1000, 1000],
          },
          { size: { width: 720, height: 360 }, features: [stream({ keep })] },
        );
        try {
          await chart.ready;
          const state = () => mountOf(chart)!.state() as LineState;
          chart.stream.appendBatch(seed, [seed, seed.map((x) => -x)]);
          const start = state().delta!;
          let next = keep;
          for (const width of [1, ...widths, keep, keep, 1]) {
            const previous = state().delta!;
            const oldest = next - keep;
            const xs = Array.from({ length: width }, () => next++);
            if (width === 1) chart.stream.append(xs[0]!, xs[0]!, -xs[0]!);
            else chart.stream.appendBatch(xs, [xs, xs.map((x) => -x)]);
            // Callers can still be reading the predecessor while the shell adopts this batch.
            const prior = seed.map((i) => oldest + i);
            expect([...previous.x]).toEqual(prior);
            expect([...previous.series[1]!]).toEqual(prior.map((x) => -x));
            const current = state().delta!;
            const expected = seed.map((i) => next - keep + i);
            expect(current.x.buffer).toBe(start.x.buffer);
            for (const [s, y] of current.series.entries())
              expect(y.buffer).toBe(start.series[s]!.buffer);
            expect([...current.x]).toEqual(expected);
            expect([...current.series[0]!]).toEqual(expected);
            expect([...current.series[1]!]).toEqual(expected.map((x) => -x));
          }
        } finally {
          chart.destroy();
        }
      },
    ),
    { numRuns: 40 },
  );
});

it("isolates retained and modified deltas submitted to a feature host outside the mount", () => {
  const submitted: LineStreamDelta[] = [];
  const host = {
    options: () => ({ data: { x: [], series: [{ values: [] }] } }),
    submit: (delta: LineStreamDelta) => submitted.push(delta),
  } as unknown as LineHost;
  const { capability, cleanup } = stream({ keep: 3 }).setup(host);
  try {
    capability.append(1, 10);
    submitted[0]!.x[0] = 100;
    submitted[0]!.series[0]![0] = 400;
    capability.append(2, 20);
    const second = submitted[1]!;
    for (let x = 3; x <= 10; x++) capability.append(x, 10 * x);
    expect([...second.x]).toEqual([1, 2]);
    expect([...second.series[0]!]).toEqual([10, 20]);
    expect([second.yMin, second.yMax]).toEqual([10, 20]);
  } finally {
    cleanup?.();
  }
});

it("isolates a mounted replacement patchFast that retains its input", async () => {
  const submitted: LineStreamDelta[] = [];
  const doc = new Doc();
  const chart = mount(
    doc.createElement("div") as unknown as HTMLElement,
    {
      ...lineDriver,
      patchFast(_state: LineState, delta: LineStreamDelta) {
        submitted.push(delta);
        return true;
      },
    },
    {
      options: { data: { x: [0], series: [{ values: [0] }] } },
      size: { width: 720, height: 360 },
      features: [stream({ keep: 3 })],
    },
  );
  try {
    await chart.ready;
    chart.stream.append(1, 10);
    submitted[0]!.series[0]![0] = 100;
    chart.stream.append(2, 20);
    const second = submitted[1]!;
    for (let x = 3; x <= 10; x++) chart.stream.append(x, 10 * x);
    expect([...second.x]).toEqual([1, 2]);
    expect([...second.series[0]!]).toEqual([10, 20]);
  } finally {
    chart.destroy();
  }
});

it("retains default tick labels through rollover without asking motion to snapshot translated paths", async () => {
  const doc = new Doc();
  const x = Float64Array.from({ length: 600 }, (_, i) => i);
  const chart = line(
    doc.createElement("div") as unknown as HTMLElement,
    {
      data: { x, series: [{ values: x.map((i) => i % 10) }] },
      yDomain: [0, 10],
    },
    { size: { width: 720, height: 360 }, features: [stream({ keep: 600 }), animate()] },
  );
  try {
    await chart.ready;
    chart.stream.appendBatch(x, [x.map((i) => i % 10)]);
    const live = mountOf(chart)!;
    const axis = live.svg.children[2]!;
    const label = Array.from(axis.children).find((tick) => tick.textContent === "100");
    expect(label).toBeDefined();
    for (let i = 600; i < 700; i++) {
      chart.stream.append(i, i % 10);
      expect(Array.from(axis.children).find((tick) => tick.textContent === "100")).toBe(label);
      const dx = Number(
        /^translate\(([^,]+),0\)$/.exec(axis.getAttribute("transform") ?? "")?.[1] ?? 0,
      );
      const plot = (live.state() as LineState).plot!;
      expect(Number(label!.getAttribute("x")) + dx).toBeCloseTo(
        plot.left + ((699 - i) * plot.width) / 599,
        4,
      );
    }
    expect(live.svg.children[4]!.children[0]!.localName).toBe("g");
    expect(doc.chunkReads).toBe(0);
  } finally {
    chart.destroy();
  }
});
