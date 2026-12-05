import sizeCaps from "../../../scripts/size-caps.json" with { type: "json" };
import { resolve } from "node:path";
import { gzipSync } from "node:zlib";
import { build } from "esbuild";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { ChartDriver, Diagnostic, RenderEnv } from "../src/shell/contracts";
import { rawNumber, type TableDriver } from "../src/shell/runtime";
import { TURN, arcPath, angleWithin, normalizeAngle, polarPoint, sectorPath, toPolar } from "../src/charts/polar-core";
import { radarDriver, type RadarOptions } from "../src/charts/radar";
import { polarBarDriver, polarBarMarks, type PolarBarOptions, type PolarBarState } from "../src/charts/polar-bar";
import { gaugeDriver, type GaugeOptions } from "../src/charts/gauge";
import { bulletDriver, type BulletOptions } from "../src/charts/bullet";
import { funnelDriver, type FunnelOptions } from "../src/charts/funnel";
import { FakeDocument, FakeElement } from "./hierarchy/fake-dom";

const { gzip9Bytes } = sizeCaps;

// The shared fake lacks the few members the cartesian frame touches (same shim as vnext-cartesian.test.ts).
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

const env: RenderEnv = { width: 640, height: 300, locale: "en-US", theme: { values: {}, forcedColors: false } };
const sink = () => {
  const list: Diagnostic[] = [];
  return { list, report: (d: Diagnostic) => void list.push(d) };
};
function prepared<O, S, P>(driver: ChartDriver<O, S, P>, options: O, notes = sink()): S {
  const result = driver.prepare(options, notes);
  if (!result.ok) throw new Error(`Fixture rejected: ${JSON.stringify(notes.list)}`);
  return result.state;
}
function render<O, S, P>(driver: ChartDriver<O, S, P>, state: S): FakeElement {
  const svg = new Document().createElementNS("http://www.w3.org/2000/svg", "svg");
  driver.measureAndRender(state, env, svg as unknown as SVGSVGElement, 31);
  return svg;
}
const byClass = (svg: FakeElement, name: string) => svg.all((e) => (e.getAttribute("class") ?? "").split(" ").includes(name));
const csv = <O, S, P>(driver: ChartDriver<O, S, P>, s: S) => (driver as unknown as TableDriver<O, S, P>).table(s, 0, 1000, rawNumber).rows;

const reject = <O, S, P>(driver: ChartDriver<O, S, P>, options: O) => {
  const notes = sink();
  expect(driver.prepare(options, notes).ok).toBe(false);
  return notes.list;
};
const nums = (s: string | null) => (s ?? "").split(/[ ,]/).map(Number);
const close = (a: number, b: number) => expect(Math.abs(a - b)).toBeLessThan(1e-9);

describe("polar-core", () => {
  it("projects 0 rad to 12 o'clock and π/2 to 3 o'clock (clockwise)", () => {
    const [x0, y0] = polarPoint({ x: 10, y: 10 }, 5, 0);
    close(x0, 10);
    close(y0, 5);
    const [x1, y1] = polarPoint({ x: 10, y: 10 }, 5, Math.PI / 2);
    close(x1, 15);
    close(y1, 10);
  });
  it("normalizes any angle into [0, TURN) and round-trips through toPolar", () => {
    fc.assert(
      fc.property(fc.double({ min: -100, max: 100, noNaN: true }), fc.double({ min: 0.5, max: 50, noNaN: true }), (a, r) => {
        const n = normalizeAngle(a);
        expect(n).toBeGreaterThanOrEqual(0);
        expect(n).toBeLessThan(TURN);
        const c = { x: 0, y: 0 };
        const [x, y] = polarPoint(c, r, a);
        const [rr, back] = toPolar(c, x, y, 0);
        expect(Math.abs(rr - r)).toBeLessThan(1e-9);
        const d = Math.abs(back - n);
        expect(Math.min(d, TURN - d)).toBeLessThan(1e-9);
      }),
    );
  });
  it("angleWithin handles the 0/2π seam: a sweep crossing 12 o'clock contains both sides", () => {
    expect(angleWithin(0.01, TURN - 0.1, TURN + 0.1)).toBe(true);
    expect(angleWithin(TURN - 0.01, TURN - 0.1, TURN + 0.1)).toBe(true);
    expect(angleWithin(Math.PI, TURN - 0.1, TURN + 0.1)).toBe(false);
    expect(angleWithin(0, 0, 1)).toBe(true);
    expect(angleWithin(1, 0, 1)).toBe(false);
    expect(angleWithin(5, 0, TURN)).toBe(true);
  });
  it("encodes a full circle as two semicircles per ring, never one collapsed arc", () => {
    const d = sectorPath({ x: 50, y: 50 }, 10, 40, 0, TURN);
    expect(d.match(/A/g)).toHaveLength(4);
    expect(d.match(/M/g)).toHaveLength(2);
    // Each ring's first semicircle ends at the antipode of its start (12 → 6 o'clock), the second returns.
    const ends = [...d.matchAll(/A(\d+),\d+ 0 0 (\d) ([-\d.e]+),([-\d.e]+)/g)].map((m) => m.slice(1).map(Number));
    const expected = [[40, 1, 50, 90], [40, 1, 50, 10], [10, 0, 50, 60], [10, 0, 50, 40]];
    expect(ends).toHaveLength(4);
    ends.forEach((e, i) => e.forEach((v, k) => close(v, expected[i]![k]!)));
    const solid = sectorPath({ x: 50, y: 50 }, 0, 40, 0, TURN);
    expect(solid.match(/A/g)).toHaveLength(2);
    expect(sectorPath({ x: 0, y: 0 }, 0, 1, 0, Math.PI + 0.1)).toContain(" 0 1 1 ");
  });
});

describe("radar", () => {
  const options: RadarOptions = {
    label: "Skills",
    axes: [{ name: "Speed", max: 10 }, { name: "Power", max: 10 }, { name: "Range", max: 10 }, { name: "Armor", max: 10 }],
    series: [{ name: "A", values: [5, 10, 0, 2.5] }, { name: "B", values: [10, 5, NaN, 7.5] }],
  };
  it("rejects fewer than three axes with AX199", () => {
    expect(reject(radarDriver, { axes: ["a", "b"], series: [] }).map((d) => d.code)).toEqual(["AX199"]);
    expect(reject(radarDriver, { axes: [{ name: "a", min: 5, max: 5 }, "b", "c"], series: [] })[0]!.code).toBe("AX150");
  });
  it("scales each vertex by its own axis range and closes each polygon with one vertex per axis", () => {
    const notes = sink();
    const s = prepared(radarDriver, options, notes);
    expect(notes.list.map((d) => d.code)).toEqual(["AX103"]);
    const svg = render(radarDriver, s);
    // 640×300: centre (320,150), radius min(320,150)−28 = 122.
    const areas = byClass(svg, "axylo-area");
    expect(areas).toHaveLength(2);
    expect(nums(areas[0]!.getAttribute("points")).length).toBe(8);
    expect(areas[1]!.tagName).toBe("path");
    expect((areas[1]!.getAttribute("d") ?? "").match(/[ML]/g)?.length).toBe(3);
    expect(areas[0]!.getAttribute("stroke-dasharray")).not.toBe(areas[1]!.getAttribute("stroke-dasharray"));
    // Grid and spokes must carry a visible theme stroke; an unpainted SVG line renders nothing.
    for (const g of [...byClass(svg, "axylo-grid"), ...byClass(svg, "axylo-axis")])
      expect(g.getAttribute("stroke")).toBe("var(--axylo-grid, var(--axylo-default-grid, #ddd))");
    const pts = byClass(svg, "axylo-point");
    expect(pts).toHaveLength(7);
    const first = pts.find((p) => p.getAttribute("data-index") === "0")!;
    close(Number(first.getAttribute("cx")), 320);
    close(Number(first.getAttribute("cy")), 150 - 61);
    const power = pts.find((p) => p.getAttribute("data-index") === "1")!;
    close(Number(power.getAttribute("cx")), 320 + 122);
    const lookup = radarDriver.createLookup!(s);
    expect(lookup.hit(320, 89)).toEqual({ index: 0, distance: 0 });
    expect(lookup.hit(20, 20)).toBeNull();
  });
  it("is rotationally symmetric: equal values put every vertex at the same radius", () => {
    fc.assert(
      fc.property(fc.integer({ min: 3, max: 12 }), fc.double({ min: 0.1, max: 1, noNaN: true }), (n, v) => {
        const s = prepared(radarDriver, { axes: Array.from({ length: n }, (_, i) => ({ name: `a${i}`, max: 1 })), series: [{ values: new Float64Array(n).fill(v) }] });
        const svg = render(radarDriver, s);
        for (const p of byClass(svg, "axylo-point")) {
          const r = Math.hypot(Number(p.getAttribute("cx")) - 320, Number(p.getAttribute("cy")) - 150);
          expect(Math.abs(r - v * 122)).toBeLessThan(1e-6);
        }
      }),
      { numRuns: 30 },
    );
  });
  it("walks axes with Left/Right (wrapping) and series with Up/Down; table and CSV list every axis", () => {
    const s = prepared(radarDriver, options);
    expect(radarDriver.navigate(s, 3, "ArrowRight")).toBe(0);
    expect(radarDriver.navigate(s, 0, "ArrowLeft")).toBe(3);
    expect(radarDriver.navigate(s, 1, "ArrowDown")).toBe(5);
    expect(radarDriver.navigate(s, 5, "ArrowUp")).toBe(1);
    expect(radarDriver.readPoint(s, 6)!.text).toBe("B, Range: No data");
    expect(radarDriver.readPoint(s, 1)!.text).toBe("A, Power: 10");
    const t = radarDriver.table(s, 0, 10);
    expect(t.columns).toEqual(["Axis", "A", "B"]);
    expect(t.rows[2]).toEqual(["Range", "0", "No data"]);
    expect(csv(radarDriver, s)[3]).toEqual(["Armor", "2.5", "7.5"]);
    expect(radarDriver.summary(s)).toBe("Skills: 2 series across 4 axes (Speed, Power, Range, Armor). Series: A, B.");
  });
});

describe("polar bar and rose", () => {
  const base: PolarBarOptions = { categories: ["N", "E", "S", "W"], values: [16, 4, 1, 0], mode: "rose" };
  const sweep = (s: PolarBarState) => {
    let sum = 0;
    polarBarMarks(s, 100, (_i, _a, _b, from, to) => (sum += to - from));
    return sum;
  };
  it("closes the rose sweep exactly: the slot angles sum to one turn", () => {
    fc.assert(
      fc.property(fc.array(fc.double({ min: 0, max: 1e6, noNaN: true }), { minLength: 1, maxLength: 40 }), (values) => {
        const s = prepared(polarBarDriver, { categories: values.map((_, i) => `c${i}`), values, mode: "rose" });
        let last = 0;
        polarBarMarks(s, 100, (i, _a, _b, from, to) => {
          expect(from).toBe(last);
          last = to;
          void i;
        });
        expect(last).toBe(TURN);
        expect(Math.abs(sweep(s) - TURN)).toBeLessThan(1e-12);
      }),
    );
  });
  it("uses area-proportional radius by default and linear radius on request", () => {
    const radii = (o: PolarBarOptions) => {
      const out: number[] = [];
      polarBarMarks(prepared(polarBarDriver, o), 100, (_i, _a, outer) => out.push(outer));
      return out;
    };
    expect(radii(base)).toEqual([100, 50, 25, 0]);
    expect(radii({ ...base, scale: "radius" })).toEqual([100, 25, 6.25, 0]);
  });
  it("stacks series ring on ring, rejects negatives with AX120 and lists NaN as No data", () => {
    const s = prepared(polarBarDriver, { categories: ["a", "b"], series: [{ name: "x", values: [1, 2] }, { name: "y", values: [3, 2] }], mode: "stacked", scale: "radius" });
    const marks: number[][] = [];
    polarBarMarks(s, 100, (i, inner, outer) => marks.push([i, inner, outer]));
    expect(marks).toEqual([[0, 0, 25], [1, 25, 100], [2, 0, 50], [3, 50, 100]]);
    expect(reject(polarBarDriver, { categories: ["a"], values: [-1] })[0]!.code).toBe("AX120");
    const notes = sink();
    const n = prepared(polarBarDriver, { categories: ["a", "b"], values: [1, NaN] }, notes);
    expect(notes.list[0]!.code).toBe("AX103");
    expect(polarBarDriver.table(n, 0, 5).rows).toEqual([["a", "1"], ["b", "No data"]]);
    expect(csv(polarBarDriver, n)).toEqual([["a", "1"], ["b", ""]]);
  });
  it("hit-tests the drawn sectors across the 12 o'clock seam and skips zero-radius sectors", () => {
    const s = prepared(polarBarDriver, base);
    render(polarBarDriver, s);
    const lookup = polarBarDriver.createLookup!(s);
    // R = min(320,150) − 24 = 126; slot N spans [0, π/2).
    const at = (r: number, a: number) => lookup.hit(...polarPoint({ x: 320, y: 150 }, r, a));
    expect(at(60, 0.0001)).toEqual({ index: 0, distance: 0 });
    expect(at(60, TURN - 0.0001)).toBeNull(); // W is zero: no sector, no hit
    // E: sqrt(4/16)·126 = 63; S: sqrt(1/16)·126 = 31.5.
    expect(at(60, Math.PI / 2 + 0.1)).toEqual({ index: 1, distance: 0 });
    expect(at(66, Math.PI / 2 + 0.1)).toBeNull();
    expect(at(30, Math.PI + 0.1)).toEqual({ index: 2, distance: 0 });
    expect(lookup.hit(320, 150 - 126.5)).toEqual({ index: 0, distance: 0 });
    expect(lookup.hit(320, 150 - 128)).toBeNull();
  });
});

describe("gauge", () => {
  const options: GaugeOptions = { label: "CPU", value: 72, target: 80, unit: "%", zones: [{ from: 0, to: 60, label: "Normal" }, { from: 60, to: 90, label: "High" }, { from: 90, to: 100, label: "Critical" }] };
  it("rejects min ≥ max and an over-full sweep; clamps an out-of-range value with an AX150 warning", () => {
    expect(reject(gaugeDriver, { value: 1, min: 5, max: 5 })[0]!.code).toBe("AX150");
    expect(reject(gaugeDriver, { value: 1, startAngle: 0, endAngle: 7 })[0]!.code).toBe("AX150");
    expect(reject(gaugeDriver, { value: NaN })[0]!.code).toBe("AX103");
    const notes = sink();
    const s = prepared(gaugeDriver, { value: 150 }, notes);
    expect(notes.list.map((d) => [d.code, d.severity])).toEqual([["AX150", "warning"]]);
    expect(s.shown).toBe(100);
    expect(reject(gaugeDriver, { value: 150, strict: true })[0]!.code).toBe("AX150");
  });
  it("reads value with percent of range and zone, the target delta, and each zone", () => {
    const s = prepared(gaugeDriver, options);
    expect(gaugeDriver.readPoint(s, 0)!.text).toBe("Value: 72 % (72% of range), High");
    expect(gaugeDriver.readPoint(s, 1)!.text).toBe("Target: 80 % (value −8 %)");
    expect(gaugeDriver.readPoint(s, 4)!.text).toBe("Critical: 90 % to 100 %");
    expect(gaugeDriver.navigate(s, 4, "ArrowRight")).toBe(4);
    expect(gaugeDriver.summary(s)).toBe("CPU: Value: 72 % (72% of range), High, range 0 % to 100 %. Target: 80 % (value −8 %).");
    const t = gaugeDriver.table(s, 0, 10);
    expect(t.columns).toEqual(["Metric", "Value"]);
    expect(csv(gaugeDriver, s)).toEqual([["Value", "72"], ["Minimum", "0"], ["Maximum", "100"], ["Target", "80"], ["Normal", "0 to 60"], ["High", "60 to 90"], ["Critical", "90 to 100"]]);
  });
  it("draws the needle at the value angle and a target tick; hit-tests track, target and zones", () => {
    const s = prepared(gaugeDriver, { value: 50, target: 75, zones: [{ from: 0, to: 50 }] });
    const svg = render(gaugeDriver, s);
    // Default sweep −135°…+135°: 50 of 0–100 is straight up.
    const needles = byClass(svg, "axylo-needle");
    expect(needles).toHaveLength(1);
    expect(needles[0]!.tagName).toBe("polygon");
    expect(needles[0]!.getAttribute("data-index")).toBe("0");
    // 640×300, 270° sweep: the ends sit 0.707R below the hub, under the readout's reserve −cos(2.42) ≈ 0.7508R,
    // so the inked height is (1 + 0.7508)R = 300 − 2·14 → R ≈ 155.36 (the full-circle fit gave 136); width allows 306.
    // The dial is centred on that height, which drops the hub (1 − 0.7508)R/2 below the box centre.
    const deep = -Math.cos(2.42),
      R = 272 / (1 + deep),
      cy = 150 + ((1 - deep) * R) / 2;
    // Thickness min(18, 0.14R) = 18; the tip sits at the inner edge − 6 = R − 24.
    const [tip, shoulder, tail, other] = needles[0]!.getAttribute("points")!.split(" ").map((p) => p.split(",").map(Number));
    close(tip![0]!, 320);
    close(tip![1]!, cy - (R - 24));
    // Shoulders sit ±max(2.5, 0.032R) across the centre; the counterweight tail is 0.12R behind it.
    close(shoulder![0]!, 320 + R * 0.032);
    close(other![0]!, 320 - R * 0.032);
    close(shoulder![1]!, cy);
    close(tail![1]!, cy + R * 0.12);
    const hub = byClass(svg, "axylo-gauge-hub");
    expect(hub).toHaveLength(1);
    expect(hub[0]!.getAttribute("cx")).toBe("320");
    close(Number(hub[0]!.getAttribute("cy")), cy);
    close(Number(hub[0]!.getAttribute("r")), R * 0.055);
    // The hub is drawn after the needle so the pivot covers its base.
    const order = svg.all(() => true);
    expect(order.indexOf(hub[0]!)).toBeGreaterThan(order.indexOf(needles[0]!));
    expect(byClass(svg, "axylo-target")).toHaveLength(1);
    expect(byClass(svg, "axylo-arc")).toHaveLength(1);
    const g = s.geometry!;
    const lookup = gaugeDriver.createLookup!(s);
    const mid = g.radius - g.thickness / 2;
    const at = (r: number, a: number) => lookup.hit(...polarPoint(g, r, a));
    expect(at(mid, -Math.PI / 2)).toEqual({ index: 0, distance: 0 });
    // 75 of 0–100 over 270° from −135°: −135° + 202.5° = 67.5° = 0.375π.
    expect(at(mid, 0.375 * Math.PI)).toMatchObject({ index: 1 });
    expect(at(mid, Math.PI / 2)).toBeNull();
    expect(at(g.radius + 3, -Math.PI / 2)).toEqual({ index: 2, distance: 0 });
    expect(at(mid, Math.PI)).toBeNull(); // the gap at the bottom is outside the sweep
    expect(at(g.radius - g.thickness - 20, 0)).toMatchObject({ index: 0 }); // along the needle, value 50 points up
    // The counterweight projects 0.12R ≈ 18.6 px below the hub, beyond the forward segment's hit tolerance.
    const tailHit = lookup.hit(320, cy + R * 0.12);
    expect(tailHit?.index).toBe(0);
    expect(tailHit?.distance).toBeCloseTo(0);
  });
  it("batches ticks into one minor and one major path and labels the scale from min to max", () => {
    const svg = render(gaugeDriver, prepared(gaugeDriver, { value: 50 }));
    // Radius 136 ≥ 110: five major intervals over 270°, so six major ticks and 5 × 4 minor ticks.
    const minor = byClass(svg, "axylo-gauge-ticks-minor"), major = byClass(svg, "axylo-gauge-ticks-major");
    expect([minor.length, major.length]).toEqual([1, 1]);
    expect(major[0]!.getAttribute("d")!.match(/M/g)).toHaveLength(6);
    expect(minor[0]!.getAttribute("d")!.match(/M/g)).toHaveLength(20);
    expect(byClass(svg, "axylo-tick").map((t) => t.textContent)).toEqual(["0", "20", "40", "60", "80", "100"]);
    expect(byClass(svg, "axylo-value").map((t) => t.textContent)).toEqual(["50"]);
  });
  it("omits a colliding endpoint number on a 30° sweep at 120 × 120", () => {
    const s = prepared(gaugeDriver, {
      value: 50,
      startAngle: -Math.PI / 12,
      endAngle: Math.PI / 12,
    });
    const svg = new Document().createElementNS("http://www.w3.org/2000/svg", "svg");
    gaugeDriver.measureAndRender(
      s,
      { ...env, width: 120, height: 120 },
      svg as unknown as SVGSVGElement,
      31,
    );
    // Label radius 21.56 px gives an endpoint chord of about 11.16 px.
    expect(byClass(svg, "axylo-tick").map((t) => t.textContent)).toEqual(["0"]);
    expect(byClass(svg, "axylo-gauge-ticks-major")[0]!.getAttribute("d")!.match(/M/g)).toHaveLength(
      3,
    );
  });
  it("splits the readout into value and muted unit when there is room, and hides ticks on a small gauge", () => {
    const s = prepared(gaugeDriver, { value: 72, unit: "%", label: "CPU" });
    const texts = (svg: ReturnType<typeof render>) => svg.all((e) => e.tagName === "text").map((t) => t.textContent);
    const big = render(gaugeDriver, s);
    expect(byClass(big, "axylo-value").map((t) => t.textContent)).toEqual(["72"]);
    expect(texts(big).at(-1)).toBe("%");
    expect(gaugeDriver.readPoint(s, 0)!.text).toBe("Value: 72 % (72% of range)");
    const small = new Document().createElementNS("http://www.w3.org/2000/svg", "svg");
    // 100×100: radius 50 − 14 = 36 < 75 and inner 31 < 38, so one line of readout and no scale.
    gaugeDriver.measureAndRender(s, { ...env, width: 100, height: 100 }, small as unknown as SVGSVGElement, 31);
    expect(texts(small)).toEqual(["72 %"]);
    expect(byClass(small, "axylo-gauge-ticks-major")).toHaveLength(0);
    expect(byClass(small, "axylo-needle")).toHaveLength(1);
  });
  it("for any size from 120 to 1200 px, scale labels keep 22 px apart and only endpoints enter the readout zone", () => {
    fc.assert(
      fc.property(fc.integer({ min: 120, max: 1200 }), fc.integer({ min: 120, max: 1200 }), fc.integer({ min: 0, max: 100 }), (width, height, value) => {
        const s = prepared(gaugeDriver, { value });
        const svg = new Document().createElementNS("http://www.w3.org/2000/svg", "svg");
        gaugeDriver.measureAndRender(s, { ...env, width, height }, svg as unknown as SVGSVGElement, 31);
        const r = Math.max(16, Math.min(width, height) / 2 - 14), cx = width / 2, cy = height / 2;
        const labels = byClass(svg, "axylo-tick").map((t) => [Number(t.getAttribute("x")), Number(t.getAttribute("y"))] as const);
        if (r - Math.min(18, Math.max(5, r * 0.14)) < 38) return labels.length === 0;
        for (let i = 0; i < labels.length; i++) {
          for (let j = 0; j < i; j++) if (Math.hypot(labels[i]![0] - labels[j]![0], labels[i]![1] - labels[j]![1]) < 22) return false;
          const [x, y] = labels[i]!;
          if (i > 0 && i < labels.length - 1 && y > cy + r * 0.25 && Math.abs(x - cx) < r * 0.45) return false;
        }
        return labels.length >= 2 && byClass(svg, "axylo-gauge-ticks-major").length === 1 && byClass(svg, "axylo-gauge-ticks-minor").length === 1;
      }),
    );
  });
  it("supports a full-turn sweep (two semicircles) and a semicircle", () => {
    const full = prepared(gaugeDriver, { value: 100, startAngle: 0, endAngle: TURN });
    const d = byClass(render(gaugeDriver, full), "axylo-arc")[0]!.getAttribute("d")!;
    expect(d.match(/A/g)).toHaveLength(2);
    const half = prepared(gaugeDriver, { value: 100, startAngle: -Math.PI / 2, endAngle: Math.PI / 2 });
    const hd = byClass(render(gaugeDriver, half), "axylo-arc")[0]!.getAttribute("d")!;
    expect(hd.match(/A/g)).toHaveLength(1);
    expect(hd).toContain(" 0 0 1 ");
  });
});

describe("bullet", () => {
  const items: BulletOptions = {
    items: [
      { label: "Revenue", value: 270, target: 250, ranges: [150, 225, 300], unit: "k" },
      { label: "Profit", value: 22, target: 26, ranges: [30, 20, 25], max: 30 },
    ],
  };
  it("accepts the single-item shorthand and orders ranges ascending with an AX150 warning", () => {
    const one = prepared(bulletDriver, { value: 5, target: 7, label: "Score" });
    expect(bulletDriver.readPoint(one, 0)!.text).toBe("Score: 5, target 7 of 7");
    const notes = sink();
    const s = prepared(bulletDriver, items, notes);
    expect(notes.list.map((d) => [d.code, d.index])).toEqual([["AX150", 1]]);
    expect([...s.items[1]!.ranges]).toEqual([20, 25, 30]);
    expect(reject(bulletDriver, { value: -1 })[0]!.code).toBe("AX120");
    expect(reject(bulletDriver, { value: 0 })[0]!.code).toBe("AX150");
  });
  it("places the bar and a perpendicular target line on the item scale, horizontally and vertically", () => {
    const s = prepared(bulletDriver, items);
    const svg = render(bulletDriver, s);
    // Horizontal track: dynamic gutter clamp(7*7+16, 64, 120) = 65, width 640 − 65 − 12 = 563; Revenue max = 300.
    const bar = byClass(svg, "axylo-bar")[0]!;
    close(Number(bar.getAttribute("width")), (270 / 300) * 563);
    const target = byClass(svg, "axylo-target")[0]!;
    close(Number(target.getAttribute("x1")), 65 + (250 / 300) * 563);
    expect(target.getAttribute("x1")).toBe(target.getAttribute("x2"));
    expect(byClass(svg, "axylo-range")).toHaveLength(6);
    const v = prepared(bulletDriver, { ...items, orientation: "vertical" });
    const vsvg = render(bulletDriver, v);
    const vt = byClass(vsvg, "axylo-target")[1]!;
    expect(vt.getAttribute("y1")).toBe(vt.getAttribute("y2"));
    // Vertical track: y 8, height 300 − 32 = 268; Profit target 26 of 30.
    close(Number(vt.getAttribute("y1")), 8 + 268 - (26 / 30) * 268);
    const lookup = bulletDriver.createLookup!(s);
    expect(lookup.hit(150, 75)).toEqual({ index: 0, distance: 0 });
    expect(lookup.hit(50, 75)).toBeNull();
  });
  it("fits a horizontal bullet with a long label in 128 px", () => {
    const s = prepared(bulletDriver, {
      label: "A very long metric label",
      value: 5,
      target: 10,
      max: 10,
    });
    const svg = new Document().createElementNS("http://www.w3.org/2000/svg", "svg");
    bulletDriver.measureAndRender(
      s,
      { ...env, width: 128, height: 72 },
      svg as unknown as SVGSVGElement,
      31,
    );
    // floor(128 × .45) = 57 px of gutter. With a 12 px right inset there are 59 px left for the plot.
    expect(bulletDriver.geometry!(s)?.plot.width).toBe(59);
    const bar = byClass(svg, "axylo-bar")[0]!;
    expect(bar.getAttribute("x")).toBe("57");
    expect(bar.getAttribute("width")).toBe("29.5");
    expect(byClass(svg, "axylo-axis-label")[0]!.textContent).toContain("…");
  });
  it("tables Metric, Value, Target, Max with raw CSV", () => {
    const s = prepared(bulletDriver, items);
    expect(bulletDriver.table(s, 0, 5).columns).toEqual(["Metric", "Value", "Target", "Max"]);
    expect(bulletDriver.table(s, 0, 5).rows[0]).toEqual(["Revenue", "270 k", "250 k", "300 k"]);
    expect(csv(bulletDriver, s)).toEqual([["Revenue", "270", "250", "300"], ["Profit", "22", "26", "30"]]);
  });
});

describe("funnel and pyramid", () => {
  const options: FunnelOptions = {
    label: "Signup",
    stages: [
      { name: "Visit", value: 1000 },
      { name: "Cart", value: 500 },
      { name: "Buy", value: 250 },
    ],
  };
  it("centers the plot and label column and tapers the final stage", () => {
    const s = prepared(funnelDriver, options);
    const svg = render(funnelDriver, s);
    // The 20-character label gets 20 · 6.8 + 16 = 152 px. The height caps the plot at 450 px.
    // The 618 px group gets 11 px of margin on each side in the 640 px viewBox.
    const polys = byClass(svg, "axylo-slice").map((p) => nums(p.getAttribute("points")));
    expect(svg.getAttribute("viewBox")).toBe("0 0 640 300");
    expect(s.plot).toEqual({ left: 11, top: 8, width: 450, height: 284 });
    expect(polys[0]).toEqual([11, 8, 461, 8, 348.5, 8 + 284 / 3, 123.5, 8 + 284 / 3]);
    const labelX = Number(byClass(svg, "axylo-slice-label")[0]!.getAttribute("x"));
    expect(labelX).toBe(479);
    expect(labelX + 152 - 2).toBe(640 - polys[0]![0]!);
    const last = polys[2]!;
    expect(last[2]! - last[0]!).toBe(112.5);
    expect(last[4]! - last[6]!).toBeCloseTo(61.875);
    expect(last[4]! - last[6]!).toBeLessThan(last[2]! - last[0]!);
    const lookup = funnelDriver.createLookup!(s);
    expect(lookup.hit(236, 20)).toEqual({ index: 0, distance: 0 });
    expect(lookup.hit(461, 8 + 284 / 3 - 1)).toBeNull();
  });
  it("connects each visible stage to its side label with matching paint", () => {
    const stages = options.stages!.map((stage, i) => ({
      ...stage,
      color: ["#123", "#456", "#789"][i]!,
    }));
    const svg = render(funnelDriver, prepared(funnelDriver, { stages }));
    const leaders = byClass(svg, "axylo-funnel-leader");
    const polys = byClass(svg, "axylo-slice");
    const anchors = svg.all((e) => e.tagName === "circle");
    expect(leaders).toHaveLength(3);
    expect(anchors).toHaveLength(3);
    polys.forEach((stage, i) => {
      expect(stage.getAttribute("data-series")).toBe(String(i));
      expect(stage.getAttribute("data-index")).toBe(String(i));
      expect(stage.getAttribute("stroke")).toContain("--axylo-background");
      expect(stage.getAttribute("stroke-width")).toBe("1.5");
      expect(stage.getAttribute("stroke-linejoin")).toBe("round");
      const leader = leaders[i]!,
        anchor = anchors[i]!;
      const [, top, topRight, , bottomRight, bottom] = nums(stage.getAttribute("points"));
      close(Number(leader.getAttribute("x1")), (topRight! + bottomRight!) / 2 + 2);
      close(Number(leader.getAttribute("y1")), (top! + bottom!) / 2);
      expect(leader.getAttribute("y1")).toBe(leader.getAttribute("y2"));
      expect(leader.getAttribute("x2")).toBe("474");
      expect(leader.getAttribute("stroke")).toBe(stages[i]!.color);
      expect(leader.getAttribute("stroke-opacity")).toBe("0.7");
      expect(leader.getAttribute("stroke-width")).toBe("1.25");
      expect(anchor.getAttribute("cx")).toBe(leader.getAttribute("x1"));
      expect(anchor.getAttribute("cy")).toBe(leader.getAttribute("y1"));
      expect(anchor.getAttribute("fill")).toBe(stages[i]!.color);
      expect(anchor.getAttribute("r")).toBe("2");
    });
  });
  it("draws concise labels and retains full share and conversion in the readout and summary", () => {
    const s = prepared(funnelDriver, options);
    expect(byClass(render(funnelDriver, s), "axylo-slice-label").map((e) => e.textContent)).toEqual(
      ["Visit · 1,000 (100%)", "Cart · 500 (50%)", "Buy · 250 (25%)"],
    );
    expect(funnelDriver.readPoint(s, 2)!.text).toBe("Buy: 250 (25% of top, 50% from previous)");
    expect(funnelDriver.summary(s)).toBe(
      "Signup: 3 stages. Visit to Buy: overall conversion 25%. Visit: 1,000 (100% of top). Cart: 500 (50% of top, 50% from previous). Buy: 250 (25% of top, 50% from previous).",
    );
    expect(funnelDriver.table(s, 0, 5).columns).toEqual([
      "Stage",
      "Value",
      "Share %",
      "Conversion %",
    ]);
    expect(csv(funnelDriver, s)[1]).toEqual(["Cart", "500", "50", "50"]);
  });
  it("drops the percentage before shortening the name when the side column is narrow", () => {
    const s = prepared(funnelDriver, {
      categories: ["Sample", "An unusually long stage name"],
      values: [100, 50],
    });
    const svg = new Document().createElementNS("http://www.w3.org/2000/svg", "svg");
    funnelDriver.measureAndRender(s, { ...env, width: 250 }, svg as unknown as SVGSVGElement, 31);
    // The 90 px column has 84 usable pixels after the right margin, enough for 12 characters.
    expect(byClass(svg, "axylo-slice-label").map((e) => e.textContent)).toEqual([
      "Sample · 100",
      "An unusuall…",
    ]);
  });
  it("centers inside labels on stages that fit and omits labels in none mode", () => {
    const stages = [
      { name: "Visit", value: 100, color: "#111" },
      { name: "Cart", value: 40, color: "#eee" },
      { name: "Buy", value: 3 },
    ];
    for (const labelMode of ["inside", "none"] as const) {
      const s = prepared(funnelDriver, { stages, labelMode });
      const svg = render(funnelDriver, s);
      expect(s.plot).toEqual({ left: 95, top: 8, width: 450, height: 284 });
      expect(byClass(svg, "axylo-funnel-leader")).toHaveLength(0);
      expect(svg.all((e) => e.tagName === "circle")).toHaveLength(0);
      const labels = byClass(svg, "axylo-slice-label");
      if (labelMode === "none") expect(labels).toHaveLength(0);
      else {
        expect(labels.map((label) => label.textContent)).toEqual(["Visit · 100 (100%)"]);
        expect(labels[0]!.getAttribute("x")).toBe("320");
        expect(labels[0]!.getAttribute("text-anchor")).toBe("middle");
        expect(labels[0]!.getAttribute("fill")).toBe("#ffffff");
      }
    }
  });
  it("uses dark fallback ink on a light inside stage", () => {
    const s = prepared(funnelDriver, {
      stages: [{ name: "Light", value: 100, color: "#eee" }],
      labelMode: "inside",
    });
    expect(byClass(render(funnelDriver, s), "axylo-slice-label")[0]!.getAttribute("fill")).toBe(
      "#111827",
    );
  });
  it("honors explicit neck widths, including a point and a full base", () => {
    const baseWidth = (neckWidth: number) => {
      const s = prepared(funnelDriver, { ...options, neckWidth, labelMode: "none" });
      const last = nums(
        byClass(render(funnelDriver, s), "axylo-slice").at(-1)!.getAttribute("points"),
      );
      return last[4]! - last[6]!;
    };
    expect(baseWidth(0)).toBe(0);
    expect(baseWidth(0.4)).toBe(180);
    expect(baseWidth(1)).toBe(450);
  });
  it("uses the 8% width floor without widening an already narrow final stage", () => {
    fc.assert(
      fc.property(fc.integer({ min: 1, max: 14 }), (value) => {
        const s = prepared(funnelDriver, {
          categories: ["Top", "Last"],
          values: [100, value],
          labelMode: "none",
        });
        const last = nums(
          byClass(render(funnelDriver, s), "axylo-slice")[1]!.getAttribute("points"),
        );
        expect(last[4]! - last[6]!).toBeCloseTo(Math.min(value * 4.5, 36));
      }),
    );
  });
  it("handles zero stages: no conversion after zero and no hit on a zero-width stage", () => {
    const s = prepared(funnelDriver, { categories: ["a", "b", "c"], values: [10, 0, 0] });
    expect(funnelDriver.readPoint(s, 2)!.point.conversion).toBeNull();
    expect(csv(funnelDriver, s)[2]).toEqual(["c", "0", "0", ""]);
    render(funnelDriver, s);
    expect(funnelDriver.createLookup!(s).hit(s.plot!.left + s.plot!.width / 2, 280)).toBeNull();
    expect(reject(funnelDriver, { stages: [{ name: "x", value: -1 }] })[0]!.code).toBe("AX120");
  });
  it("keeps stage order unless asked; pyramid bands are proportional in height under one triangle", () => {
    const shuffled = {
      stages: [
        { name: "a", value: 1 },
        { name: "b", value: 3 },
      ],
    };
    expect(prepared(funnelDriver, shuffled).stages.map((x) => x.name)).toEqual(["a", "b"]);
    expect(
      prepared(funnelDriver, { ...shuffled, sort: "descending" }).stages.map((x) => x.name),
    ).toEqual(["b", "a"]);
    const p = prepared(funnelDriver, {
      ...shuffled,
      mode: "pyramid",
      neckWidth: 0,
      labelMode: "none",
    });
    const polys = byClass(render(funnelDriver, p), "axylo-slice").map((e) =>
      nums(e.getAttribute("points")),
    );
    expect(polys[0]).toEqual([320, 8, 320, 8, 376.25, 79, 263.75, 79]);
    expect(polys[1]!.slice(4)).toEqual([545, 292, 95, 292]);
  });
});

describe("E1-B source bundles", () => {
  const bundle = (src: string, prod: boolean) =>
    build({
      stdin: { contents: src, resolveDir: process.cwd() },
      bundle: true,
      write: false,
      format: "esm",
      minify: prod,
      treeShaking: true,
      ignoreAnnotations: true,
      metafile: true,
      define: { __DEV__: String(!prod), __BENCH__: "false" },
      logLevel: "silent",
    });
  for (const name of ["charts/radar", "charts/polar-bar", "charts/gauge", "charts/bullet", "charts/funnel", "polar", "funnel"] as const)
    it(`${name}: bare import 0 B in both flavours, within its gzip-9 cap, no diagnostic prose in production`, async () => {
      const entry = resolve(`packages/axylo/src/${name}.ts`);
      for (const prod of [true, false]) expect((await bundle(`import '${entry}';`, prod)).outputFiles[0]!.contents.byteLength).toBe(0);
      const used = await bundle(`export * from '${entry}';`, true);
      const bytes = gzipSync(used.outputFiles[0]!.contents, { level: 9 }).byteLength;
      console.log(`${name} source production ${bytes} B gz9`);
      expect(bytes).toBeLessThanOrEqual(gzip9Bytes[`axylo/${name}`]);
      expect(used.outputFiles[0]!.text).not.toMatch(/needs at least three axes|cannot be negative|outside the range|ascending order|must be finite/);
    });
  it("charts/line reaches none of the E1-B modules and stays within the gzip-9 cap", async () => {
    const used = await bundle(`export * from '${resolve("packages/axylo/src/charts/line.ts")}';`, true);
    expect(Object.keys(used.metafile.inputs).filter((f) => /radar|polar|gauge|bullet|funnel/.test(f))).toEqual([]);
    expect(gzipSync(used.outputFiles[0]!.contents, { level: 9 }).byteLength).toBeLessThanOrEqual(gzip9Bytes["axylo/charts/line"]);
  });
});

describe("E1-B repair: exact full turns with offset starts", () => {
  it("encodes any full turn as two semicircles, whatever the start offset", () => {
    fc.assert(
      fc.property(fc.double({ min: -10, max: 10, noNaN: true }), (start) => {
        const to = start + TURN;
        // Floating sums like start + TURN - start can land a hair below TURN; the arc must not collapse.
        const d = arcPath({ x: 50, y: 50 }, 40, start, to);
        expect(d.split("A").length - 1).toBe(2);
      }),
    );
  });
});

describe("E1-B repair: bullet item labels", () => {
  it("requires a label per item in the multi-item form while the shorthand stays optional", () => {
    // @ts-expect-error each row of a multi-item bullet must be named so the table and readout can tell rows apart
    const unnamed: BulletOptions = { items: [{ value: 1 }] };
    const shorthand: BulletOptions = { value: 1 };
    expect("items" in unnamed && "value" in shorthand).toBe(true);
  });
});

describe("E1-B final review regressions: bullet, gauge, funnel, polar-bar", () => {
  it("bullet hits only the painted middle-third bar when no ranges exist, emits scale ticks, and reports nonfinite ranges", () => {
    const notes = sink();
    const s = prepared(bulletDriver, { value: 25, max: 100, ranges: [NaN] }, notes);
    expect(notes.list.some((d) => d.code === "AX103" && d.field === "ranges")).toBe(true);
    const svg = render(bulletDriver, s);
    expect(byClass(svg, "axylo-tick").length).toBe(5);
    const g = s.geometry!;
    const [gx, gy, w, h] = [g[0]!, g[1]!, g[2]!, g[3]!];
    const lookup = bulletDriver.createLookup!(s);
    // Inside middle-third bar: hit; in blank top strip above bar (no ranges): miss; past bar end: miss.
    expect(lookup.hit(gx + w * 0.1, gy + h / 2)?.index).toBe(0);
    expect(lookup.hit(gx + w * 0.1, gy + 1)).toBeNull();
    expect(lookup.hit(gx + w * 0.8, gy + h / 2)).toBeNull();
  });

  it("gauge accepts offset full-turn sweep with floating roundoff (1.72 + 2π)", () => {
    const s = prepared(gaugeDriver, { value: 50, startAngle: 1.72, endAngle: 1.72 + TURN });
    const svg = render(gaugeDriver, s);
    expect(byClass(svg, "axylo-track").length).toBe(1);
    expect(byClass(svg, "axylo-needle").length).toBe(1);
  });

  it("funnel guards tiny plots and does not give a zero-valued final stage area via neckWidth", () => {
    const s = prepared(funnelDriver, { stages: [{ name: "Top", value: 100 }, { name: "Zero", value: 0 }], neckWidth: 0.4 });
    const tinySvg = new Document().createElementNS("http://www.w3.org/2000/svg", "svg");
    funnelDriver.measureAndRender(s, { ...env, width: 200, height: 10 }, tinySvg as unknown as SVGSVGElement, 31);
    expect(byClass(tinySvg, "axylo-slice")).toHaveLength(0);
    const svg = render(funnelDriver, s);
    expect(byClass(svg, "axylo-slice")).toHaveLength(1);
    expect(funnelDriver.table(s, 0, 10).rows).toHaveLength(2);
  });

  it("polarBar rejects mismatched series lengths with AX100 and handles empty series without NaN labels", () => {
    expect(reject(polarBarDriver, { categories: ["A", "B", "C"], values: [1, 2] })[0]?.code).toBe("AX100");
    const s = prepared(polarBarDriver, { categories: ["A", "B"], series: [], mode: "radial" });
    const svg = render(polarBarDriver, s);
    expect(svg.all((e) => e.getAttribute("y") === "NaN")).toEqual([]);
  });
});
