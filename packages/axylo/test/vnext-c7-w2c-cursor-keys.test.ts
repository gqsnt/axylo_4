import fc from "fast-check";
import { describe, expect, it, vi } from "vitest";
import { align, alignedResolveKey } from "../src/charts/aligned-core";
import { clearSvg, indexKeys, resolveKeyMap } from "../src/charts/basic-core";
import { adoptRootCursor, beginCursor } from "../src/charts/cursor";
import type { Diagnostic } from "../src/shell/contracts";
import { FakeDocument, FakeElement } from "./hierarchy/fake-dom";

// A runtime specifier keeps @axylo/ssr sources out of this package's tsc program (rootDir is packages/axylo).
const vdomPath = "../../ssr/src/vdom";
interface VNode {
  readonly children: VNode[];
  parentNode: VNode | null;
  appendChild(child: VNode): VNode;
  setAttribute(name: string, value: string): void;
  replaceChildren(): void;
  remove(): void;
  removeChild(child: VNode): VNode;
  toHTML(): string;
}
const { VirtualDocument, VirtualElement } = (await import(/* @vite-ignore */ vdomPath)) as {
  VirtualDocument: new () => { createElementNS(ns: string, tag: string): VNode };
  VirtualElement: { prototype: VNode };
};

const NS = "http://www.w3.org/2000/svg";
type Attrs = Record<string, string | number | null>;
interface Mark {
  readonly tag: string;
  readonly attrs: Attrs;
  readonly text?: string;
}

function fakeHtml(node: FakeElement): string {
  let out = `<${node.tagName}`;
  for (const [key, value] of node.attributes) out += ` ${key}="${value}"`;
  const text = node.children.length ? "" : node.textContent;
  if (!node.children.length && !text) return `${out}/>`;
  return `${out}>${text}${node.children.map(fakeHtml).join("")}</${node.tagName}>`;
}

/** One parent per DOM flavour, with foreign siblings around the owned run. */
interface Surface {
  readonly parent: Element;
  readonly html: () => string;
  readonly created: () => number;
  readonly foreign: readonly unknown[];
}

function fakeSurface(): Surface {
  const doc = new FakeDocument();
  let created = 0;
  const make = doc.createElementNS.bind(doc);
  doc.createElementNS = (ns: string, tag: string) => (created++, make(ns, tag));
  const parent = make(NS, "g");
  const clip = make(NS, "clipPath");
  clip.setAttribute("id", "clip");
  parent.appendChild(clip);
  const overlay = make(NS, "g");
  overlay.setAttribute("class", "axylo-overlay");
  parent.appendChild(overlay);
  return {
    parent: parent as unknown as Element,
    html: () => fakeHtml(parent),
    created: () => created,
    foreign: [clip, overlay],
  };
}

function ssrSurface(): Surface {
  const doc = new VirtualDocument();
  let created = 0;
  const make = doc.createElementNS.bind(doc);
  doc.createElementNS = (ns: string, tag: string) => (created++, make(ns, tag));
  const parent = make(NS, "g");
  const clip = make(NS, "clipPath");
  clip.setAttribute("id", "clip");
  parent.appendChild(clip);
  const overlay = make(NS, "g");
  overlay.setAttribute("class", "axylo-overlay");
  parent.appendChild(overlay);
  return {
    parent: parent as unknown as Element,
    html: () => parent.toHTML(),
    created: () => created,
    foreign: [clip, overlay],
  };
}

function paint(surface: Surface, marks: readonly Mark[]): void {
  // The first pass anchors before the overlay, the way a driver paints under the feature layer.
  const cursor = beginCursor(surface.parent, surface.foreign[1] as Element);
  for (const m of marks) cursor.write(m.tag, m.attrs, m.text);
  cursor.finish();
}

const childrenOf = (s: Surface): unknown[] => [...(s.parent.children as unknown as unknown[])];

const A: Mark[] = [
  { tag: "rect", attrs: { x: 1, y: 2, fill: "red", "data-a": "only-a" } },
  { tag: "text", attrs: { x: 4 }, text: "hello" },
  { tag: "path", attrs: { d: "M0,0h1" } },
  { tag: "circle", attrs: { r: 3 } },
];
const B: Mark[] = [
  { tag: "rect", attrs: { y: 2, x: 9, fill: null } },
  { tag: "text", attrs: { x: 4 } },
  { tag: "circle", attrs: { r: 5, cx: 1 } },
];

for (const [name, surface] of [
  ["fake DOM", fakeSurface],
  ["SSR VirtualDocument", ssrSurface],
] as const) {
  describe(`positional SVG cursor (${name})`, () => {
    it("rerendering the same marks creates no nodes and keeps every node", () => {
      const s = surface();
      paint(s, A);
      const nodes = childrenOf(s),
        made = s.created(),
        html = s.html();
      paint(s, A);
      expect(s.created()).toBe(made);
      expect(childrenOf(s)).toEqual(nodes);
      childrenOf(s).forEach((node, i) => expect(node).toBe(nodes[i]));
      expect(s.html()).toBe(html);
    });

    it("shares ordered attribute names across like marks and replaces only the changed names", () => {
      const retained = surface(),
        fresh = surface();
      const marks: Mark[] = [
        { tag: "rect", attrs: { x: 1, fill: "red" } },
        { tag: "rect", attrs: { x: 2, y: null, fill: "blue" } },
        { tag: "rect", attrs: { x: 3, fill: "red" } },
      ];
      paint(retained, marks);
      const [, keys] = adoptRootCursor.slots.get(retained.parent)!;
      const names = keys[0],
        nodes = childrenOf(retained);
      expect(keys[1]).toBe(names);
      expect(keys[2]).toBe(names);

      const changed: Mark[] = [
        { tag: "rect", attrs: { fill: "red", x: 1 } },
        { tag: "rect", attrs: { x: 2, fill: null, y: 7 } },
        marks[2]!,
      ];
      paint(retained, changed);
      paint(fresh, changed);
      expect(retained.html()).toBe(fresh.html());
      childrenOf(retained).forEach((node, i) => expect(node).toBe(nodes[i]));
      expect(keys[0]).toEqual(["fill", "x"]);
      expect(keys[1]).toEqual(["x", "y"]);
      expect(keys[2]).toBe(names);
      expect(names).toEqual(["x", "fill"]);
    });

    it("retained A→B serialises byte-identically to a fresh B", () => {
      const retained = surface(),
        fresh = surface();
      paint(retained, A);
      const textNode = childrenOf(retained)[2];
      paint(retained, B);
      paint(fresh, B);
      expect(retained.html()).toBe(fresh.html());
      // Same tag at the same position is reused; the path→circle mismatch is replaced.
      expect(childrenOf(retained)[2]).toBe(textNode);
      expect(retained.html()).not.toContain("hello");
      expect(retained.html()).not.toContain("data-a");
      expect(retained.html()).not.toContain("path");
    });

    it("shrink trims only the owned tail and growth lands before the overlay", () => {
      const s = surface();
      const [clip, overlay] = s.foreign;
      paint(s, A);
      paint(s, A.slice(0, 1));
      expect(childrenOf(s)).toHaveLength(3);
      expect(childrenOf(s)[0]).toBe(clip);
      expect(childrenOf(s)[2]).toBe(overlay);
      paint(s, A);
      const kids = childrenOf(s);
      expect(kids).toHaveLength(6);
      expect(kids[0]).toBe(clip);
      expect(kids[5]).toBe(overlay);
      const fresh = surface();
      paint(fresh, A);
      expect(s.html()).toBe(fresh.html());
    });

    it("never removes foreign siblings even when the owned run is cleared from outside", () => {
      const s = surface();
      const [clip, overlay] = s.foreign;
      paint(s, A);
      // A feature drops one owned node behind the cursor's back.
      (childrenOf(s)[1] as { remove(): void }).remove();
      paint(s, B);
      const kids = childrenOf(s);
      expect(kids[0]).toBe(clip);
      expect(kids.at(-1)).toBe(overlay);
      const fresh = surface();
      paint(fresh, B);
      expect(s.html()).toBe(fresh.html());
    });

    it("for any run of passes, retained marks serialize like fresh marks", () => {
      const key = fc.constantFrom("x", "y", "fill", "class", "d", "r");
      const mark = fc.record({
        tag: fc.constantFrom("rect", "path", "text", "circle"),
        attrs: fc
          .uniqueArray(fc.tuple(key, fc.oneof(fc.constantFrom("1", "2", "a"), fc.constant(null))), {
            selector: (t) => t[0],
            maxLength: 4,
          })
          .map((list) => Object.fromEntries(list) as Attrs),
        text: fc.option(fc.constantFrom("", "t", "u"), { nil: undefined }),
      });
      fc.assert(
        fc.property(
          fc.array(fc.array(mark, { maxLength: 8 }), { minLength: 2, maxLength: 5 }),
          (passes) => {
            const retained = surface();
            for (const marks of passes) {
              const fresh = surface();
              paint(retained, marks);
              paint(fresh, marks);
              expect(retained.html()).toBe(fresh.html());
              expect(childrenOf(retained)).toHaveLength(marks.length + 2);
            }
          },
        ),
        { numRuns: 1_000 },
      );
    });
  });
}

describe("clearSvg bulk clear (H8)", () => {
  it("uses replaceChildren when the DOM has it", () => {
    const doc = new FakeDocument();
    const g = doc.createElementNS(NS, "g");
    for (let i = 0; i < 5; i++) g.appendChild(doc.createElementNS(NS, "rect"));
    const spy = vi.spyOn(g, "replaceChildren");
    const removes = vi.spyOn(FakeElement.prototype, "remove");
    clearSvg(g as unknown as Element);
    expect(spy).toHaveBeenCalledTimes(1);
    expect(spy).toHaveBeenCalledWith();
    expect(removes).not.toHaveBeenCalled();
    expect(g.children).toHaveLength(0);
    removes.mockRestore();
  });

  it("falls back to removing element children on a DOM without replaceChildren", () => {
    const kids: { remove(): void }[] = [];
    const node = {
      get lastElementChild() {
        return kids.at(-1) ?? null;
      },
    };
    for (let i = 0; i < 4; i++) kids.push({ remove: () => void kids.pop() });
    clearSvg(node as unknown as Element);
    expect(kids).toHaveLength(0);
  });

  it("SSR replaceChildren detaches every child without per-child removal", () => {
    const doc = new VirtualDocument();
    const g = doc.createElementNS(NS, "g");
    const kids: VNode[] = [];
    for (let i = 0; i < 20_000; i++) kids.push(g.appendChild(doc.createElementNS(NS, "rect")));
    const remove = vi.spyOn(VirtualElement.prototype, "remove");
    const removeChild = vi.spyOn(VirtualElement.prototype, "removeChild");
    const indexOf = vi.spyOn(Array.prototype, "indexOf");
    clearSvg(g as unknown as Element);
    const indexCalls = indexOf.mock.calls.length;
    indexOf.mockRestore();
    expect(remove).not.toHaveBeenCalled();
    expect(removeChild).not.toHaveBeenCalled();
    expect(indexCalls).toBe(0);
    remove.mockRestore();
    removeChild.mockRestore();
    expect(g.children).toHaveLength(0);
    expect(kids.every((k) => k.parentNode === null)).toBe(true);
    expect(g.toHTML()).toBe("<g/>");
  });
});

const sink = { report: (_: Diagnostic) => {} };

function counted(labels: readonly string[]): { list: readonly string[]; reads: () => number } {
  let reads = 0;
  const list = new Proxy(labels, {
    get(target, prop, receiver) {
      if (typeof prop === "string" && /^\d+$/.test(prop)) reads++;
      return Reflect.get(target, prop, receiver) as unknown;
    },
  });
  return { list, reads: () => reads };
}

/** The resolution the spec describes: the first position in x order whose category equals the key. */
function firstRank(x: readonly number[], categories: readonly string[], key: string): number {
  const ranks = x.map((_, i) => i).sort((a, b) => x[a]! - x[b]! || a - b);
  return ranks.findIndex((i) => categories[i] === key);
}

describe("lazy first-match key maps (H7)", () => {
  it("reads no category until the first string lookup, then resolves 10k keys without rescanning", () => {
    const n = 10_000;
    const x = Float64Array.from({ length: n }, (_, i) => i);
    const { list, reads } = counted(Array.from({ length: n }, (_, i) => `c${i % 5000}`));
    const s = align(
      {},
      sink,
      x,
      list,
      [{ values: new Float64Array(n) }, { values: new Float64Array(n) }],
      false,
    )!;
    expect(s).not.toBeNull();
    expect(reads()).toBe(0);
    expect(alignedResolveKey(s, 42)).toBe(84);
    expect(alignedResolveKey(s, 42.4, 1)).toBe(85);
    expect(reads()).toBe(0);
    // First duplicate wins: c7 sits at 7 and 5007.
    expect(alignedResolveKey(s, "c7", 1)).toBe(15);
    const built = reads();
    expect(built).toBe(n);
    for (let i = 0; i < 5000; i++) expect(alignedResolveKey(s, `c${i}`)).toBe(i * 2);
    expect(alignedResolveKey(s, "missing")).toBe(-1);
    expect(reads()).toBe(built);
  });

  it("matches the spec's first-in-x-order scan for any data", () => {
    fc.assert(
      fc.property(
        fc.array(
          fc.tuple(
            fc.integer({ min: -20, max: 20 }),
            fc.constantFrom("a", "b", "c", "1", "__proto__"),
          ),
          {
            minLength: 1,
            maxLength: 30,
          },
        ),
        fc.constantFrom("a", "b", "c", "1", "__proto__", "zz"),
        (rows, key) => {
          const x = rows.map((r) => r[0]),
            categories = rows.map((r) => r[1]);
          const s = align(
            {},
            sink,
            Float64Array.from(x),
            categories,
            [{ values: new Float64Array(x.length) }],
            false,
          );
          if (!s) return;
          expect(alignedResolveKey(s, key)).toBe(firstRank(x, categories, key));
        },
      ),
    );
  });

  it("keeps numeric keys on the x path and strings on the category path", () => {
    const s = align(
      {},
      sink,
      Float64Array.of(10, 20),
      ["20", "10"],
      [{ values: Float64Array.of(1, 2) }],
      false,
    )!;
    expect(alignedResolveKey(s, 20)).toBe(1);
    expect(alignedResolveKey(s, "20")).toBe(0);
    expect(alignedResolveKey(s, "10")).toBe(1);
    const plain = align(
      {},
      sink,
      Float64Array.of(1, 2),
      undefined,
      [{ values: Float64Array.of(1, 2) }],
      false,
    )!;
    expect(alignedResolveKey(plain, "1")).toBe(-1);
  });

  it("is invalidated by new data because each prepared state owns its index", () => {
    const series = [{ values: Float64Array.of(1, 2) }];
    const first = align({}, sink, Float64Array.of(1, 2), ["a", "b"], series, false)!;
    expect(alignedResolveKey(first, "b")).toBe(1);
    const next = align({}, sink, Float64Array.of(1, 2), ["b", "a"], series, false)!;
    expect(alignedResolveKey(next, "b")).toBe(0);
    expect(alignedResolveKey(first, "b")).toBe(1);
  });

  it("indexKeys skips numeric keys and non-string entries and keeps the first duplicate", () => {
    const owner = {};
    const keyAt = vi.fn((i: number) => ["x", undefined, "y", "x"][i]);
    expect(indexKeys(owner, ["x", "y", "x"], 1)).toBe(-1);
    expect(resolveKeyMap(owner, 4, keyAt).get("x")).toBe(0);
    expect(keyAt).toHaveBeenCalledTimes(4);
    expect(resolveKeyMap(owner, 4, keyAt).get("y")).toBe(2);
    expect(keyAt).toHaveBeenCalledTimes(4);
    const labels = {};
    expect(indexKeys(labels, ["p", null, "q", "p"], "p")).toBe(0);
    expect(indexKeys(labels, ["p", null, "q", "p"], "q")).toBe(2);
    expect(indexKeys(labels, ["p", null, "q", "p"], "")).toBe(-1);
  });
});
