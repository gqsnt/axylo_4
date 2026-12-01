// https://github.com/leeoniya/uPlot/blob/master/docs/README.md
import { PALETTE, signals } from "./shared.mjs";
export function prepare({ UPlot }, fix, tier, box) {
  const raw = tier === "raw",
    signal = signals();
  const legendHeight = raw ? 0 : 26;
  const config = {
    width: box.width,
    height: box.height - legendHeight,
    scales: { x: { time: false } },
    series: [
      {},
      ...fix.labels.map((label, j) => ({
        label,
        stroke: PALETTE[j],
        ...(raw && { points: { show: false } }),
      })),
    ],
    ...(raw && { legend: { show: false }, cursor: { show: false } }),
    hooks: {
      drawSeries: [
        (_, i) => {
          if (i > 0) signal.draw();
        },
      ],
      ready: [() => signal.complete()],
    },
  };
  const cols = [fix.x, ...fix.ys];
  const windowAt = (i) => cols.map((c) => c.subarray(i, i + fix.count));
  const initial = windowAt(0);
  return (host) => {
    const chart = new UPlot(config, initial, host);
    return {
      signal,
      bounds: () => chart.over.getBoundingClientRect(),
      resize: (width, height) => chart.setSize({ width, height: height - legendHeight }),
      dimensions: () => [chart.width, chart.height + legendHeight],
      zoom: (min, max) => chart.setScale("x", { min, max }),
      domain: () => [chart.scales.x.min, chart.scales.x.max],
      append: (i) => chart.setData(windowAt(i)),
      window: () => [chart.data[0].length, chart.data[0].at(-1)],
      hoverState: () => chart.cursor.idx ?? null,
      content: () => ({
        axes: chart.axes.filter((a) => a.show).length,
        ticks: chart.axes.map((a) => a._values?.length ?? null),
        legend: chart.legend.show,
        grid: chart.axes.map((a) => a.grid.show),
        tooltip: chart.cursor.show,
        animation: false,
        decimation: "uPlot pixel paths",
      }),
      projection() {
        const b = chart.over.getBoundingClientRect();
        return {
          color: PALETTE[0],
          x: (v) => b.left + chart.valToPos(v, "x"),
          y: (v) => b.top + chart.valToPos(v, "y"),
        };
      },
      destroy: () => chart.destroy(),
    };
  };
}
