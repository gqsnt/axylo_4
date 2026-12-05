import fc from "fast-check";
import { describe, expect, it, vi } from "vitest";
import { chord, chordDriver, chordLookup, prepareChord, type ChordLink } from "../src/charts/chord";
import { polarPoint, TURN } from "../src/charts/polar-core";
import { prepareSankey, sankeyDriver, sankeyLayout } from "../src/charts/sankey";
import type { Diagnostic } from "../src/shell/contracts";
import { internalsOf, lookupOf } from "../src/shell/runtime";
import { FakeDocument, FakeElement } from "./hierarchy/fake-dom";

const env = {
  width: 640,
  height: 300,
  locale: "en-US",
  theme: { values: {}, forcedColors: false },
};
const quiet = { report() {} };
const notes = () => {
  const list: Diagnostic[] = [];
  return { list, report: (d: Diagnostic) => void list.push(d) };
};
const names = (n: number) => Array.from({ length: n }, (_, i) => String(i));
const svgOf = (doc = new FakeDocument()) =>
  doc.createElementNS("http://www.w3.org/2000/svg", "svg");
const asSvg = (el: FakeElement) => el as unknown as SVGSVGElement;
const ribbons = (svg: FakeElement) =>
  svg.all(
    (el) => el.tagName === "path" && el.getAttribute("class")?.includes("axylo-ribbon") === true,
  );

class MountElement extends FakeElement {
  override get id() {
    return super.id;
  }
  override set id(id: string) {
    this.setAttribute("id", id);
  }
}
class MountDocument extends FakeDocument {
  override createElement(tag: string) {
    return new MountElement(this, tag);
  }
}

function countReads<T extends Float64Array | Int32Array>(array: T, count: () => void) {
  return new Proxy(array, {
    get(target, key) {
      if (typeof key === "string" && /^\d+$/.test(key)) count();
      return Reflect.get(target, key, target);
    },
  });
}

describe("chord at scale", () => {
  it("mounts a 10,000-group cycle with linear allocations and logarithmic angular lookup", async () => {
    const n = 10_000,
      nodes = names(n);
    const links = nodes.map((_, i) => ({ source: i, target: (i + 1) % n, value: 1 }));
    // Reject a quadratic allocation before it can exhaust the test worker.
    for (const name of ["Float64Array", "Int32Array", "Uint32Array"] as const) {
      vi.stubGlobal(
        name,
        new Proxy(globalThis[name], {
          construct(target, args) {
            if (typeof args[0] === "number" && args[0] > n * 8)
              throw new Error(`${name} requested ${args[0]} entries for ${n} links`);
            return Reflect.construct(target, args);
          },
        }),
      );
    }
    const host = new MountDocument().createElement("div");
    let chart: ReturnType<typeof chord> | undefined;
    try {
      chart = chord(host as unknown as HTMLElement, { nodes, links }, { size: env });
      await chart.ready;
      const mounted = internalsOf(chart)!;
      const state = mounted.state() as NonNullable<ReturnType<typeof prepareChord>>;
      expect(state.total).toBe(n);
      expect(ribbons(host)).toHaveLength(2000);
      expect(
        host.all((el) => el.getAttribute("class")?.includes("axylo-arc") === true),
      ).toHaveLength(n);
      const labels = host.all((el) => el.tagName === "text");
      expect(labels.length).toBeGreaterThan(0);
      expect(labels.length).toBeLessThanOrEqual(2 * (1 + Math.floor(env.height / 12)));
      expect(chart.diagnostics()).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ code: "AX132", severity: "hint", count: n - 2000 }),
          expect.objectContaining({ code: "AX143", severity: "hint", count: n - labels.length }),
        ]),
      );
      expect(mounted.table(n - 1, 1).rows).toEqual([[String(n - 2), String(n - 1), "1", "0"]]);

      const centre = { x: 320, y: 150 },
        step = TURN / n,
        start = (n - 1) * step;
      // The final group has equal spans to neighbours 0 and n-2, followed by half a step of padding.
      const lastEndpoint = start + (step * 3) / 8;
      expect(lookupOf(mounted.host)!.hit(...polarPoint(centre, 50, lastEndpoint))?.index).toBe(
        2 * n - 1,
      );
      let groups = 0,
        ends = 0;
      const lookup = chordLookup({
        ...state,
        groupAngle: countReads(state.groupAngle, () => groups++),
        chordAngle: countReads(state.chordAngle, () => ends++),
      });
      for (const [radius, angle, index] of [
        [104, lastEndpoint, n - 1],
        [50, start + step / 8, n + 1],
        [50, lastEndpoint, 2 * n - 1],
        [50, start + (3 * step) / 4, undefined],
      ] as const) {
        groups = ends = 0;
        expect(lookup.hit(...polarPoint(centre, radius, angle))?.index).toBe(index);
        expect(groups).toBeLessThanOrEqual(Math.ceil(Math.log2(n)) + 2);
        expect(ends).toBeLessThanOrEqual(4);
      }
    } finally {
      chart?.destroy();
      vi.unstubAllGlobals();
    }
  });

  it("agrees with row-major matrix totals, directed values, pair ranks and angular partitions", () => {
    fc.assert(
      fc.property(
        fc.array(
          fc.record({
            source: fc.integer({ min: 0, max: 6 }),
            target: fc.integer({ min: 0, max: 6 }),
            value: fc.constantFrom(0, 0.1, 0.2, 1, 3, 1e-20, 1e20),
          }),
          { maxLength: 80 },
        ),
        (extra) => {
          const labels = names(8);
          const links = [
            { source: 4, target: 4, value: 1 },
            { source: 5, target: 1, value: 2 },
            { source: 1, target: 5, value: 0.1 },
            { source: 1, target: 5, value: 0.2 },
            ...extra,
          ];
          const rows = labels.map(() => labels.map(() => 0));
          for (const { source, target, value } of links) rows[source]![target]! += value;
          const table = [],
            incoming = labels.map(() => 0),
            outgoing = labels.map(() => 0);
          let total = 0;
          for (let i = 0; i < labels.length; i++)
            for (let j = 0; j < labels.length; j++) {
              const value = rows[i]![j]!,
                reverse = i === j ? 0 : rows[j]![i]!;
              incoming[j]! += value;
              outgoing[i]! += value;
              total += value;
              if (i <= j && (value || reverse))
                table.push([labels[i], labels[j], String(value), String(reverse)]);
            }
          const matrix = prepareChord({ labels, matrix: rows }, quiet)!;
          const sparse = prepareChord({ nodes: labels, links }, quiet)!;
          for (const s of [sparse, matrix]) {
            expect(s.total).toBe(total);
            expect([...s.inTotal]).toEqual(incoming);
            expect([...s.outTotal]).toEqual(outgoing);
            expect(chordDriver.table(s, 0, 100, String).rows).toEqual(table);
          }
          expect(sparse.groupAngle).toEqual(matrix.groupAngle);
          expect(sparse.chordAngle).toEqual(matrix.chordAngle);
        },
      ),
    );
  });

  it("retains error codes and source indexes for invalid links and overflowing flows", () => {
    const link = (value: number, target = 1): ChordLink => ({ source: 0, target, value });
    for (const [links, code, field, index] of [
      [[link(1), link(NaN)], "AX103", "links", 1],
      [[link(-1)], "AX120", "links", 0],
      [[link(0, 2)], "AX199", "links", 0],
      [[link(0)], "AX120", "matrix", -1],
      [[link(1e308), link(1e308)], "AX103", "matrix", -1],
      [[link(1e308), link(1e308, 0)], "AX103", "matrix", -1],
    ] as const) {
      const sink = notes();
      expect(prepareChord({ nodes: ["a", "b"], links }, sink)).toBeNull();
      expect(sink.list).toEqual([
        expect.objectContaining({ severity: "error", code, field, index }),
      ]);
    }
    const self = prepareChord({ nodes: ["a"], links: [link(1e308, 0)], padAngle: 0 }, quiet)!;
    expect([...self.chordAngle]).toEqual([0, Math.PI, Math.PI, TURN]);
  });

  it("hits a nearly full ring across the seam while leaving ribbon padding empty", () => {
    const s = prepareChord(
      {
        labels: ["A", "B"],
        matrix: [
          [1, 0],
          [0, 1e-12],
        ],
        padAngle: 1e-11,
      },
      quiet,
    )!;
    chordDriver.measureAndRender(s, env, asSvg(svgOf()), 3);
    const lookup = chordLookup(s),
      centre = { x: 320, y: 150 };
    const tiny = (s.groupAngle[2]! + s.groupAngle[3]!) / 2,
      pad = TURN - 5e-12;
    expect(lookup.hit(...polarPoint(centre, 104, tiny))?.index).toBe(0);
    expect(lookup.hit(...polarPoint(centre, 104, pad))?.index).toBe(0);
    expect(lookup.hit(...polarPoint(centre, 50, tiny))?.index).toBe(3);
    expect(lookup.hit(...polarPoint(centre, 50, pad))).toBeNull();
  });

  it("caps by combined magnitude, breaks ties in pair order, and preserves every table row and endpoint hit", () => {
    const n = 65,
      labels = names(n);
    const matrix: number[][] = labels.map((_, i) => labels.map((_, j) => (i <= j ? 4 : 0)));
    // Two late winners beat the ordinary weight of 4. One wins only by combining directions.
    matrix[n - 2]![n - 1] = matrix[n - 1]![n - 2] = 3;
    matrix[n - 1]![n - 1] = 5;
    const table = [];
    for (let i = 0; i < n; i++)
      for (let j = i; j < n; j++)
        table.push([
          labels[i],
          labels[j],
          String(matrix[i]![j]),
          String(i === j ? 0 : matrix[j]![i]),
        ]);
    const links = matrix
      .flatMap((row, i) =>
        row.flatMap((value, j) => (value ? [{ source: i, target: j, value }] : [])),
      )
      .reverse();
    for (const options of [
      { labels, matrix },
      { nodes: labels, links },
    ]) {
      const sink = notes(),
        s = prepareChord(options, sink)!,
        svg = svgOf();
      chordDriver.measureAndRender(s, env, asSvg(svg), 3);
      const drawn = ribbons(svg).map((el) => Number(el.getAttribute("data-index")) - n);
      expect(drawn).toEqual([
        ...Array.from({ length: 1998 }, (_, i) => i),
        table.length - 2,
        table.length - 1,
      ]);
      expect(sink.list.filter((d) => d.code === "AX132")).toEqual([
        expect.objectContaining({ severity: "hint", count: table.length - 2000 }),
      ]);
      const lookup = chordLookup(s),
        allRows = [];
      for (let p = 0; p * 37 < table.length; p++) {
        const page = chordDriver.table(s, p, 37, String);
        expect(page.total).toBe(table.length);
        allRows.push(...page.rows);
      }
      expect(allRows).toEqual(table);
      for (let rank = 0; rank < table.length; rank++)
        for (const side of [0, 2]) {
          const o = 4 * rank + side,
            angle = (s.chordAngle[o]! + s.chordAngle[o + 1]!) / 2;
          expect(lookup.hit(...polarPoint({ x: 320, y: 150 }, 50, angle))?.index).toBe(n + rank);
        }
    }
  });

  it("renders 2,000 ribbons from 500,500 dense matrix pairs and can page to the last self-flow", () => {
    const n = 1000,
      labels = names(n),
      row = labels.map(() => 1),
      matrix = labels.map(() => row);
    const sink = notes(),
      s = prepareChord({ labels, matrix }, sink)!,
      svg = svgOf();
    chordDriver.measureAndRender(s, env, asSvg(svg), 3);
    const drawn = ribbons(svg);
    expect(drawn).toHaveLength(2000);
    // Off-diagonal pairs weigh twice as much as self-flows, and the earliest ties win.
    expect(drawn[0]!.getAttribute("data-index")).toBe(String(n + 1));
    expect(drawn.at(-1)!.getAttribute("data-index")).toBe(String(n + 2002));
    expect(sink.list).toContainEqual(expect.objectContaining({ code: "AX132", count: 498_500 }));
    expect(chordDriver.table(s, 500_499, 1)).toMatchObject({
      total: 500_500,
      rows: [["999", "999", "1", "0"]],
    });

    // The final self-flow is outside the paint cap, but still occupies a full endpoint slot.
    let ends = 0;
    const lookup = chordLookup({ ...s, chordAngle: countReads(s.chordAngle, () => ends++) });
    const pad = TURN / (2 * n);
    const lastMid = TURN - pad - pad / (2 * n);
    expect(lookup.hit(...polarPoint({ x: 320, y: 150 }, 50, lastMid))?.index).toBe(n + 500_499);
    expect(ends).toBeLessThanOrEqual(Math.ceil(Math.log2(n)) + 1);
  });
});

describe("Sankey ribbon ordering", () => {
  it("uses link input order for equal opposite tops in different columns", () => {
    const s = prepareSankey(
      {
        nodes: ["a", "b", "c"],
        links: [
          { source: 1, target: 2, value: 1 },
          { source: 0, target: 2, value: 2 },
          { source: 0, target: 1, value: 2 },
        ],
        nodePadding: 0,
        iterations: 0,
      },
      quiet,
    )!;
    expect(sankeyLayout(s, 0, 0, 212, 120)).toBe(true);
    // Both ties are at zero. The first 30 px into c come from b, and the first 60 px out of a go to c.
    expect(s.ribbon).toEqual(
      Float64Array.of(112, 0, 200, 0, 30, 12, 0, 200, 30, 60, 12, 60, 100, 0, 60),
    );
  });

  it("stacks every ribbon from its node top in opposite y order, including parallel links", () => {
    fc.assert(
      fc.property(
        fc.array(fc.tuple(fc.nat(8), fc.nat(8), fc.constantFrom(0.1, 0.3, 5, 2 ** -50, 2 ** 50)), {
          minLength: 1,
          maxLength: 100,
        }),
        fc.constantFrom<"left" | "right" | "justify">("left", "right", "justify"),
        fc.integer({ min: 0, max: 5 }),
        (raw, align, iterations) => {
          const links = raw
            .filter(([a, b]) => a !== b)
            .map(([a, b, value]) => ({ source: Math.min(a, b), target: Math.max(a, b), value }));
          if (!links.length) return;
          const s = prepareSankey(
            { nodes: names(9), links, nodePadding: 0, align, iterations },
            quiet,
          )!;
          for (const height of [301, 257, 301]) {
            expect(sankeyLayout(s, 0, 0, 480, height)).toBe(true);
            const box = s.nodeBox!,
              ribbon = s.ribbon!;
            const top = (node: number) => box[node * 4 + 1]!;
            for (const [own, opposite, offset] of [
              ["source", "target", 1],
              ["target", "source", 3],
            ] as const) {
              for (let node = 0; node < s.labels.length; node++) {
                const group = links
                  .map((link, index) => ({ link, index }))
                  .filter(({ link }) => link[own] === node)
                  .sort(
                    (a, b) => top(a.link[opposite]) - top(b.link[opposite]) || a.index - b.index,
                  );
                let edge = top(node);
                for (const { index } of group) {
                  expect(ribbon[index * 5 + offset]).toBe(edge);
                  edge += ribbon[index * 5 + 4]!;
                }
              }
            }
          }
        },
      ),
      { numRuns: 60 },
    );
  });

  it("places a dense, shuffled 262,144-link bipartite graph in its original link slots", () => {
    const n = 512,
      count = n * n;
    const links = Array.from({ length: count }, (_, i) => {
      const pair = (Math.imul(i, 0x9e3779b1) + 723) & (count - 1);
      return { source: pair >>> 9, target: n + (pair & (n - 1)), value: 1 };
    });
    const s = prepareSankey({ nodes: names(n * 2), links, iterations: 0, nodePadding: 0 }, quiet)!;
    expect(sankeyLayout(s, 0, 0, 400, n)).toBe(true);
    const ribbon = s.ribbon!;
    for (let i = 0; i < count; i += 73) {
      const { source, target } = links[i]!;
      expect(ribbon[i * 5 + 1]).toBe(source + (target - n) / n);
      expect(ribbon[i * 5 + 3]).toBe(target - n + source / n);
      expect(ribbon[i * 5 + 4]).toBe(1 / n);
    }
  });
});

describe("Sankey label collisions", () => {
  it.each([4, 3.99, 4.01])(
    "preserves source-priority winners at %f px per node with at most three bucket reads",
    (height) => {
      const n = 180,
        nodes = [...names(n).map((id) => "s" + id), ...names(n).map((id) => "t" + id)];
      const links = Array.from({ length: n }, (_, i) => ({
        source: i,
        target: 2 * n - 1 - i,
        value: 1,
      }));
      const sink = notes(),
        s = prepareSankey({ nodes, links, nodePadding: 0, iterations: 1 }, sink)!;
      const doc = new FakeDocument(),
        svg = svgOf(doc);
      const probes: number[] = [];
      const make = doc.createElementNS.bind(doc);
      doc.createElementNS = (ns, tag) => {
        if (tag === "rect") probes.push(0);
        return make(ns, tag);
      };
      const get = Map.prototype.get;
      const spy = vi.spyOn(Map.prototype, "get").mockImplementation(function (
        this: Map<unknown, unknown>,
        key: unknown,
      ) {
        if (typeof key === "number" && probes.length) probes[probes.length - 1]!++;
        return get.call(this, key);
      });
      try {
        sankeyDriver.measureAndRender(s, { ...env, height: n * height + 16 }, asSvg(svg), 3);
      } finally {
        spy.mockRestore();
      }
      // One relaxation pass on the reversed matching puts source order opposite to y in both columns.
      const expected = [],
        placed: number[][] = [[], []];
      for (let v = 0; v < nodes.length; v++) {
        const box = s.nodeBox!,
          mid = (box[v * 4 + 1]! + box[v * 4 + 3]!) / 2,
          col = placed[s.column[v]!]!;
        if (col.some((y) => Math.abs(y - mid) < 12)) continue;
        col.push(mid);
        expected.push(nodes[v]);
      }
      expect(placed.every((col) => col.length > 1 && col[0]! > col[1]!)).toBe(true);
      if (height === 4) expect(expected).toEqual(nodes.filter((_, i) => i % 3 === 0));
      expect(
        svg.children.filter((el) => el.tagName === "text").map((el) => el.textContent),
      ).toEqual(expected);
      expect(probes).toHaveLength(nodes.length);
      expect(Math.min(...probes)).toBeGreaterThan(0);
      expect(Math.max(...probes)).toBeLessThanOrEqual(3);
      expect(sink.list.filter((d) => d.code === "AX143")).toHaveLength(1);
    },
  );
});

it("resolves node ids before labels and caches the first matching directed edge alias", () => {
  const nodes = [
    { id: "x", label: "dup" },
    { id: "dup", label: "duplicate" },
    { id: "y", label: "dup" },
    { id: "z", label: "to->end" },
    { id: "literal", label: "x->z" },
    { id: "a->b", label: "origin" },
  ];
  const links = [
    { source: "y", target: "z", value: 1 },
    { source: "x", target: "z", value: 1 },
    { source: "x", target: "z", value: 2 },
    { source: "a->b", target: "z", value: 1 },
  ];
  const prepared = prepareSankey({ nodes, links }, quiet)!;
  let reads = 0;
  const s = { ...prepared, source: countReads(prepared.source, () => reads++) };
  expect(sankeyDriver.resolveKey!(s, 2)).toBe(-1);
  expect(sankeyDriver.resolveKey!(s, "dup")).toBe(1);
  expect(sankeyDriver.resolveKey!(s, "x->z")).toBe(4);
  expect(reads).toBe(0);
  expect(sankeyDriver.resolveKey!(s, "dup->to->end")).toBe(nodes.length);
  expect(reads).toBeGreaterThan(0);
  reads = 0;
  expect(sankeyDriver.resolveKey!(s, "x->to->end")).toBe(nodes.length + 1);
  expect(sankeyDriver.resolveKey!(s, "origin->z")).toBe(nodes.length + 3);
  expect(sankeyDriver.resolveKey!(s, "a->b->z")).toBe(-1);
  expect(sankeyDriver.resolveKey!(s, "z->x")).toBe(-1);
  expect(reads).toBe(0);
  const c = prepareChord({ nodes, links }, quiet)!;
  expect(chordDriver.resolveKey!(c, "dup->to->end")).toBe(nodes.length);
  expect(chordDriver.resolveKey!(c, "z->y")).toBe(-1);
});
