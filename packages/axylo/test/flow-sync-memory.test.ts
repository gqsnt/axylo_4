import fc from "fast-check";
import { expect, it, vi } from "vitest";
import { edgeResolveKey } from "../src/charts/polar-core";
import { prepareSankey, sankeyDriver, type SankeyLink } from "../src/charts/sankey";

it("keeps node precedence and resolves the first directed edge for every valid alias", () => {
  const name = fc.constantFrom("", "a", "b", "c", "a->b", "b->c", "->", "日本");
  const graph = fc.array(fc.tuple(name, name), { minLength: 1, maxLength: 8 }).chain((names) => {
    const node = fc.integer({ min: 0, max: names.length - 1 });
    return fc.tuple(
      fc.constant(names),
      fc.array(fc.tuple(node, node), { maxLength: 30 }),
      fc.boolean(),
    );
  });

  fc.assert(
    fc.property(graph, ([names, edges, packed]) => {
      const ids = names.map(([id]) => id),
        labels = names.map(([, label]) => label);
      const state = Object.freeze(
        packed
          ? { ids, labels, pairs: Int32Array.from(edges.flat()) }
          : {
              ids,
              labels,
              source: Int32Array.from(edges, ([u]) => u),
              target: Int32Array.from(edges, ([, v]) => v),
            },
      );
      const expected = new Map<string, number>();
      const add = (key: string, index: number) => {
        if (!expected.has(key)) expected.set(key, index);
      };
      ids.forEach(add);
      labels.forEach(add);
      edges.forEach(([u, v], rank) => {
        for (const source of names[u]!) {
          if (source.includes("->")) continue;
          for (const target of names[v]!) add(`${source}->${target}`, ids.length + rank);
        }
      });
      for (const key of ["a->b->c", "b->missing", "missing->b", ...expected.keys()]) {
        expect(edgeResolveKey(state, key)).toBe(expected.get(key) ?? -1);
      }
      expect(edgeResolveKey(state, 0)).toBe(-1);
    }),
    { numRuns: 1_000 },
  );
});

it("indexes a 102,400-link Sankey with node-sized string storage and at most eight bytes per link", () => {
  const side = 320;
  const nodes = Array.from({ length: 2 * side }, (_, i) => ({ id: `id${i}`, label: `Label ${i}` }));
  const links: SankeyLink[] = [];
  for (let source = 0; source < side; source++)
    for (let target = side; target < nodes.length; target++)
      links.push({ source, target, value: 1 });
  const state = prepareSankey({ nodes, links }, { report() {} })!;
  const resolve = sankeyDriver.resolveKey!;
  let strings = 0,
    bytes = 0;
  const NativeMap = Map;
  class CountedMap<K, V> extends NativeMap<K, V> {
    override set(key: K, value: V): this {
      if (typeof key === "string" && !this.has(key)) strings++;
      return super.set(key, value);
    }
  }
  vi.stubGlobal("Map", CountedMap);
  vi.stubGlobal(
    "Uint32Array",
    new Proxy(Uint32Array, {
      construct(ctor, args) {
        const array: Uint32Array = Reflect.construct(ctor, args);
        bytes += array.byteLength;
        return array;
      },
    }),
  );
  let first: number, last: number, reversed: number;
  try {
    first = resolve(state, "Label 0->id320");
    last = resolve(state, "id319->Label 639");
    reversed = resolve(state, "Label 639->id319");
  } finally {
    vi.unstubAllGlobals();
  }
  expect(first).toBe(nodes.length);
  expect(last).toBe(nodes.length + links.length - 1);
  expect(reversed).toBe(-1);
  // The head map can be updated repeatedly as its chain grows, so count unique inserted keys.
  expect(strings).toBeLessThanOrEqual(nodes.length * 3);
  expect(bytes).toBeLessThanOrEqual(8 * links.length);
});
