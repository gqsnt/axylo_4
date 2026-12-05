import fc from "fast-check";
import { describe, expect, it, vi } from "vitest";
import { calendarDriver } from "../src/charts/calendar";
import { heatmapDriver, type HeatmapOptions } from "../src/charts/heatmap";
import type { RenderEnv } from "../src/shell/contracts";
import { SVG_NS } from "../src/shell/dom";
import { FakeDocument, FakeElement } from "./hierarchy/fake-dom";

const sink = { report() {} };
const frame = {
  width: 920,
  height: 568,
  dpr: 1,
  locale: "en",
  theme: { values: {}, forcedColors: false },
};
const surface = () => new FakeDocument().createElementNS(SVG_NS, "svg");
const asSvg = (node: FakeElement) => node as unknown as SVGSVGElement;
type State = Extract<ReturnType<typeof heatmapDriver.prepare>, { ok: true }>["state"];

function prepare(options: HeatmapOptions, previous?: State) {
  const result = heatmapDriver.prepare(options, sink, previous);
  if (!result.ok) throw new Error("grid rejected");
  return result.state;
}
function draw(svg: FakeElement, state: State, env: RenderEnv = frame) {
  heatmapDriver.measureAndRender(state, env, asSvg(svg), 31);
}
function markup(el: FakeElement): unknown {
  return [
    el.tagName,
    [...el.attributes],
    el.children.length ? el.children.map(markup) : el.textContent,
  ];
}
function expectFresh(el: FakeElement, options: HeatmapOptions, env = frame) {
  const fresh = surface();
  draw(fresh, prepare(options), env);
  expect(markup(el)).toEqual(markup(fresh));
}

describe("grid paint across data revisions", () => {
  it("retains all 480 cells and their labels when one value changes", () => {
    const svg = surface(),
      values = new Float64Array(480),
      options = {
        rows: 20,
        cols: 24,
        values,
        showValues: true,
        color: { domain: [0, 1] as const },
      };
    const state = prepare(options);
    draw(svg, state);
    const marks = [...svg.children[0]!.children];
    expect(marks).toHaveLength(960);
    const create = vi.spyOn(svg.ownerDocument, "createElementNS");
    values[241] = 1;
    const updated = prepare(options, state);
    draw(svg, updated);
    expect(create).not.toHaveBeenCalled();
    marks.forEach((mark, i) => expect(svg.children[0]!.children[i]).toBe(mark));
    expect(marks[480 + 241]!.textContent).toBe("1");
    expect(heatmapDriver.readPoint(updated, 241)?.point.value).toBe(1);
    expectFresh(svg, options);
  });

  it("updates only the two affected color paths after two revisions coalesce", () => {
    const svg = surface(),
      values = Float64Array.from({ length: 720 }, (_, i) => i % 3);
    const options = { cols: 30, rows: 24, values, color: { domain: [0, 2] as const } };
    const first = prepare(options);
    draw(svg, first);
    const paths = [...svg.children[0]!.children];
    expect(paths).toHaveLength(3);
    const writes = paths.map((p) => vi.spyOn(p, "setAttribute"));
    values[0] = 1;
    const pending = prepare(options, first);
    values[1] = 0;
    const committed = prepare(options, pending);
    draw(svg, committed);
    expect(writes.map((spy) => spy.mock.calls.map(([key]) => key))).toEqual([["d"], ["d"], []]);
    expectFresh(svg, options);
    const cell = heatmapDriver.focusCoords!(committed, 0)!;
    expect(heatmapDriver.createLookup!(committed).hit(cell.x + 1, cell.y + 1)?.index).toBe(0);
    expect(heatmapDriver.table!(committed, 0, 2).rows).toEqual([
      ["1", "1", "1"],
      ["1", "2", "0"],
    ]);
  });

  it("matches a cold paint after resizing, reshaping, changing the domain or switching rendering modes", () => {
    fc.assert(
      fc.property(
        fc.array(
          fc.record({
            cols: fc.constantFrom(19, 20, 25),
            rows: fc.constantFrom(20, 25, 30),
            width: fc.constantFrom(600, 920),
            labelled: fc.boolean(),
            alternate: fc.boolean(),
            seed: fc.integer({ min: 0, max: 13 }),
          }),
          { minLength: 2, maxLength: 7 },
        ),
        (steps) => {
          const svg = surface();
          let state: State | undefined;
          for (const step of steps) {
            const values = Float64Array.from({ length: step.cols * step.rows }, (_, i) => {
              const v = (i + step.seed) % 17;
              return v === 0 ? NaN : v === 1 ? Infinity : v;
            });
            const options = {
              ...step,
              values,
              showValues: step.labelled,
              color: {
                domain: step.alternate ? ([0, 4] as const) : ([0, 16] as const),
                stops: step.alternate ? ["#fee000", "#331177"] : undefined,
              },
              yLabels: step.labelled
                ? Array.from({ length: step.rows }, (_, i) => "Row " + i)
                : undefined,
            };
            const env = { ...frame, width: step.width };
            state = prepare(options, state);
            draw(svg, state, env);
            expectFresh(svg, options, env);
          }
        },
      ),
      { numRuns: 20 },
    );
  });

  it("clears unclaimed matching markup and recovers after the plot becomes too small", () => {
    const svg = surface(),
      group = svg.ownerDocument.createElementNS(SVG_NS, "g");
    group.setAttribute("class", "axylo-heatmap");
    group.append(svg.ownerDocument.createElementNS(SVG_NS, "line"));
    svg.append(group);
    const options = { cols: 32, rows: 32, values: new Float64Array(1024).fill(1) };
    const state = prepare(options);
    draw(svg, state);
    expect(svg.children[0]).toBe(group);
    expect(group.children.map((node) => node.tagName)).toEqual(["path"]);
    draw(svg, state, { ...frame, width: 10 });
    expect(svg.children).toHaveLength(0);
    draw(svg, state);
    expectFresh(svg, options);
  });

  it("retains calendar opacity paths and only claims the calendar layer", () => {
    const svg = surface();
    const foreign = svg.ownerDocument.createElementNS(SVG_NS, "g");
    foreign.setAttribute("class", "overlay");
    svg.append(foreign);
    const dates = ["2025-01-01", "2025-01-02", "2025-01-03"];
    const options = { dates, values: [0, 1, 0], colorRange: [0, 1] as const };
    const a = calendarDriver.prepare(options, sink);
    if (!a.ok) throw new Error("calendar rejected");
    calendarDriver.measureAndRender(a.state, frame, asSvg(svg), 31);
    const paths = svg.all((n) => n.tagName === "path");
    expect(paths).toHaveLength(2);
    const b = calendarDriver.prepare({ ...options, values: [0, 1, 1] }, sink, a.state);
    if (!b.ok) throw new Error("calendar rejected");
    calendarDriver.measureAndRender(b.state, frame, asSvg(svg), 31);
    expect(svg.children[0]).toBe(foreign);
    svg.all((n) => n.tagName === "path").forEach((path, i) => expect(path).toBe(paths[i]));
    expect(paths[0]!.getAttribute("d")!.match(/M/g)).toHaveLength(1);
    expect(paths[1]!.getAttribute("d")!.match(/M/g)).toHaveLength(2);
  });
});
