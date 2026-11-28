import { expect, it, vi } from "vitest";
import { seamOf } from "../../src/export/contract";
import { sunburst, treemap } from "../../src/hierarchy";
import { fakeTarget } from "./fake-dom";

it.each([
  ["treemap", treemap],
  ["sunburst", sunburst],
] as const)(
  "%s synchronizes only committed marks when export precedes resize delivery",
  (kind, make) => {
    const { doc, host, target } = fakeTarget({ width: 960, height: 540 });
    const format = vi.fn((v: number) => String(v));
    const leaves = Array.from({ length: 300 }, (_, i) => ({ id: "L" + i, value: 1 }));
    const chart = make(target, {
      title: "Inventory",
      data: { id: "Root", children: [{ id: "Family", children: leaves }] },
      value: { format },
    });
    try {
      // A drill inside a formatter uses the reader's uncached fallback for the newly focused
      // leaf. The next tooltip for that leaf therefore really can enter the author formatter.
      format.mockImplementationOnce((v) => {
        chart.drill("Family");
        return String(v);
      });
      chart.table!.row(3);
      expect(chart.focused?.id).toBe("L0");

      const plot = host.find((e) => e.getAttribute("role") === "tree")!;
      plot.focus();
      // Input modality can change :focus-visible on an already focused plot.
      Object.defineProperty(plot, "matches", { value: (s: string) => s === ":focus-visible" });
      const listener = vi.fn();
      chart.on("drill", listener);
      format.mockClear().mockImplementation((v) => {
        chart.drill(null);
        return String(v);
      });

      const seam = seamOf(chart)!;
      const svg = host.find((e) => e.tagName === "svg")!;
      const marks = host.find((e) => e.getAttribute("class") === "axylo-hierarchy-marks")!;
      const label = host.find((e) => e.tagName === "text")!;
      expect(label).toBeTruthy();
      const batched = marks.children.length;
      expect(batched).toBeLessThan(16);
      const probe = host.find((e) => e.getAttribute("class")?.includes("paint-probe") === true)!;
      let width = 1;
      Object.defineProperty(probe, "clientWidth", { get: () => width });
      doc.plotSize.width = 800;

      // exportSvg reads seam.plot before copying computed paints. A pending size change belongs
      // to the next resize frame. The separator representation must update in this call stack.
      expect(seam.plot).toBe(svg);
      expect([format.mock.calls.length, listener.mock.calls.length]).toEqual([0, 0]);
      expect(marks.children).toHaveLength(leaves.length + Number(kind === "sunburst"));
      width = 2;
      expect(seam.plot).toBe(svg);
      expect([format.mock.calls.length, listener.mock.calls.length]).toEqual([0, 0]);
      expect(marks.children).toHaveLength(batched);
      expect(svg.getAttribute("viewBox")).toBe("0 0 960 540");
      expect(host.find((e) => e.tagName === "text")).toBe(label);
      expect(chart.drilled.id).toBe("Family");

      plot.dispatch("focus", {});
      expect(format).toHaveBeenCalledWith(1);
      expect(listener).toHaveBeenCalledOnce();
    } finally {
      chart.destroy();
    }
  },
);

it("skips the separator probe on sparse draws and exports of a large model", () => {
  const { host, target } = fakeTarget();
  const data = {
    id: "Root",
    children: Array.from({ length: 300 }, (_, i) => ({ id: "L" + i, value: Number(i === 0) })),
  };
  const chart = treemap(target, { title: "Inventory", data });
  try {
    const probe = host.find((e) => e.getAttribute("class")?.includes("paint-probe") === true)!;
    const read = vi.fn(() => 1);
    Object.defineProperty(probe, "clientWidth", { get: read });
    chart.update({ title: "Updated inventory" });
    expect(seamOf(chart)!.plot).not.toBeNull();
    expect(read).not.toHaveBeenCalled();
  } finally {
    chart.destroy();
  }
});
