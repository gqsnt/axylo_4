// axylo/sync: a member that leaves the group while its pointer hover is shown on the peers takes that hover
// with it. A destroyed or unlinked chart never emits the 'hover' that ends the gesture, so before this the
// crosshair it drew on every peer stayed until each peer was hovered itself.
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { line } from "../src/charts/line.js";
import { hoverDetail, internalsOf } from "../src/shell/runtime.js";
import { createSyncGroup, syncCharts, type SyncGroup, type SyncMember } from "../src/sync.js";

// A runtime specifier keeps @axylo/ssr sources out of this package's tsc program (rootDir is packages/axylo).
const fixturePath = "../../ssr/test/hydration-dom";
interface Node {
  readonly localName: string;
  readonly children: Node[];
  readonly textContent: string;
  clientWidth: number;
  clientHeight: number;
  append(child: Node): void;
  attrEntries(): Iterable<[string, string]>;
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
const data = { x: [0, 10, 20, 30, 40], series: [{ name: "A", values: [1, 3, 2, 5, 4] }] };
const raw = (el: Node): string => {
  let out = `<${el.localName}`;
  for (const [name, value] of el.attrEntries()) out += ` ${name}="${value}"`;
  out += ">";
  for (const child of el.children) out += raw(child);
  return el.children.length ? out : out + el.textContent;
};
// Every mount numbers its own ids (axylo-s-7, axylo-clip-7); they name the instance, not what it shows, so
// charts are compared with the number taken out.
const markup = (el: Node): string => raw(el).replace(/\b(axylo-[a-z]+-)\d+/g, "$1N");

interface Panel {
  readonly chart: ReturnType<typeof line>;
  readonly node: Node;
  /** The index of each 'hover' the chart emitted, null for the one that ends a hover. */
  readonly hovers: (number | null)[];
}
async function panels(count: number): Promise<{ doc: Fixture; all: Panel[] }> {
  const doc = new DocumentFixture();
  const all: Panel[] = [];
  for (let i = 0; i < count; i++) {
    const node = doc.createElement("div");
    node.clientWidth = size.width;
    node.clientHeight = size.height;
    doc.body.append(node);
    const chart = line(node as unknown as HTMLElement, { data }, { size });
    const hovers: (number | null)[] = [];
    chart.on("hover", (detail) =>
      hovers.push(detail == null ? null : (detail as { index: number }).index),
    );
    all.push({ chart, node, hovers });
  }
  doc.flush();
  await Promise.all(all.map((p) => p.chart.ready));
  return { doc, all };
}
/** What a pointer over (or, for -1, leaving) the datum makes the chart do. */
const pointerAt = (chart: SyncMember, index: number): void => {
  const inner = internalsOf(chart)!;
  inner.hover(index, hoverDetail(inner, index));
};

/**
 * The reference for every case: what a peer looks like once the source's pointer has left in the ordinary way.
 * Derived from a second, identical group rather than from a pasted string, so it states the rule (leaving the
 * group ends the hover exactly as leaving the plot does) and not this implementation's markup.
 */
async function peerAfterOrdinaryLeave(): Promise<string> {
  const { doc, all } = await panels(2);
  syncCharts(all.map((p) => p.chart));
  pointerAt(all[0]!.chart, 2);
  doc.flush();
  pointerAt(all[0]!.chart, -1);
  doc.flush();
  expect(all[1]!.hovers).toEqual([2, null]);
  return markup(all[1]!.node);
}

describe("axylo/sync: a member that leaves while the peers show its hover", () => {
  const LEAVES: readonly (readonly [
    string,
    (group: SyncGroup, source: Panel, off: () => void) => void,
  ])[] = [
    ["is destroyed", (_group, source) => source.chart.destroy()],
    ["is removed with group.remove()", (group, source) => group.remove(source.chart)],
    ["is removed with the function add() returned", (_group, _source, off) => off()],
  ];
  for (const [how, leave] of LEAVES) {
    it(`${how}: every peer's hover ends, once, and the peer is drawn as after an ordinary pointer leave`, async () => {
      const left = await peerAfterOrdinaryLeave();
      const { doc, all } = await panels(3);
      const [source, b, c] = all as [Panel, Panel, Panel];
      const group = createSyncGroup();
      const off = group.add(source.chart);
      group.add(b.chart);
      group.add(c.chart);

      pointerAt(source.chart, 2);
      doc.flush();
      expect(b.hovers).toEqual([2]);
      expect(c.hovers).toEqual([2]);
      // The hover is visible on the peer, so the comparison below is not between two untouched charts.
      expect(markup(b.node)).not.toBe(left);

      leave(group, source, off);
      doc.flush();
      expect(group.has(source.chart)).toBe(false);
      expect(b.hovers).toEqual([2, null]);
      expect(c.hovers).toEqual([2, null]);
      expect(markup(b.node)).toBe(left);
      expect(markup(c.node)).toBe(left);

      // The remaining pair is still linked, and nothing of the gone source is replayed.
      pointerAt(b.chart, 4);
      doc.flush();
      expect(c.hovers).toEqual([2, null, 4]);
    });
  }

  it("group.destroy() ends the hover on every peer, whichever order the members were added in", async () => {
    const left = await peerAfterOrdinaryLeave();
    for (const sourceAt of [0, 1, 2]) {
      const { doc, all } = await panels(3);
      const group = syncCharts(all.map((p) => p.chart));
      const source = all[sourceAt]!;
      pointerAt(source.chart, 2);
      doc.flush();

      group.destroy();
      doc.flush();
      expect(group.size).toBe(0);
      for (const peer of all) {
        if (peer === source) continue;
        expect(peer.hovers).toEqual([2, null]);
        expect(markup(peer.node)).toBe(left);
      }
      // The source keeps its own pointer: only what the group drew elsewhere is taken back.
      expect(source.hovers).toEqual([2]);
    }
  });

  it("a member that is not the hover source leaves without touching the hover the others show", async () => {
    const { doc, all } = await panels(3);
    const [source, b, c] = all as [Panel, Panel, Panel];
    syncCharts(all.map((p) => p.chart));
    pointerAt(source.chart, 2);
    doc.flush();
    const shown = markup(b.node);

    c.chart.destroy();
    doc.flush();
    expect(b.hovers).toEqual([2]);
    expect(source.hovers).toEqual([2]);
    expect(markup(b.node)).toBe(shown);
  });

  it("a follower unlinked while it shows the source's hover gives that hover up, and the others keep it", async () => {
    const left = await peerAfterOrdinaryLeave();
    const { doc, all } = await panels(3);
    const [source, b, c] = all as [Panel, Panel, Panel];
    const group = syncCharts(all.map((p) => p.chart));
    pointerAt(source.chart, 2);
    doc.flush();
    const shown = markup(b.node);

    group.remove(c.chart);
    doc.flush();
    // Nothing would ever end it: the source's pointer leave no longer reaches an unlinked chart.
    expect(c.hovers).toEqual([2, null]);
    expect(markup(c.node)).toBe(left);
    expect(b.hovers).toEqual([2]);
    expect(source.hovers).toEqual([2]);
    expect(markup(b.node)).toBe(shown);

    pointerAt(source.chart, -1);
    doc.flush();
    expect(b.hovers).toEqual([2, null]);
    expect(c.hovers).toEqual([2, null]);
  });

  it("a source whose pointer already left takes nothing back when it goes", async () => {
    const { doc, all } = await panels(2);
    const [source, b] = all as [Panel, Panel];
    syncCharts(all.map((p) => p.chart));
    pointerAt(source.chart, 2);
    pointerAt(source.chart, -1);
    doc.flush();
    expect(b.hovers).toEqual([2, null]);

    source.chart.destroy();
    doc.flush();
    expect(b.hovers).toEqual([2, null]);
  });

  it("for any sequence of hovers and leaves, no remaining member shows the hover of a member that has gone", async () => {
    // Each step: member `who` hovers datum `index` (-1: its pointer leaves), or member `who` is destroyed.
    const step = fc.record({
      who: fc.integer({ min: 0, max: 3 }),
      index: fc.integer({ min: -1, max: 4 }),
      destroy: fc.boolean(),
    });
    await fc.assert(
      fc.asyncProperty(fc.array(step, { maxLength: 12 }), async (steps) => {
        const { doc, all } = await panels(4);
        syncCharts(all.map((p) => p.chart));
        const alive = new Set(all);
        // Model: the member whose pointer is over a datum, and that datum. One pointer, so one source.
        let source: Panel | null = null;
        let at = -1;
        for (const { who, index, destroy } of steps) {
          const panel = all[who]!;
          if (!alive.has(panel)) continue;
          if (destroy) {
            panel.chart.destroy();
            alive.delete(panel);
            if (source === panel) {
              source = null;
              at = -1;
            }
          } else {
            pointerAt(panel.chart, index);
            source = index < 0 ? null : panel;
            at = index;
          }
          doc.flush();
          for (const peer of alive) {
            // Every chart has the same five keys, so a peer shows exactly the source's datum, or nothing.
            expect(peer.hovers.at(-1) ?? null).toBe(source ? at : null);
          }
        }
        for (const panel of alive) panel.chart.destroy();
      }),
      { numRuns: 60 },
    );
  });
});
