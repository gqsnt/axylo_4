// axylo/sync + axylo/export on a chart that was already destroyed. A destroyed mount runs its destroy hooks once,
// so a group that accepted it afterwards could never drop it: `size` and `has` counted a dead chart for the life
// of the group and every domain propagation drove it. Expected: a destroyed chart is never a member, whatever
// the order of add and destroy; export names the cause.
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { line } from "../src/charts/line.js";
import { zoom } from "../src/features/zoom.js";
import { toCsv, toSvgString } from "../src/export.js";
import { createSyncGroup, syncCharts } from "../src/sync.js";

const fixturePath = "../../ssr/test/hydration-dom";
interface Node {
  clientWidth: number;
  clientHeight: number;
  append(child: Node): void;
}
interface Fixture {
  readonly body: Node;
  createElement(tag: string): Node;
  flush(): void;
}
const { DocumentFixture } = (await import(/* @vite-ignore */ fixturePath)) as {
  DocumentFixture: new () => Fixture;
};

const size = { width: 640, height: 360 };
const data = { x: [0, 10, 20, 30, 40], series: [{ name: "A", values: [1, 3, 2, 5, 4] }] };

async function charts(count: number) {
  const doc = new DocumentFixture();
  const all = [];
  for (let i = 0; i < count; i++) {
    const node = doc.createElement("div");
    node.clientWidth = size.width;
    node.clientHeight = size.height;
    doc.body.append(node);
    all.push(line(node as unknown as HTMLElement, { data }, { size, features: [zoom()] }));
  }
  doc.flush();
  await Promise.all(all.map((c) => c.ready));
  return all;
}

describe("sync group and a destroyed chart", () => {
  it("does not accept a chart that was destroyed before add", async () => {
    const [dead, live] = await charts(2);
    dead!.destroy();
    const group = createSyncGroup();
    const off = group.add(dead!);
    group.add(live!);
    expect(group.size).toBe(1);
    expect(group.has(dead!)).toBe(false);
    expect(() => off()).not.toThrow();
    expect(group.size).toBe(1);
  });

  it("syncCharts skips a destroyed chart in its list", async () => {
    const [dead, a, b] = await charts(3);
    dead!.destroy();
    const group = syncCharts([a!, dead!, b!]);
    expect(group.size).toBe(2);
  });

  it("size is always the number of charts alive and added, for any order of add and destroy", async () => {
    const all = await charts(4);
    await fc.assert(
      fc.asyncProperty(
        fc.array(fc.tuple(fc.constantFrom("add", "destroy"), fc.integer({ min: 0, max: 3 })), {
          maxLength: 12,
        }),
        async (steps) => {
          const pool = await charts(4);
          const group = createSyncGroup();
          const alive = new Set(pool);
          const added = new Set<unknown>();
          for (const [op, i] of steps) {
            const chart = pool[i]!;
            if (op === "add") {
              group.add(chart);
              if (alive.has(chart)) added.add(chart);
            } else {
              chart.destroy();
              alive.delete(chart);
              added.delete(chart);
            }
          }
          expect(group.size).toBe(added.size);
          for (const chart of pool) expect(group.has(chart)).toBe(added.has(chart));
          group.destroy();
          for (const chart of pool) chart.destroy();
        },
      ),
      { numRuns: 25 },
    );
    for (const c of all) c.destroy();
  });
});

describe("export of a destroyed chart", () => {
  it("says the chart was destroyed rather than that it was never mounted", async () => {
    const [chart] = await charts(1);
    expect(toCsv(chart!)).toContain("\r\n");
    chart!.destroy();
    expect(() => toCsv(chart!)).toThrow(/not a mounted chart \(it was destroyed\)/);
    expect(() => toSvgString(chart!)).toThrow(/destroyed/);
  });

  it("keeps the plain message for a target that was never a chart", () => {
    expect(() => toCsv({} as never)).toThrow(/^axylo\/export: not a mounted chart$/);
  });
});
