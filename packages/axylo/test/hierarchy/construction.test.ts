import fc from "fast-check";
import { expect, it, vi } from "vitest";
import { buildHierarchy } from "../../src/hierarchy/tree";
import type { DiagnosticInput } from "../../src/hierarchy/types";

it("keeps the preorder of the first rows whose parent chains reach a root", () => {
  fc.assert(
    fc.property(
      fc.array(
        fc.record({
          id: fc.integer({ min: 0, max: 20 }),
          parent: fc.option(fc.integer({ min: 0, max: 24 }), { nil: null }),
          value: fc.constant(1),
        }),
        { minLength: 1, maxLength: 80 },
      ),
      (rows) => {
        const first = (id: number) => rows.findIndex((row) => row.id === id);
        const badIds: number[] = [];
        const badParents: number[] = [];
        const placed: number[] = [];
        for (const [i, row] of rows.entries()) {
          if (first(row.id) !== i) {
            badIds.push(i);
            continue;
          }
          let parent = row.parent;
          const ancestors = new Set([i]);
          while (parent !== null) {
            const index = first(parent);
            if (index < 0 || ancestors.has(index)) break;
            ancestors.add(index);
            parent = rows[index]!.parent;
          }
          (parent === null ? placed : badParents).push(i);
        }
        const notes: DiagnosticInput[] = [];
        const model = buildHierarchy(rows, "", { add: (d) => notes.push(d) });
        const roots = placed.filter((i) => rows[i]!.parent === null);
        const order: number[] = roots.length === 1 ? [] : [-1];
        const visit = (i: number) => {
          order.push(i);
          for (const j of placed) if (rows[j]!.parent === rows[i]!.id) visit(j);
        };
        roots.forEach(visit);
        expect(Array.from(model.row)).toEqual(order);
        expect(
          notes.filter((d) => d.code === "AX191").map((d) => [d.field, d.count, d.rows]),
        ).toEqual(
          (
            [
              ["id", badIds],
              ["parent", badParents],
            ] as const
          )
            .filter(([, indexes]) => indexes.length)
            .map(([field, indexes]) => [field, indexes.length, indexes.slice(0, 10)]),
        );
      },
    ),
  );
});

it("allocates only the reachable nodes' two Float64 model columns on flat input", () => {
  const rows = Array.from({ length: 10_000 }, (_, i) => ({
    id: i,
    parent: i === 0 ? null : i % 2 ? 0 : -1,
    value: 1,
  }));
  let bytes = 0;
  // A subclass also observes copies made through the typed array's slice species.
  class CountedColumn extends Float64Array {
    constructor(length: number) {
      super(length);
      bytes += this.byteLength;
    }
  }
  vi.stubGlobal("Float64Array", CountedColumn);
  try {
    const model = buildHierarchy(rows, "", { add() {} });
    // The root and all 5,000 odd rows are placed.
    expect(model.count).toBe(5_001);
    expect(model.value[0]).toBe(5_000);
    expect(bytes).toBeLessThanOrEqual(2 * Float64Array.BYTES_PER_ELEMENT * model.count);
  } finally {
    vi.unstubAllGlobals();
  }
});

it("reserves bare explicit ids globally and numbers generated paths within their sibling family", () => {
  const leaf = (label: string) => ({ label, value: 1 });
  const explicit = (id: string) => ({ id, value: 1 });
  const forest = [
    leaf("a"),
    { label: "a", children: [leaf("x"), explicit("x"), explicit("a")] },
    { label: "z", children: [explicit("x"), leaf("x"), explicit("z/x")] },
  ];
  const model = buildHierarchy(forest, "", { add() {} });
  expect(model.ids).toEqual([
    "",
    "a#2",
    "a#3",
    "a#3/x#2",
    "a#3/x",
    "a",
    "z",
    "z/x",
    "z/x#2",
    "z\\/x",
  ]);
});
