import { describe, expect, it } from "vitest";
import fc from "fast-check";
import { createSyncGroup, type SyncMember } from "../src/features/sync-core";

// A minimal handle without mount internals: the group only needs `on` to link it.
function mockChart(): SyncMember & { listeners: number } {
  const handlers = new Set<() => void>();
  const chart = {
    get listeners() {
      return handlers.size;
    },
    on(_type: string, fn: () => void) {
      handlers.add(fn);
      return () => {
        handlers.delete(fn);
      };
    },
  };
  return chart as unknown as SyncMember & { listeners: number };
}

describe("sync group membership tokens", () => {
  it("a stale remover from an earlier add() does not unlink a chart added again later", () => {
    const group = createSyncGroup();
    const a = mockChart();
    const b = mockChart();
    group.add(a);
    const off1 = group.add(b);
    group.remove(b);
    group.add(b);
    off1();
    expect(group.has(b)).toBe(true);
    expect(group.size).toBe(2);
    expect(b.listeners).toBeGreaterThan(0);
  });

  it("the remover of the current membership still unlinks the chart, and repeated add() shares it", () => {
    const group = createSyncGroup();
    const b = mockChart();
    const first = group.add(b);
    const again = group.add(b);
    again();
    expect(group.has(b)).toBe(false);
    expect(b.listeners).toBe(0);
    first();
    expect(group.has(b)).toBe(false);
  });

  it("for any add/remove/stale-remover sequence, membership matches a model where removers are tied to one membership", () => {
    type Step = { op: "add" | "remove" | "off"; chart: number; token: number };
    const step = fc.record({
      op: fc.constantFrom<"add" | "remove" | "off">("add", "remove", "off"),
      chart: fc.integer({ min: 0, max: 2 }),
      token: fc.nat(20),
    });
    fc.assert(
      fc.property(fc.array(step, { maxLength: 30 }), (steps: Step[]) => {
        const group = createSyncGroup();
        const charts = [mockChart(), mockChart(), mockChart()];
        const generation = [0, 0, 0];
        const model = [false, false, false];
        const tokens: { chart: number; generation: number; off: () => void }[] = [];
        for (const s of steps) {
          if (s.op === "add") {
            if (!model[s.chart]) {
              generation[s.chart] = generation[s.chart]! + 1;
              model[s.chart] = true;
            }
            tokens.push({
              chart: s.chart,
              generation: generation[s.chart]!,
              off: group.add(charts[s.chart]!),
            });
          } else if (s.op === "remove") {
            group.remove(charts[s.chart]!);
            model[s.chart] = false;
          } else if (tokens.length) {
            const t = tokens[s.token % tokens.length]!;
            t.off();
            if (generation[t.chart] === t.generation) model[t.chart] = false;
          }
          for (let i = 0; i < 3; i++) {
            expect(group.has(charts[i]!)).toBe(model[i]);
            expect(charts[i]!.listeners > 0).toBe(model[i]);
          }
        }
      }),
    );
  });
});

describe("index-mode hover on a peer with fewer points", async () => {
  const { line } = await import("../src/charts/line.js");
  const { hoverDetail, internalsOf } = await import("../src/shell/runtime.js");
  // A runtime specifier keeps @axylo/ssr sources out of this package's tsc program (rootDir is packages/axylo).
  const fixturePath = "../../ssr/test/hydration-dom";
  interface FixtureNode {
    clientWidth: number;
    clientHeight: number;
    append(child: FixtureNode): void;
  }
  const { DocumentFixture } = (await import(/* @vite-ignore */ fixturePath)) as {
    DocumentFixture: new () => {
      body: FixtureNode;
      createElement(tag: string): FixtureNode;
      flush(): void;
    };
  };
  const pointerAt = (chart: SyncMember, index: number): void => {
    const inner = internalsOf(chart)!;
    inner.hover(index, hoverDetail(inner, index));
  };

  for (const mode of ["index", "key"] as const) {
    it(`mode '${mode}': moving the source to an index the peer lacks ends the peer's earlier hover`, async () => {
      const doc = new DocumentFixture();
      const panel = (n: number) => {
        const node = doc.createElement("div");
        node.clientWidth = 640;
        node.clientHeight = 360;
        doc.body.append(node);
        const x = Array.from({ length: n }, (_, i) => i * 10);
        const chart = line(
          node as unknown as HTMLElement,
          { data: { x, series: [{ name: "A", values: x.map((v) => v + 1) }] } },
          { size: { width: 640, height: 360 } },
        );
        const hovers: (number | null)[] = [];
        chart.on("hover", (d) => hovers.push(d == null ? null : (d as { index: number }).index));
        return { chart, hovers };
      };
      const a = panel(5);
      const b = panel(3);
      const c = panel(5);
      doc.flush();
      await Promise.all([a.chart.ready, b.chart.ready, c.chart.ready]);
      const group = createSyncGroup({ mode });
      group.add(a.chart);
      group.add(b.chart);
      group.add(c.chart);
      pointerAt(a.chart, 1);
      doc.flush();
      pointerAt(a.chart, 4);
      doc.flush();
      // x = 40 (index 4) is beyond the 3-point peer (x = 0, 10, 20): it shows datum 1, then nothing.
      expect(b.hovers).toEqual([1, null]);
      expect(c.hovers).toEqual([1, 4]);
      group.destroy();
    });
  }
});
