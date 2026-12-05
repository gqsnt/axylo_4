import { describe, expect, it } from "vitest";
import fc from "fast-check";
import { createLegend } from "../src/features/chrome-core.js";
import { fakeTarget } from "./hierarchy/fake-dom.js";

function fixture(names: string[], minItems = 1) {
  const { host, target, doc } = fakeTarget();
  let series = names.map((name) => ({ name, values: [1, 2] }));
  let render = (_detail: unknown) => {};
  const chart = {
    ready: Promise.resolve(),
    on: (_: string, handler: typeof render) => {
      render = handler;
      return () => {};
    },
  };
  const plugin = createLegend(() => "navy", { minItems });
  const result = plugin.setup({
    chart,
    element: target,
    figure: target,
    options: () => ({ series }),
  });
  if (!result || typeof result === "function" || !result.capability) throw Error("missing legend");
  return {
    doc,
    legend: host.children[0]!,
    capability: result.capability,
    series,
    update(next: typeof series) {
      series = next;
      render(undefined);
    },
  };
}

describe("legend control retention", () => {
  it("keeps unchanged buttons and swatches across a sparse rename and insertion", () => {
    fc.assert(
      fc.property(fc.integer({ min: 2, max: 64 }), fc.nat(), (count, seed) => {
        const index = seed % count;
        const { legend, capability, series, update } = fixture(
          Array.from({ length: count }, (_, i) => "Region " + i),
        );
        capability.toggle(index);
        const buttons = [...legend.children];
        const shapes = buttons.map((b) => b.children[0]!.children[0]);
        const next = series.map((entry, i) =>
          i === index ? { ...entry, name: "Renamed" } : entry,
        );
        update([...next, { name: "New", values: [3] }]);
        expect(legend.children).toHaveLength(count + 1);
        expect(legend.children[index]!.textContent).toBe("Renamed");
        expect(legend.children[index]!.getAttribute("aria-pressed")).toBe("false");
        for (let i = 0; i < count; i++) {
          if (i === index) continue;
          expect(legend.children[i]).toBe(buttons[i]);
          expect(legend.children[i]!.children[0]!.children[0]).toBe(shapes[i]);
        }
      }),
      { numRuns: 20 },
    );
  });

  it("follows the focused button and the hidden series through reorder and recovery", () => {
    const { legend, doc, capability, series, update } = fixture(["A", "B", "C"], 2);
    legend.dispatch("keydown", { key: "End" });
    expect(doc.activeElement?.textContent).toBe("C");
    capability.toggle(2);
    update([series[2]!, series[0]!, series[1]!]);
    expect(doc.activeElement).toBe(legend.children[0]);
    expect(capability.visible()).toEqual([false, true, true]);
    capability.toggle(1);
    capability.toggle(2);
    legend.dispatch("keydown", { key: "End" });
    update([series[1]!, series[2]!, series[0]!]);
    expect(doc.activeElement).toBe(legend.children[3]);
    expect(doc.activeElement?.textContent).toBe("All series hidden. Show all");
    update([series[0]!]);
    expect(legend.hidden).toBe(true);
    expect(legend.children).toHaveLength(0);
    update(series);
    expect(legend.hidden).toBe(false);
    expect(capability.visible()).toEqual([true, true, true]);
  });
});
