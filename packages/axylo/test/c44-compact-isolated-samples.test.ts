import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { compact } from "../src/charts/compact";

// Just enough DOM for a fixed-size compact chart: no ResizeObserver is needed when width and height are given.
class FakeEl {
  attrs = new Map<string, string>();
  children: FakeEl[] = [];
  parentNode: FakeEl | null = null;
  isConnected = true;
  clientWidth = 0;
  clientHeight = 0;
  constructor(public ownerDocument: FakeDoc) {}
  setAttribute(k: string, v: string): void {
    this.attrs.set(k, v);
  }
  getAttribute(k: string): string | null {
    return this.attrs.get(k) ?? null;
  }
  removeAttribute(k: string): void {
    this.attrs.delete(k);
  }
  append(...nodes: FakeEl[]): void {
    for (const n of nodes) {
      n.parentNode = this;
      this.children.push(n);
    }
  }
  remove(): void {
    if (this.parentNode) this.parentNode.children.splice(this.parentNode.children.indexOf(this), 1);
    this.parentNode = null;
  }
}
class FakeDoc {
  defaultView = { devicePixelRatio: 1 };
  createElement(): FakeEl {
    return new FakeEl(this);
  }
  createElementNS(): FakeEl {
    return new FakeEl(this);
  }
}

function lineMark(values: ArrayLike<number>, width = 200): FakeEl {
  const host = new FakeDoc().createElement();
  compact(host as unknown as HTMLElement, { values, kind: "line", width, height: 30 });
  return host.children[0]!.children[0]!;
}

/** Runs of consecutive finite samples, as [start, length]. */
function finiteRuns(values: readonly number[]): Array<[number, number]> {
  const runs: Array<[number, number]> = [];
  for (let i = 0; i < values.length; i++) {
    if (!Number.isFinite(values[i]!)) continue;
    const start = i;
    while (i + 1 < values.length && Number.isFinite(values[i + 1]!)) i++;
    runs.push([start, i - start + 1]);
  }
  return runs;
}

describe("compact line sparkline: samples isolated by gaps stay visible", () => {
  it("draws a lone sample between gaps as a zero-length round-capped segment", () => {
    // Index 1 and index 5 (the latest reading after an outage) each have no finite neighbour.
    const path = lineMark([NaN, 5, NaN, 3, 4, NaN, 6]);
    const d = path.getAttribute("d")!;
    const subpaths = d.split("M").slice(1);
    expect(subpaths).toHaveLength(3);
    // A bare moveto paints nothing; every subpath needs a drawing command.
    for (const one of subpaths) expect(one).toMatch(/[Lh]/);
    expect(subpaths[0]).toMatch(/h0$/);
    expect(subpaths[2]).toMatch(/h0$/);
    expect(subpaths[1]).not.toContain("h0");
    // The dot is drawn by the cap, so it needs the round cap the line kind sets.
    expect(path.getAttribute("stroke-linecap")).toBe("round");
  });

  it("for any gappy series, every finite run produces exactly one painted subpath", () => {
    fc.assert(
      fc.property(
        fc.array(fc.oneof(fc.constant(NaN), fc.double({ min: -1e6, max: 1e6, noNaN: true })), {
          minLength: 2,
          maxLength: 80,
        }),
        (values) => {
          // 200 px wide keeps every series below the decimation threshold (n > 2 * width).
          const d = lineMark(values).getAttribute("d")!;
          const runs = finiteRuns(values);
          const subpaths = d ? d.split("M").slice(1) : [];
          expect(subpaths).toHaveLength(runs.length);
          subpaths.forEach((one, k) => {
            expect(one).toMatch(/[Lh]/);
            // A run of one sample is the only case that needs the zero-length segment.
            expect(one.endsWith("h0")).toBe(runs[k]![1] === 1);
          });
        },
      ),
    );
  });

  it("keeps lone samples visible when the series is decimated", () => {
    const values = new Float64Array(2000).fill(NaN);
    values[700] = 4;
    values.fill(2, 1200, 1400);
    const subpaths = lineMark(values, 100).getAttribute("d")!.split("M").slice(1);
    expect(subpaths).toHaveLength(2);
    expect(subpaths[0]).toMatch(/h0$/);
    for (const one of subpaths) expect(one).toMatch(/[Lh]/);
  });
});
