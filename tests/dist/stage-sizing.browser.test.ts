import { expect, it } from "vitest";
import { bundle, closeBrowser, launch, open, startServer } from "./browser";
import { fixture } from "./paths";

it("keeps the SVG above the legend when title changes shrink a fixed-height chart stage", async () => {
  const server = await startServer();
  try {
    const { url } = await bundle({
      name: "stage-sizing",
      cwd: fixture("npm"),
      conditions: ["production"],
      format: "esm",
      contents: `
        import { line } from 'axylo/charts/line';
        import { legend, title } from 'axylo/features/chrome';

        const host = document.querySelector('#chart')!;
        const chart = line(host, {
          label: 'Revenue vs plan',
          data: { x: [1, 2, 3], series: [
            { name: 'Actual', values: [38, 40, 42] },
            { name: 'Plan', values: [39, 41, 43] },
          ] },
        }, { features: [legend(), title({ title: 'Revenue vs plan' })] });
        const paints: { width: number; height: number }[] = [];
        Object.assign(window, { stageSizingPaints: paints });
        chart.on('render', () => {
          const box = host.querySelector<SVGSVGElement>('.axylo-svg')!.viewBox.baseVal;
          paints.push({ width: box.width, height: box.height });
        });
        document.querySelector('#subtitle')!.addEventListener('click', () => {
          chart.title.setTitle('Revenue vs plan', 'Quarterly, USD millions');
        });
      `,
    });
    server.pages.set("/stage-sizing.html", {
      html: `<!doctype html><html lang="en"><meta charset="utf-8">
        <link rel="stylesheet" href="/npm/node_modules/axylo/dist/style.css">
        <div id="chart" style="width:480px;height:360px;line-height:20px"></div>
        <button id="subtitle">Add subtitle</button>
        <script type="module" src="${url}"></script></html>`,
    });
    await launch();
    const { page, context } = await open(server);
    try {
      await page.goto(`${server.origin}/stage-sizing.html`);
      await page.getByRole("button", { name: "Actual" }).waitFor();
      const layout = () =>
        page.evaluate(() => {
          const host = document.querySelector("#chart")!;
          const stage = host.querySelector(".axylo-stage")!;
          const svg = stage.querySelector<SVGSVGElement>(".axylo-svg")!;
          const legend = host.querySelector(".axylo-legend")!.getBoundingClientRect();
          const title = host.querySelector(".axylo-title-bar")!.getBoundingClientRect();
          const box = svg.getBoundingClientRect();
          return {
            hostHeight: host.clientHeight,
            stageWidth: stage.clientWidth,
            stageHeight: stage.clientHeight,
            fits:
              svg.viewBox.baseVal.width === stage.clientWidth &&
              svg.viewBox.baseVal.height === stage.clientHeight &&
              box.width <= stage.clientWidth &&
              box.height <= stage.clientHeight &&
              box.top >= title.bottom &&
              box.bottom <= legend.top,
          };
        });
      await expect.poll(async () => (await layout()).fits).toBe(true);
      const initial = await layout();
      expect(initial.hostHeight).toBe(360);
      expect(initial.stageHeight).toBeLessThan(initial.hostHeight);
      const paints = await page.evaluate(async () => {
        // Give both the initial ResizeObserver delivery and any frame it scheduled time to run.
        for (let i = 0; i < 3; i++) await new Promise(requestAnimationFrame);
        return (window as unknown as { stageSizingPaints: { width: number; height: number }[] })
          .stageSizingPaints;
      });
      expect(paints).toEqual([{ width: initial.stageWidth, height: initial.stageHeight }]);

      await page.getByRole("button", { name: "Add subtitle" }).click();
      await expect
        .poll(async () => {
          const current = await layout();
          return current.fits && current.stageHeight < initial.stageHeight;
        })
        .toBe(true);
      expect((await layout()).hostHeight).toBe(initial.hostHeight);
    } finally {
      await context.close();
    }
  } finally {
    await closeBrowser();
    await server.close();
  }
});
