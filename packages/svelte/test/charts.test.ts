import { describe, expect, it, vi } from "vitest";
import { barDriver } from "axylo/charts/bar";
import { lineDriver } from "axylo/charts/line";
import { DocumentFixture } from "../../ssr/test/hydration-dom.js";
import { axyloBar, axyloLine, createSvelteChartAction } from "../src/charts.js";

const size = { width: 640, height: 360 };
const series = [{ name: "A", values: [1, 3, 2] }];
const lineOptions = { label: "Trace", data: { x: [1, 2, 3], series } };
const barOptions = { label: "Totals", categories: ["A", "B", "C"], series };

function fixture() {
  const doc = new DocumentFixture();
  const host = doc.createElement("div");
  doc.body.append(host);
  return { doc, host, node: host as unknown as HTMLElement };
}

describe("Svelte chart actions", () => {
  it("keeps the factory driver on mount and update and disposes it on destroy", async () => {
    const { doc, host, node } = fixture();
    const prepare = vi.fn(lineDriver.prepare);
    const dispose = vi.fn(lineDriver.dispose);
    const driver = { ...lineDriver, prepare, dispose };
    const useChart = createSvelteChartAction(driver);
    const initial = { options: lineOptions, size, driver: barDriver };
    const action = useChart(node, initial);
    await Promise.resolve();

    const figure = host.firstElementChild!;
    expect(figure.getAttribute("aria-label")).toBe("Trace");
    expect(prepare.mock.calls[0]?.[0]).toBe(lineOptions);

    const updatedOptions = { ...lineOptions, label: "Updated trace" };
    action.update({ ...initial, options: updatedOptions });
    doc.flush();
    expect(prepare.mock.calls[1]?.[0]).toBe(updatedOptions);
    expect(host.firstElementChild).toBe(figure);
    expect(figure.getAttribute("aria-label")).toBe("Updated trace");

    action.destroy();
    expect(dispose).toHaveBeenCalledTimes(1);
    expect(host.children).toHaveLength(0);
  });

  it("renders line and bar marks with their respective options", async () => {
    const line = fixture();
    const bar = fixture();
    const lineAction = axyloLine(line.node, { options: lineOptions, size });
    const barAction = axyloBar(bar.node, { options: barOptions, size });
    await Promise.resolve();

    expect(line.host.toHTML()).toContain('class="axylo-line"');
    expect(bar.host.toHTML()).toContain('class="axylo-bar"');

    lineAction.destroy();
    barAction.destroy();
    expect(line.host.children).toHaveLength(0);
    expect(bar.host.children).toHaveLength(0);
  });
});
