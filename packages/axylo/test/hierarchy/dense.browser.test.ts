import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startWithShortTmp, stopWithShortTmp } from "../browser/acceptance/short-tmp";
import { chartPage, closePage } from "../browser/chart/util";
import { ENGINE, start, stop } from "../browser/harness";

beforeAll(() => startWithShortTmp(start, { engine: ENGINE }));
afterAll(() => stopWithShortTmp(stop));

describe.each(["treemap", "sunburst"] as const)("%s dense SVG export", (kind) => {
  it.each(["none", "active"] as const)(
    "exports the live paths, labels and computed paints with forced colors %s",
    async (forcedColors) => {
      const page = await chartPage({ forcedColors, css: "#chart{width:960px;height:540px}" });
      try {
        const result = await page.evaluate(
          async ({ kind, forcedColors }) => {
            const dir = "/packages/axylo/dist/";
            const api = (await import(
              dir + "hierarchy.js"
            )) as typeof import("../../src/hierarchy");
            const { exportSvg } = (await import(
              dir + "export.js"
            )) as typeof import("../../src/export");
            const host = document.querySelector<HTMLElement>("#chart")!;
            host.style.setProperty("--axylo-series-1", "rgba(190, 20, 40, 0.5)");
            const chart = api[kind](host, {
              title: "Inventory",
              data: {
                id: "Root",
                children: [
                  {
                    id: "Family",
                    children: Array.from({ length: 1024 }, (_, i) => ({ id: "L" + i, value: 1 })),
                  },
                ],
              },
            });
            const snapshot = () => {
              const xml = exportSvg(host, { plotOnly: true, background: "transparent" });
              const exported = new DOMParser().parseFromString(xml, "image/svg+xml");
              const shapes = ".axylo-hierarchy-marks > *";
              const live = Array.from(host.querySelectorAll(shapes));
              const copy = Array.from(exported.querySelectorAll(shapes));
              const paints = ["fill", "fill-opacity", "stroke", "stroke-width", "stroke-linejoin"];
              const geometry = ["x", "y", "width", "height", "d", "vector-effect"];
              const labels = ".axylo-hierarchy-labels text";
              const text = (e: Element) => [
                e.textContent,
                e.getAttribute("x"),
                e.getAttribute("y"),
                e.getAttribute("font-size"),
                e.getAttribute("font-weight"),
                e.getAttribute("paint-order"),
              ];
              return {
                parity:
                  live.length === copy.length &&
                  live.every((e, i) => {
                    const other = copy[i]!;
                    return (
                      e.localName === other.localName &&
                      geometry.every((k) => e.getAttribute(k) === other.getAttribute(k)) &&
                      paints.every(
                        (k) => getComputedStyle(e).getPropertyValue(k) === other.getAttribute(k),
                      )
                    );
                  }),
                liveLabels: Array.from(host.querySelectorAll(labels), text),
                exportedLabels: Array.from(exported.querySelectorAll(labels), text),
                count: live.length,
                fill: getComputedStyle(live[live.length - 1]!).fill,
                textColor: getComputedStyle(chart.element).color,
                sameOrder: live.every(
                  (e, i) => e.getAttribute("data-node") === String(kind === "sunburst" ? i : i + 1),
                ),
              };
            };
            try {
              const first = snapshot();
              host.style.setProperty("--axylo-series-1", "rgba(20, 60, 210, 0.25)");
              const recolored = snapshot();
              let translucent, restored;
              if (forcedColors === "none") {
                // An SVG compound stroke covers a shared edge once. A translucent background needs
                // both original stroke applications, even for an export before resize delivery.
                host.style.setProperty("--axylo-background", "rgba(240, 245, 250, 0.5)");
                translucent = snapshot();
                host.style.removeProperty("--axylo-background");
                await window.nextFrames(2);
                restored = host.querySelectorAll(".axylo-hierarchy-marks > *").length;
              }
              return { first, recolored, translucent, restored };
            } finally {
              chart.destroy();
            }
          },
          { kind, forcedColors },
        );
        for (const snap of [result.first, result.recolored]) {
          expect(snap.count).toBeLessThan(16);
          expect(snap.parity).toBe(true);
          expect(snap.exportedLabels).toEqual(snap.liveLabels);
        }
        if (forcedColors === "active") {
          expect(result.first.fill).toBe(result.first.textColor);
          expect(result.recolored.fill).toBe(result.first.fill);
        } else {
          expect(result.first.fill).toBe("rgba(190, 20, 40, 0.5)");
          expect(result.recolored.fill).toBe("rgba(20, 60, 210, 0.25)");
          expect(result.translucent?.sameOrder).toBe(true);
          expect(result.translucent?.count).toBe(kind === "sunburst" ? 1026 : 1025);
          expect(result.translucent?.parity).toBe(true);
          expect(result.restored).toBe(result.first.count);
        }
      } finally {
        expect(await closePage(page)).toEqual([]);
      }
    },
  );
});
